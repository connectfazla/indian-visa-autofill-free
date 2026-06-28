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
    text += content.items.map((it) => it.str).join(" ") + "\n";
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

export function heuristicParse(rawText) {
  const text = rawText || "";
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
