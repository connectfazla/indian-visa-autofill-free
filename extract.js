// Shared extraction engine: local PDF text extraction + heuristic/MRZ parser,
// plus an optional "Bring Your Own Key" AI path (routed through the service worker).
import { getDocument, GlobalWorkerOptions } from "./build/pdf.mjs";

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("build/pdf.worker.mjs");

// The full profile field schema (mirrors editor.html / the form field IDs).
export const PROFILE_FIELDS = [
  "surname", "givenName", "gender", "dob", "pobTown", "pobCountry", "citizenId",
  "religion", "identity_marks", "education", "nationality",
  "passNo", "passPlace", "passDate", "passExpire",
  "pres_add1", "pres_add2", "pres_add3", "pres_country", "pincode", "pres_phone",
  "isd_code1", "mobile", "email_id",
  "perm_address1", "perm_address2", "perm_address3",
  "fthrname", "father_nationality", "father_place_of_birth",
  "mother_name", "mother_place_of_birth",
  "marital_status", "spouse_name", "spouse_place_of_birth", "grandparent_flag2",
  "occupation", "empname", "empdesignation", "empaddress",
  "hsptNameMsn", "hsptAddMsn", "docNameMsn", "phMsn", "emailMsn", "illness",
  "duration", "jouryney_id", "visa_entry_id", "entrypoint", "exitpoint",
  "prv_visit_add1", "visited_city", "old_visa_no", "old_visa_type_id",
  "oldvisaissueplace", "oldvisaissuedateRaw", "refuse_flag2", "country_visited",
];

function emptyProfile() {
  const p = {};
  for (const k of PROFILE_FIELDS) p[k] = "";
  return p;
}

// --- PDF text extraction (PDF.js) ---
export async function extractPdfText(file) {
  const buf = await file.arrayBuffer();
  const pdf = await getDocument(new Uint8Array(buf)).promise;
  let text = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Preserve line breaks (item.hasEOL) so structured forms parse reliably.
    text += content.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("") + "\n";
  }
  return text;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// --- ICAO 9303 MRZ parser (TD3 passport: two 44-char lines) ---
const MONTHS = {}; // not needed; MRZ dates are numeric

// Common ICAO 3-letter nationality codes → full country names the form expects.
const COUNTRY_CODES = {
  BGD: "BANGLADESH", IND: "INDIA", PAK: "PAKISTAN", NPL: "NEPAL", LKA: "SRI LANKA",
  BTN: "BHUTAN", MMR: "MYANMAR", CHN: "CHINA", USA: "UNITED STATES OF AMERICA",
  GBR: "UNITED KINGDOM", CAN: "CANADA", AUS: "AUSTRALIA", MYS: "MALAYSIA",
  SGP: "SINGAPORE", ARE: "UNITED ARAB EMIRATES", SAU: "SAUDI ARABIA", QAT: "QATAR",
};

function countryName(code) {
  if (!code) return "";
  return COUNTRY_CODES[code.toUpperCase()] || code;
}

function mrzDate(yymmdd, pivotFuture) {
  // yymmdd -> dd/mm/yyyy. pivotFuture=true for expiry (assume 20xx).
  if (!/^\d{6}$/.test(yymmdd)) return "";
  const yy = parseInt(yymmdd.slice(0, 2), 10);
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  const now = new Date().getFullYear() % 100;
  let century;
  if (pivotFuture) century = 2000;
  else century = yy > now + 5 ? 1900 : 2000;
  return `${dd}/${mm}/${century + yy}`;
}

export function parseMrz(text) {
  // Normalise to characters MRZ uses and look for the TD3 lines.
  const lines = text
    .replace(/«|《/g, "<")
    .split(/[\r\n]+/)
    .map((l) => l.replace(/\s+/g, "").toUpperCase())
    .filter((l) => /^[A-Z0-9<]{30,46}$/.test(l) && l.includes("<"));

  // Line 1 starts with P< (passport). Line 2 holds number/nationality/dates.
  let l1 = lines.find((l) => /^P[A-Z<]?[A-Z]{3}/.test(l) || l.startsWith("P<"));
  if (!l1) return null;
  const idx = lines.indexOf(l1);
  const l2 = lines[idx + 1];
  if (!l2 || l2.length < 28) return null;

  const out = {};
  // Names: after the 3-letter issuing country, surname<<given<given
  const nameField = l1.slice(5);
  const [surnameRaw, givenRaw = ""] = nameField.split("<<");
  out.surname = surnameRaw.replace(/<+/g, " ").trim();
  out.givenName = givenRaw.replace(/<+/g, " ").trim();

  out.passNo = l2.slice(0, 9).replace(/<+$/g, "").replace(/</g, "");
  out.nationality = countryName(l2.slice(10, 13).replace(/</g, ""));
  out.dob = mrzDate(l2.slice(13, 19), false);
  const sex = l2.slice(20, 21);
  out.gender = sex === "M" || sex === "F" ? sex : sex === "<" ? "" : "X";
  out.passExpire = mrzDate(l2.slice(21, 27), true);
  return out;
}

// --- Heuristic text parser (best-effort for non-MRZ fields) ---
function findAfter(text, labels) {
  for (const label of labels) {
    const re = new RegExp(label + "\\s*[:\\-]?\\s*([A-Z0-9][A-Z0-9 ,./'-]{1,60})", "i");
    const m = text.match(re);
    if (m) return m[1].trim().replace(/\s{2,}/g, " ");
  }
  return "";
}

// --- Dedicated parser for the completed Indian Visa Application Form PDF ---
const MONTH_MAP = {
  JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
  JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
};

// Convert "26-APR-2001" (or 26/04/2001) → "26/04/2001".
function normDate(s) {
  if (!s) return "";
  s = s.trim();
  let m = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{4})$/);
  if (m) return `${m[1].padStart(2, "0")}/${MONTH_MAP[m[2].toUpperCase()] || "01"}/${m[3]}`;
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}`;
  return s;
}

const GENDER_MAP = { MALE: "M", FEMALE: "F", TRANSGENDER: "X", OTHERS: "X" };
const ENTRIES_MAP = { SINGLE: "1", DOUBLE: "3", TRIPLE: "4", MULTIPLE: "2" };
const OLD_VISA_TYPE_MAP = {
  "BUSINESS VISA": "1", "STUDENT VISA": "2", "TOURIST VISA": "3", "CONFERENCE VISA": "4",
  "TRANSIT VISA": "5", "ENTRY VISA": "6", "MISSIONARY VISA": "7", "JOURNALIST VISA": "8",
  "EMPLOYMENT VISA": "9", "OFFICIAL VISA": "12", "MEDICAL VISA": "16", "VISIT VISA": "76",
  "DOUBLE ENTRY": "87",
};

const COUNTRY_WORDS = "BANGLADESH|INDIA|PAKISTAN|NEPAL|BHUTAN|MYANMAR|SRI LANKA|CHINA";

export function isVisaApplicationForm(text) {
  return /Visa Application Form/i.test(text) || /Personal Particulars\s*\(As in Passport\)/i.test(text);
}

export function parseVisaForm(rawText) {
  const profile = emptyProfile();
  const N = rawText.replace(/\s+/g, " ").trim(); // single-space normalised
  const grab = (re) => { const m = N.match(re); return m ? m[1].replace(/\s+/g, " ").trim() : ""; };
  const clean = (v) => (v && !/^not applicable$/i.test(v) ? v : "");

  // ---- Personal ----
  profile.surname = clean(grab(/Surname \(As in Passport\)\s+(.+?)\s+Given Name/i));
  profile.givenName = clean(grab(/Given Name \(As in Passport\)\s+(.+?)\s+Previous\/other Name/i));
  profile.gender = GENDER_MAP[grab(/\bGender\s+(.+?)\s+Marital Status/i).toUpperCase()] || "";
  const marital = grab(/Marital Status\s+(.+?)\s+Date of Birth/i).toUpperCase();
  profile.marital_status = marital ? (marital.includes("MARRIED") ? "0" : "1") : "";
  profile.dob = normDate(grab(/Date of Birth\s+([0-9A-Za-z\-/]+)/i));
  profile.religion = grab(/\bReligion\s+(.+?)\s+Place of Birth/i);
  profile.pobTown = grab(/Place of Birth Town\/City\s+(.+?)\s+Country of Birth/i);
  profile.pobCountry = grab(/Country of Birth\s+(.+?)\s+Citizenship/i);
  profile.citizenId = grab(/Citizenship\s*\/National ID No\s+(.+?)\s+Educational Qualification/i);
  profile.education = grab(/Educational Qualification\s+(.+?)\s+Visible identification/i);
  profile.identity_marks = grab(/Visible identification marks\s+(.+?)\s+(?:Current Nationality|Any Other)/i) || "NA";
  profile.nationality = grab(/Current Nationality\s+(.+?)\s+Nationality by Birth/i);

  // ---- Passport ----
  profile.passNo = grab(/Passport No\.\s+(.+?)\s+Date of Issue/i);
  profile.passDate = normDate(grab(/Passport No\..*?Date of Issue \( dd\/mm\/yyyy \)\s+([0-9A-Za-z\-/]+)/i));
  profile.passPlace = grab(/Place of Issue\s+(.+?)\s+Date of Expiry/i);
  profile.passExpire = normDate(grab(/Date of Expiry \( dd\/mm\/yyyy \)\s+([0-9A-Za-z\-/]+)/i));

  // ---- Contact (present + permanent) ----
  const contact = grab(/Applicant'?s Contact Details\s+(.+?)\s+D\. Family Details/i);
  if (contact) {
    const email = (contact.match(/Email address\s+(\S+@\S+)/i) || [])[1];
    if (email) profile.email_id = email;
    const presBlock = (contact.match(/Present\s+(.+?)\s+Permanent/i) || [])[1] || "";
    const permBlock = (contact.match(/Permanent\s+(.+)$/i) || [])[1] || "";
    Object.assign(profile, parseAddress(presBlock, "pres"));
    const perm = parseAddress(permBlock, "perm");
    profile.perm_address1 = perm.perm_add1 || "";
    profile.perm_address2 = perm.perm_add2 || "";
    profile.perm_address3 = perm.perm_add3 || "";
  }

  // ---- Family ----
  const fam = (block) => {
    if (!block) return { name: "", place: "", nat: "" };
    const parts = block.split(new RegExp(`\\s+(?=${COUNTRY_WORDS})`, "i"));
    const name = clean(parts[0].trim());
    const nat = (block.match(new RegExp(`\\b(${COUNTRY_WORDS})\\b`, "i")) || [])[1] || "";
    // place of birth = a non-country token among the trailing columns
    const tail = block.slice(parts[0].length).trim().split(/\s+/)
      .filter((t) => t && !new RegExp(`^(?:${COUNTRY_WORDS})$`, "i").test(t));
    return { name, place: tail.join(" "), nat: nat.toUpperCase() };
  };
  const father = fam(grab(/Father'?s\s+(.+?)\s+Mother'?s/i));
  const mother = fam(grab(/Mother'?s\s+(.+?)\s+Spouse/i));
  const spouse = fam(grab(/\bSpouse\s+(.+?)\s+Were your Grand/i));
  profile.fthrname = father.name;
  profile.father_nationality = father.nat;
  profile.father_place_of_birth = father.place;
  profile.mother_name = mother.name;
  profile.mother_place_of_birth = mother.place;
  if (profile.marital_status === "0") {
    profile.spouse_name = spouse.name;
    profile.spouse_place_of_birth = spouse.place;
  }
  profile.grandparent_flag2 = (grab(/Pakistan held area\s*:?\s*(\w+)/i) || "NO").toUpperCase();

  // ---- Profession ----
  profile.occupation = grab(/Present Occupation\s+(.+?)\s+Designation\/Rank/i).replace(/\/\s+/g, "/");
  profile.empdesignation = grab(/Designation\/Rank\s+(.+?)\s+Employer name\/business/i);
  profile.empname = grab(/Employer name\/business\s+(.+?)\s+Employer Address/i);
  // Employer Address + Phone Number sit in two columns: "DUBAI UAE 971585663000"
  const empPair = N.match(/Employer Address\s+Phone Number\s+(.+?)\s+(\d{6,})\s+Past occupation/i)
    || N.match(/Employer Address\s+(.+?)\s+Phone Number\s+(\d{6,})/i);
  if (empPair) profile.empaddress = empPair[1].trim();

  // ---- Visa sought ----
  profile.duration = (grab(/Period of Visa \( ?Month ?\)\s+(\d+)/i) || "");
  profile.visa_entry_id = ENTRIES_MAP[grab(/No of Entries\s+(\w+)/i).toUpperCase()] || "";
  profile.jouryney_id = normDate(grab(/Expected Date of Journey\s+([0-9A-Za-z\-/]+)/i));
  profile.entrypoint = grab(/Port Of Arrival\s+(.+?)\s+Port of Exit/i);
  profile.exitpoint = grab(/Port of Exit\s+(.+?)\s+(?:Required Detail|Places to be Visited|Purpose)/i);

  // ---- Previous visit ----
  profile.prv_visit_add1 = grab(/Address where You stayed in\s*India\s+(.+?)\s+Cities in India Visited/i).replace(/\s*,\s*$/, "");
  profile.visited_city = grab(/Cities in India Visited\s+(.+?)\s+Type of Visa/i);
  profile.old_visa_no = grab(/Visa Number\s+(.+?)\s+Visa Issued Place/i);
  // Section F "Type of Visa" — skip section E's "Type Of Visa Required" via lookahead.
  const oldType = grab(/\bType of Visa\s+(?!Required)(.+?)\s+Visa Number/i).toUpperCase();
  profile.old_visa_type_id = OLD_VISA_TYPE_MAP[oldType] || "";
  profile.oldVisaTypeRaw = oldType;
  profile.oldvisaissueplace = grab(/Visa Issued Place\s+(.+?)\s+Date of Issue/i);
  profile.oldvisaissuedateRaw = normDate(grab(/Visa Issued Place.*?Date of Issue\s+([0-9A-Za-z\-/]+)/i));
  profile.country_visited = grab(/Countries visited in last 10 years\s+(.+?)\s+Have you been refused/i);
  profile.refuse_flag2 = (grab(/deported from India\s*\?\s*(\w+)/i) || "NO").toUpperCase();

  return profile;
}

// Best-effort split of an address block into add1/add2/add3 + pincode + country + phone.
function parseAddress(block, prefix) {
  const out = {};
  let s = " " + block.replace(/\s+/g, " ").trim() + " ";
  const phone = (s.match(/Phone No\s+(\d[\d ]{6,}\d)/i) || [])[1];
  if (phone && prefix === "pres") { out.pres_phone = phone.replace(/\s/g, ""); }
  // strip right-column labels and captured values
  s = s.replace(/Phone No\s+[\d ]+/ig, " ")
       .replace(/Mobile\s*\/?Cell No\s*[\d ]*/ig, " ")
       .replace(/Email address\s+\S+@\S+/ig, " ")
       .replace(/\bAddress\b/ig, " ")
       .replace(/\s+/g, " ").trim();
  // pincode = a standalone 4-6 digit group
  const pin = s.match(/\b(\d{4,6})\b/);
  if (pin) { if (prefix === "pres") out.pincode = pin[1]; s = s.replace(pin[1], " "); }
  // trailing country
  const cm = s.match(new RegExp(`,?\\s*(${COUNTRY_WORDS})\\s*$`, "i"));
  if (cm) { if (prefix === "pres") out.pres_country = cm[1].toUpperCase(); s = s.slice(0, cm.index); }
  const pieces = s.split(/\s{2,}|,(?=\s)/).map((p) => p.trim()).filter(Boolean);
  // Fall back to comma/space split heuristic
  const tidy = s.replace(/\s+/g, " ").trim();
  out[`${prefix}_add1`] = tidy.slice(0, 60).trim();
  out[`${prefix}_add2`] = "";
  out[`${prefix}_add3`] = "";
  return out;
}

export function heuristicParse(rawText) {
  const text = rawText || "";

  // Completed Indian visa application form → dedicated parser.
  if (isVisaApplicationForm(text)) return parseVisaForm(text);

  const profile = emptyProfile();

  // MRZ first — most reliable.
  const mrz = parseMrz(text);
  if (mrz) Object.assign(profile, mrz);

  // Passport number fallback (e.g. one letter + 7 digits, common BD/IN formats).
  if (!profile.passNo) {
    const m = text.match(/\b([A-Z]{1,2}\d{6,8})\b/);
    if (m) profile.passNo = m[1];
  }

  // Dates of issue/expiry by label if MRZ missed them.
  const dateRe = "(\\d{2}[\\/.\\-]\\d{2}[\\/.\\-]\\d{4})";
  const norm = (d) => (d ? d.replace(/[.\-]/g, "/") : "");
  if (!profile.dob) profile.dob = norm((text.match(new RegExp("Date of Birth\\D{0,12}" + dateRe, "i")) || [])[1]);
  if (!profile.passDate) profile.passDate = norm((text.match(new RegExp("Date of Issue\\D{0,12}" + dateRe, "i")) || [])[1]);
  if (!profile.passExpire) profile.passExpire = norm((text.match(new RegExp("Date of Expiry\\D{0,12}" + dateRe, "i")) || [])[1]);

  // Names by label if MRZ missed them.
  if (!profile.surname) profile.surname = findAfter(text, ["Surname", "Family Name"]);
  if (!profile.givenName) profile.givenName = findAfter(text, ["Given Name[s]?", "Given Name/s"]);

  // Misc fields.
  profile.passPlace = profile.passPlace || findAfter(text, ["Place of Issue", "Authority"]);
  profile.pobTown = profile.pobTown || findAfter(text, ["Place of Birth", "Birth Place"]);
  profile.fthrname = profile.fthrname || findAfter(text, ["Father.?s Name", "Name of Father"]);
  profile.mother_name = profile.mother_name || findAfter(text, ["Mother.?s Name", "Name of Mother"]);
  profile.spouse_name = profile.spouse_name || findAfter(text, ["Spouse.?s Name", "Name of Spouse"]);
  const email = (text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) || [])[0];
  if (email) profile.email_id = email;

  // Nationality / NID guesses (Bangladesh-centric source docs).
  if (/BANGLADESH|BGD/i.test(text) && !profile.nationality) profile.nationality = "BANGLADESH";
  const nid = (text.match(/\b(\d{10}|\d{13}|\d{17})\b/) || [])[1];
  if (nid) profile.citizenId = nid;

  return profile;
}

// --- Optional AI extraction via service worker (BYO key) ---
export async function getAiSettings() {
  const s = await chrome.storage.local.get(["aiProvider", "aiApiKey", "aiModel"]);
  return { provider: s.aiProvider || "anthropic", apiKey: s.aiApiKey || "", model: s.aiModel || "" };
}

export async function aiParse({ text, imageBase64, mimeType }) {
  const { provider, apiKey, model } = await getAiSettings();
  if (!apiKey) throw new Error("No AI API key saved in Settings.");

  // Request the optional host permission for the chosen provider before calling.
  const origin = provider === "openai" ? "https://api.openai.com/*" : "https://api.anthropic.com/*";
  const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
  if (!granted) throw new Error("Permission to contact the AI API was denied.");

  const resp = await chrome.runtime.sendMessage({
    type: "AI_EXTRACT", provider, apiKey, model, text, imageBase64, mimeType,
  });
  if (!resp || !resp.ok) throw new Error(resp?.error || "AI extraction failed");

  // Merge AI output onto the full schema so unknown keys stay blank.
  const profile = emptyProfile();
  for (const k of PROFILE_FIELDS) if (resp.data[k] != null) profile[k] = String(resp.data[k]);
  return profile;
}

export { emptyProfile };
