// Visa Form Autofill — content script for indianvisa-bangladesh.nic.in
// Fills the multi-page application form from a saved profile.
// NOTE: There is deliberately NO CAPTCHA automation — you type the CAPTCHA yourself.
console.log("Visa Autofill: content script loaded.");

// ---- Default reference locations (hotels / embassy) shown in the stay selector ----
const DEFAULT_REFERENCES = {
  DELHI: { name: "VISHAL HOTEL", add1: "1576 MAIN BAZAR ROAD, PAHARGANJ", add2_pincode: "110021", state: "DELHI", district: "NEW DELHI", phone: "919560640328" },
  KOLKATA: { name: "The Park Hotel", add1: "17, Park St, Taltala", add2_pincode: "700016", state: "WEST BENGAL", district: "KOLKATA", phone: "913322499000" },
  CHENNAI: { name: "The Park Chennai", add1: "601, Anna Salai, Tirumurthy Nagar, Nungambakkam", add2_pincode: "600006", state: "TAMIL NADU", district: "CHENNAI", phone: "914442676000" },
  BANGALORE: { name: "GREENS RESIDENCY", add1: "118, KALASIPALYA MAIN RD, OPPOSITE AYYAPPASWAMY TEMPLE, KALASIPALYA", add2_pincode: "560002", state: "KARNATAKA", district: "BANGALORE", phone: "918026703912" },
  MUMBAI: { name: "Hotel Golden Crown", add1: "Road No. 3, Tank View, Sahar Village, Andheri East", add2_pincode: "400099", state: "MAHARASHTRA", district: "MUMBAI", phone: "91 91524 32787" },
};

// ---- Low-level field helpers ----
function setText(id, value) {
  if (value == null || value === "NILL") return;
  const el = document.getElementById(id);
  if (!el) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new Event("blur", { bubbles: true }));
}

function setSelect(id, value) {
  if (value == null || value === "NILL") return;
  const el = document.getElementById(id);
  if (!el) return;
  let matched = false;
  for (const opt of el.options) {
    if (opt.value === value) { el.value = opt.value; matched = true; break; }
  }
  if (!matched) {
    for (const opt of el.options) {
      if (opt.text.toUpperCase() === String(value).toUpperCase()) { el.value = opt.value; matched = true; break; }
    }
  }
  if (matched) el.dispatchEvent(new Event("change", { bubbles: true }));
  else console.warn(`Visa Autofill: option "${value}" not found in #${id}`);
}

function setRadioByName(name, value) {
  document.querySelectorAll(`input[name="${name}"]`).forEach((el) => {
    if (el.value.toUpperCase() === String(value).toUpperCase()) {
      el.checked = true;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("click", { bubbles: true }));
    }
  });
}

function clickCheckbox(id) {
  const el = document.getElementById(id);
  if (el && !el.checked) el.click();
}

// Read the value that follows a label on the read-only verification page.
function findLabelValue(labelText) {
  const needle = labelText.toLowerCase();
  const nodes = Array.from(document.querySelectorAll("div, td, span, b, th"));
  for (const node of nodes) {
    if (!node.textContent.toLowerCase().includes(needle)) continue;
    if (Array.from(node.children).some((c) => c.textContent.toLowerCase().includes(needle))) continue;
    let sib = node.nextElementSibling;
    let hops = 0;
    while (sib && hops < 3) {
      const t = sib.textContent.trim();
      if (t && t !== ":" && t.length >= 2 && !t.includes("*") && !t.includes("?")) return t;
      sib = sib.nextElementSibling;
      hops++;
    }
  }
  return "";
}

// Wait until a <select> contains a given option (site loads some lists by AJAX).
function waitForOption(id, value, timeout = 10000) {
  return new Promise((resolve) => {
    if (!document.getElementById(id)) return resolve();
    const start = Date.now();
    const want = String(value).toUpperCase();
    const timer = setInterval(() => {
      const el = document.getElementById(id);
      if (!el) { clearInterval(timer); return resolve(); }
      for (const opt of el.options) {
        if (opt.text.toUpperCase() === want || opt.value === String(value)) { clearInterval(timer); return resolve(); }
      }
      if (Date.now() - start > timeout) { clearInterval(timer); console.warn(`Visa Autofill: timeout waiting for ${value} in #${id}`); resolve(); }
    }, 200);
  });
}

function waitForElement(id, timeout = 10000) {
  return new Promise((resolve) => {
    const found = document.getElementById(id);
    if (found) return resolve(found);
    const start = Date.now();
    const timer = setInterval(() => {
      const el = document.getElementById(id);
      if (el) { clearInterval(timer); return resolve(el); }
      if (Date.now() - start > timeout) { clearInterval(timer); resolve(null); }
    }, 200);
  });
}

// Update a Chosen.js-enhanced dropdown so its visible label syncs with the value.
function updateChosen(id, value) {
  try {
    const script = document.createElement("script");
    script.textContent = `(function(){var jq=(typeof jQuery!=='undefined')?jQuery:(typeof $!=='undefined'?$:null);if(jq){var el=jq('#${id}');if(el.length){el.val('${value}').trigger('chosen:updated').trigger('change');}}})();`;
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  } catch (e) { /* ignore */ }
  try {
    const el = document.getElementById(id);
    if (!el) return;
    let label = "";
    for (const opt of el.options) if (opt.value === value) { label = opt.text; break; }
    if (label) {
      const chosen = document.getElementById(id + "_chosen");
      const span = chosen && chosen.querySelector(".chosen-single span");
      if (span) span.textContent = label.trim();
    }
  } catch (e) { /* ignore */ }
}

function injectCss() {
  if (document.getElementById("iv-modal-css")) return;
  const link = document.createElement("link");
  link.id = "iv-modal-css";
  link.rel = "stylesheet";
  link.href = chrome.runtime.getURL("modal.css");
  document.head.appendChild(link);
}

// ---- Page router: detect which form page we are on by a sentinel field ----
function fillForm(data) {
  console.log("Visa Autofill: running autofill router.");
  if (document.getElementById("surname")) return fillPersonal(data);
  if (document.getElementById("pres_add1")) return fillContact(data);
  if (document.getElementById("email_id")) return fillStart(data);
  if (document.getElementById("duration")) return fillVisaDetails(data);
  if (document.getElementById("question_yes_1")) return fillDeclarations();
  if (document.getElementById("place_of_stay1")) { showReferenceSelector(); return; }
  console.log("Visa Autofill: unknown page — nothing to fill.");
}

// ---- Page 0: country / mission / nationality + start modal ----
let initialFieldsTask = null;

async function fillStart(data) {
  console.log("Visa Autofill: page 0 (Start Application).");
  initialFieldsTask = (async () => {
    try {
      setSelect("countryname_id", "BANGLADESH");
      setSelect("missioncode_id", data.missioncode_id || "BGDD");
      await waitForOption("nationality_id", "BANGLADESH", 15000);
      setSelect("nationality_id", "BANGLADESH");
      const nat = document.getElementById("nationality_id");
      if (nat && (nat.value === "" || nat.selectedIndex <= 0)) {
        await new Promise((r) => setTimeout(r, 1000));
        await waitForOption("nationality_id", "BANGLADESH", 10000);
        setSelect("nationality_id", "BANGLADESH");
      }
    } catch (e) { console.error("Visa Autofill: error on page 0", e); }
  })();
  showStartModal(data);
}

function showStartModal(data) {
  if (document.getElementById("iv-visa-modal")) return;
  injectCss();
  const email = data.email_id && data.email_id !== "NILL" ? data.email_id : "";
  const mission = data.missioncode_id || "BGDD";
  const modal = document.createElement("div");
  modal.id = "iv-visa-modal";
  modal.innerHTML = `
    <div class="iv-visa-content">
      <h3>Start Application</h3>
      <div class="iv-email-section">
        <label>Indian Mission/Office:</label>
        <select id="iv-mission-select" class="iv-email-input" style="margin-bottom:15px;">
          <option value="BGDC" ${mission === "BGDC" ? "selected" : ""}>BANGLADESH-CHITTAGONG</option>
          <option value="BGDD" ${mission === "BGDD" ? "selected" : ""}>BANGLADESH-DHAKA</option>
          <option value="BGDK" ${mission === "BGDK" ? "selected" : ""}>BANGLADESH-KHULNA</option>
          <option value="BGDR" ${mission === "BGDR" ? "selected" : ""}>BANGLADESH-RAJSHAHI</option>
          <option value="BGDS" ${mission === "BGDS" ? "selected" : ""}>BANGLADESH-SYLHET</option>
        </select>
        <label>Applicant Email ID:</label>
        <input type="email" id="iv-user-email" class="iv-email-input" value="${email}" placeholder="Enter valid email...">
        <span class="iv-warning">⚠ Please check your email carefully!</span>
      </div>
      <div class="iv-visa-grid">
        <button class="iv-visa-btn btn-tourist" id="btn-tourist">Tourist Visa</button>
        <button class="iv-visa-btn btn-double" id="btn-double">Double Entry</button>
        <button class="iv-visa-btn btn-med-pat" id="btn-med-pat">Medical Patient</button>
        <button class="iv-visa-btn btn-med-att" id="btn-med-att">Medical Attendant</button>
        <button class="iv-visa-btn btn-other" id="btn-other">Others (Manual)</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const proceed = async (purposeCode) => {
    const enteredEmail = document.getElementById("iv-user-email").value;
    const chosenMission = document.getElementById("iv-mission-select").value;
    const prevMission = data.missioncode_id || "BGDD";
    if (enteredEmail) {
      setText("email_id", enteredEmail);
      setText("email_re_id", enteredEmail);
      data.email_id = enteredEmail;
    }
    modal.remove();
    if (initialFieldsTask) { await initialFieldsTask; initialFieldsTask = null; }

    if (chosenMission && chosenMission !== prevMission) {
      setSelect("missioncode_id", chosenMission);
      data.missioncode_id = chosenMission;
      await waitForOption("nationality_id", "BANGLADESH", 15000);
      setSelect("nationality_id", "BANGLADESH");
    }

    setText("dob_id", data.dob);
    setText("jouryney_id", data.jouryney_id);

    if (purposeCode) {
      await new Promise((r) => setTimeout(r, 1500));
      await selectVisaPurpose(purposeCode);
    }
  };

  document.getElementById("btn-tourist").onclick = () => proceed("544");
  document.getElementById("btn-double").onclick = () => proceed("532");
  document.getElementById("btn-med-pat").onclick = () => proceed("545");
  document.getElementById("btn-med-att").onclick = () => proceed("546");
  document.getElementById("btn-other").onclick = () => proceed(null);
}

async function selectVisaPurpose(code) {
  let dropdown = document.getElementById("visaPurposeDropdown");
  if (!dropdown) dropdown = await waitForElement("visaPurposeDropdown", 8000);
  if (dropdown) {
    await waitForOption("visaPurposeDropdown", code, 10000);
    setSelect("visaPurposeDropdown", code);
    updateChosen("visaPurposeDropdown", code);
    await new Promise((r) => setTimeout(r, 800));
    if (dropdown.value !== code) {
      await waitForOption("visaPurposeDropdown", code, 5000);
      setSelect("visaPurposeDropdown", code);
      updateChosen("visaPurposeDropdown", code);
    }
    return;
  }
  // Older layout: separate service + purpose dropdowns.
  const map = { 544: ["3", "234"], 532: ["87", "186"], 545: ["16", "235"], 546: ["16", "236"] };
  const pair = map[code];
  if (!pair) return;
  const [service, purpose] = pair;
  await waitForOption("visaService", service, 10000);
  setSelect("visaService", service);
  await waitForOption("purpose", purpose, 10000);
  setSelect("purpose", purpose);
}

// ---- Page 1: personal + passport ----
function fillPersonal(d) {
  console.log("Visa Autofill: page 1 (Personal).");
  setText("surname", d.surname);
  setText("givenName", d.givenName);
  setText("birth_place", d.pobTown);
  setText("nic_number", d.citizenId);
  setText("identity_marks", d.identity_marks || "NA");
  setText("passport_no", d.passNo);
  setText("passport_issue_place", d.passPlace);
  setText("passport_issue_date", d.passDate);
  setText("passport_expiry_date", d.passExpire);
  setRadioByName("appl.oth_ppt", "NO");
  const noOtherPass = document.querySelector('input[name="othPassYN"][value="N"]');
  if (noOtherPass) noOtherPass.click();
  setText("gender", d.gender);
  setText("country_birth", d.pobCountry);
  setText("religion", d.religion);
  setText("education", d.education);
  setText("nationality", d.nationality);
  setText("nationality_by", d.nationality);
}

// ---- Page 2: address / family / profession ----
function fillContact(d) {
  console.log("Visa Autofill: page 2 (Contact/Family).");
  setText("pres_add1", d.pres_add1);
  setText("pres_add2", d.pres_add2);
  setText("pres_country", d.pres_country);
  setText("pres_add3", d.pres_add3);
  setText("pincode", d.pincode);
  if (d.pres_phone) {
    setText("pres_phone", d.pres_phone.slice(-11));
    setText("mobile", d.pres_phone.slice(-10));
  }
  setText("isd_code1", d.isd_code1);
  setText("perm_address1", d.perm_address1);
  setText("perm_address2", d.perm_address2);
  setText("perm_address3", d.perm_address3);
  setText("fthrname", d.fthrname);
  setText("father_nationality", d.father_nationality);
  setText("father_previous_nationality", d.father_nationality);
  setText("father_country_of_birth", d.father_nationality);
  setText("mother_name", d.mother_name);
  setText("mother_nationality", d.father_nationality);
  setText("mother_previous_nationality", d.father_nationality);
  setText("mother_country_of_birth", d.father_nationality);
  setText("father_place_of_birth", d.father_place_of_birth);
  setText("mother_place_of_birth", d.mother_place_of_birth);
  setSelect("marital_status", d.marital_status);
  if (d.marital_status === "0") {
    setText("spouse_name", d.spouse_name);
    setSelect("spouse_nationality", d.father_nationality);
    setSelect("spouse_previous_nationality", d.father_nationality);
    setText("spouse_place_of_birth", d.spouse_place_of_birth);
    setSelect("spouse_country_of_birth", d.father_nationality);
  }
  setText("occupation", d.occupation);
  setText("empname", d.empname);
  setText("empdesignation", d.empdesignation);
  setText("empaddress", d.empaddress);
  setRadioByName("appl.grandparent_flag", "NO");
  setRadioByName("appl.prev_org", "NO");
}

// ---- Page (medical/visa details) ----
function fillVisaDetails(d) {
  console.log("Visa Autofill: visa details page.");
  setText("visa_serreq_id_129", d.hsptNameMsn);
  setText("visa_serreq_id_130", d.hsptAddMsn);
  setText("visa_serreq_id_131", d.docNameMsn);
  setText("visa_serreq_id_132", d.phMsn);
  setText("visa_serreq_id_134", d.emailMsn);
  setText("visa_serreq_id_124", d.illness);
  setText("duration", d.duration);
  setText("visa_entry_id", d.visa_entry_id);
  setText("entrypoint", d.entrypoint);
  setText("exitpointprc", d.exitpoint);

  const hasOldVisa = d.old_visa_no &&
    !["NILL", "NOTHING SHOWN", ""].includes(String(d.old_visa_no).trim().toUpperCase());
  if (hasOldVisa) {
    setRadioByName("appl.old_visa_flag", "YES");
    setText("prv_visit_add1", d.prv_visit_add1);
    setText("visited_city", d.visited_city);
    setText("old_visa_no", d.old_visa_no);
    setSelect("old_visa_type_id", d.old_visa_type_id);
    setText("oldvisaissueplace", d.oldvisaissueplace);
    setText("oldvisaissuedate", d.oldvisaissuedateRaw);
  } else {
    setRadioByName("appl.old_visa_flag", "NO");
  }
  setRadioByName("appl.refuse_flag", "NO");
  setRadioByName("appl.saarc_flag", "NO");
  const noOtherPass = document.querySelector('input[name="othPassYN"][value="N"]');
  if (noOtherPass) noOtherPass.click();
  setText("country_visited", d.country_visited);

  const sponsor = (!d.spouse_name || ["NILL", "NA"].includes(String(d.spouse_name).trim().toUpperCase()))
    ? d.fthrname : d.spouse_name;
  setText("nameofsponsor_msn", sponsor);
  setText("add1ofsponsor_msn", d.pres_add1);
  setText("add2ofsponsor_msn", `${d.pres_add2}, ${d.pres_add3}`);
  if (d.pres_phone) setText("phoneofsponsor_msn", d.pres_phone.slice(-11));
  showReferenceSelector();
}

// ---- Declarations page: answer NO to security questions ----
function fillDeclarations() {
  for (let i = 1; i <= 6; i++) setRadioByName(`radioName[${i}]`, "NO");
  clickCheckbox("verifyQuestions");
}

// ---- Reference / place-of-stay selector ----
async function showReferenceSelector() {
  if (document.getElementById("iv-modal-backdrop")) return;
  injectCss();
  const custom = (await chrome.storage.local.get(["iv_custom_hotels"])).iv_custom_hotels || [];
  const backdrop = document.createElement("div");
  backdrop.id = "iv-modal-backdrop";

  const esc = (s) => (s ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;") : s);
  let buttons = "";
  Object.keys(DEFAULT_REFERENCES).forEach((k) => { buttons += `<button class="btn-default" data-key="${k}">${k}</button>`; });
  if (custom.length) {
    buttons += '<div style="margin:15px 0 5px;border-top:1px dashed #ccc;padding-top:10px;font-size:11px;color:#777;font-weight:bold;text-align:left;">MY SAVED LOCATIONS</div>';
    custom.forEach((h, i) => {
      buttons += `<div class="custom-hotel-wrapper"><button class="btn-custom" data-index="${i}">${esc(h.name)}</button><div class="btn-delete-custom" data-index="${i}" title="Delete">×</div></div>`;
    });
  }
  buttons += '<button id="btn-add-new-hotel" class="btn-add-new">+ Add New Hotel/Reference</button>';
  backdrop.innerHTML = `<div id="iv-modal-content"><h3>Select Reference</h3><div class="iv-modal-options">${buttons}</div></div>`;
  document.body.appendChild(backdrop);

  backdrop.querySelectorAll(".btn-default").forEach((b) => { b.onclick = () => applyReference(DEFAULT_REFERENCES[b.dataset.key]); });
  backdrop.querySelectorAll(".btn-custom").forEach((b) => { b.onclick = () => applyReference(custom[b.dataset.index]); });
  backdrop.querySelectorAll(".btn-delete-custom").forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      if (!confirm("Delete this saved location permanently?")) return;
      custom.splice(parseInt(b.dataset.index), 1);
      await chrome.storage.local.set({ iv_custom_hotels: custom });
      backdrop.remove();
      showReferenceSelector();
    };
  });
  document.getElementById("btn-add-new-hotel").onclick = () => { backdrop.remove(); showAddReferenceForm(); };
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) backdrop.remove(); });
}

async function showAddReferenceForm() {
  let states = [];
  try {
    const res = await fetch(chrome.runtime.getURL("states-and-districts.json"));
    states = (await res.json()).states;
  } catch (e) { alert("Error: states-and-districts.json missing."); return; }

  const backdrop = document.createElement("div");
  backdrop.id = "iv-modal-backdrop";
  backdrop.innerHTML = `
    <div id="iv-modal-content" style="width:450px;">
      <h3>Add New Reference</h3>
      <div class="iv-modal-form">
        <div class="iv-input-group"><label>Reference Name*</label><input type="text" id="new-name" maxlength="50" placeholder="e.g. VISHAL HOTEL"></div>
        <div class="iv-input-group"><label>Address*</label><input type="text" id="new-addr" maxlength="50" placeholder="e.g. 1576 MAIN BAZAR"></div>
        <div class="iv-input-group"><label>State*</label><select id="new-state"><option value="">Select State</option></select></div>
        <div class="iv-input-group"><label>District*</label><select id="new-dist"><option value="">Select District</option></select></div>
        <div class="iv-input-group"><label>Phone*</label><input type="text" id="new-phone" placeholder="e.g. 91956040328"></div>
        <div class="iv-input-group"><label>Pincode</label><input type="text" id="new-pin" placeholder="e.g. 110021"></div>
        <div class="iv-action-row">
          <button class="btn-cancel" id="btn-cancel-add">Cancel</button>
          <button class="btn-save" id="btn-save-hotel">Save & Select</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(backdrop);

  const stateSel = document.getElementById("new-state");
  const distSel = document.getElementById("new-dist");
  states.forEach((s) => { const o = document.createElement("option"); o.value = s.state; o.text = s.state.toUpperCase(); stateSel.appendChild(o); });
  stateSel.onchange = () => {
    distSel.innerHTML = '<option value="">Select District</option>';
    const found = states.find((s) => s.state === stateSel.value);
    if (found) found.districts.forEach((d) => { const o = document.createElement("option"); o.value = d; o.text = d.toUpperCase(); distSel.appendChild(o); });
  };
  document.getElementById("btn-save-hotel").onclick = async () => {
    const ref = {
      name: document.getElementById("new-name").value.toUpperCase(),
      add1: document.getElementById("new-addr").value.toUpperCase(),
      state: stateSel.options[stateSel.selectedIndex].text,
      district: document.getElementById("new-dist").value.toUpperCase(),
      phone: document.getElementById("new-phone").value,
      add2_pincode: document.getElementById("new-pin").value,
    };
    if (!ref.name || !ref.state || !ref.district || ref.state === "SELECT STATE") { alert("Please fill all required fields."); return; }
    const list = (await chrome.storage.local.get(["iv_custom_hotels"])).iv_custom_hotels || [];
    list.push(ref);
    await chrome.storage.local.set({ iv_custom_hotels: list });
    backdrop.remove();
    applyReference(ref);
  };
  document.getElementById("btn-cancel-add").onclick = () => { backdrop.remove(); showReferenceSelector(); };
}

async function applyReference(ref) {
  if (!ref) return;
  const backdrop = document.getElementById("iv-modal-backdrop");
  if (backdrop) backdrop.remove();
  try {
    if (document.getElementById("nameofsponsor_ind")) {
      setText("nameofsponsor_ind", ref.name);
      setText("add1ofsponsor_ind", ref.add1);
      setText("add2ofsponsor_ind", ref.add2_pincode);
      setText("phoneofsponsor_ind", ref.phone);
      setSelect("stateofsponsor_ind", ref.state);
      await new Promise((r) => setTimeout(r, 1000));
      await waitForOption("districtofsponsor_ind", ref.district);
      setSelect("districtofsponsor_ind", ref.district);
    } else if (document.getElementById("place_of_stay1")) {
      setText("place_of_stay1", ref.name);
      setText("pos_address1", ref.add1);
      setText("pos_phone1", ref.phone);
      setSelect("pos_state_id1", ref.state);
      await new Promise((r) => setTimeout(r, 1000));
      await waitForOption("pos_dist_id1", ref.district);
      setSelect("pos_dist_id1", ref.district);
    }
  } catch (e) {
    console.error(e);
    alert("Could not auto-select the District. Please check the State is correct.");
  }
}

// ---- Temporary Application ID capture (local convenience history) ----
async function captureTempId() {
  const m = document.body.innerText.match(/Temporary Application ID\s*:\s*([A-Z0-9]+)/i);
  if (!m) return null;
  const id = m[1];
  let list = (await chrome.storage.local.get("recentTempIds")).recentTempIds || [];
  if (list.some((x) => x.id === id)) return id;
  let passport = "Unknown";
  const cached = sessionStorage.getItem("autofillData");
  if (cached) { try { const d = JSON.parse(cached); if (d.passNo) passport = d.passNo; } catch (e) {} }
  list.push({ id, passport, timestamp: Date.now() });
  if (list.length > 20) list = list.sort((a, b) => b.timestamp - a.timestamp).slice(0, 20);
  await chrome.storage.local.set({ recentTempIds: list });
  return id;
}

// ---- Floating on-page widget ----
async function buildWidget(tempId) {
  if (document.getElementById("iv-float-widget-container")) return;
  injectCss();
  const box = document.createElement("div");
  box.id = "iv-float-widget-container";
  box.className = "iv-floating-widget";

  const tempIdHtml = tempId
    ? `<div class="iv-float-temp-id"><span>${tempId}</span><button class="iv-float-copy-btn" id="iv-btn-copy-id">COPY</button></div>`
    : "";
  const downloadBtn = window.location.href.includes("/visa/Verification")
    ? '<button class="iv-float-btn" id="iv-float-btn-download" style="background:#e67e22;width:100%;margin-top:8px;font-weight:bold;border-radius:6px;">Download PDF</button>'
    : "";

  box.innerHTML = `
    <div class="iv-float-header">
      <h3 class="iv-float-title">Indian Visa Autofill Free</h3>
      <button id="iv-float-close-btn" style="background:none;border:none;font-size:18px;line-height:1;cursor:pointer;color:#636e72;">&times;</button>
    </div>
    ${tempIdHtml}
    <div class="iv-float-toggle-row">
      <div class="iv-float-toggle-btn active" id="iv-toggle-bgd">BGD</div>
      <div class="iv-float-toggle-btn" id="iv-toggle-pass">PASS</div>
    </div>
    <select class="iv-float-select" id="iv-float-profile-select"><option value="">Select Profile</option></select>
    <div class="iv-float-actions">
      <button class="iv-float-btn iv-float-btn-fill" id="iv-float-btn-fill">Fill Form</button>
      <button class="iv-float-btn iv-float-btn-next" id="iv-float-btn-next">Next Page ➔</button>
    </div>
    ${downloadBtn}`;
  document.body.appendChild(box);

  const copyBtn = document.getElementById("iv-btn-copy-id");
  if (copyBtn) copyBtn.onclick = () => { navigator.clipboard.writeText(tempId); copyBtn.innerText = "COPIED!"; setTimeout(() => (copyBtn.innerText = "COPY"), 2000); };
  document.getElementById("iv-float-close-btn").onclick = () => box.remove();

  const bgdBtn = document.getElementById("iv-toggle-bgd");
  const passBtn = document.getElementById("iv-toggle-pass");
  const select = document.getElementById("iv-float-profile-select");

  const loadProfiles = async (mode) => {
    bgdBtn.className = mode === "BGD" ? "iv-float-toggle-btn active" : "iv-float-toggle-btn";
    passBtn.className = mode === "PASSPORT" ? "iv-float-toggle-btn active" : "iv-float-toggle-btn";
    select.innerHTML = '<option value="">Select Profile</option>';
    const all = await chrome.storage.local.get(null);
    const last = all.lastSelectedProfile;
    for (const key in all) {
      if (!key.startsWith("BGD_") && !key.startsWith("PASSPORT_")) continue;
      const p = all[key];
      if (p._type !== mode || p._isHidden) continue;
      const opt = document.createElement("option");
      opt.value = key;
      opt.text = p._savedName || "Unknown";
      if (key === last) opt.selected = true;
      select.appendChild(opt);
    }
  };

  const stored = await chrome.storage.local.get("lastServiceMode");
  await loadProfiles(stored.lastServiceMode || "BGD");
  bgdBtn.onclick = async () => { await chrome.storage.local.set({ lastServiceMode: "BGD" }); loadProfiles("BGD"); };
  passBtn.onclick = async () => { await chrome.storage.local.set({ lastServiceMode: "PASSPORT" }); loadProfiles("PASSPORT"); };
  select.onchange = async () => { if (select.value) await chrome.storage.local.set({ lastSelectedProfile: select.value }); };

  document.getElementById("iv-float-btn-fill").onclick = async () => {
    const key = select.value;
    if (!key) return alert("Please select a profile.");
    const got = await chrome.storage.local.get(key);
    if (got[key]) {
      sessionStorage.setItem("autofillData", JSON.stringify(got[key]));
      fillForm(got[key]);
    }
  };
  document.getElementById("iv-float-btn-next").onclick = () => {
    const btn = document.querySelector('input[value="Save and Continue"], input[value="Continue"]');
    if (btn) btn.click();
  };
  const dl = document.getElementById("iv-float-btn-download");
  if (dl) dl.onclick = () => {
    const sur = findLabelValue("Surname (as shown in your Passport)") || findLabelValue("Surname/Family Name");
    const giv = findLabelValue("Given Name/s (Complete as in Passport)") || findLabelValue("Given Name/s");
    const pass = findLabelValue("Passport Number");
    const parts = [giv, sur, pass].filter(Boolean);
    parts.push("(Draft)");
    const title = parts.join(" ").trim().replace(/[<>:"/\\|?*]/g, "");
    const original = document.title;
    document.title = title;
    window.print();
    setTimeout(() => { document.title = original; }, 1000);
  };
}

// ---- Messages from popup / side panel ----
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "FILL_FORM") {
    sessionStorage.setItem("autofillData", JSON.stringify(msg.data));
    fillForm(msg.data);
  }
});

// ---- Boot ----
async function boot() {
  const tempId = await captureTempId();
  const settings = await chrome.storage.local.get(["showWidget", "autoFillOnLoad", "lastSelectedProfile"]);
  if (settings.showWidget !== false) buildWidget(tempId);

  if (settings.autoFillOnLoad === true && settings.lastSelectedProfile) {
    setTimeout(async () => {
      const got = await chrome.storage.local.get(settings.lastSelectedProfile);
      const data = got[settings.lastSelectedProfile];
      if (data && !pageLooksFilled()) {
        sessionStorage.setItem("autofillData", JSON.stringify(data));
        fillForm(data);
      }
    }, 500);
  }
}

// Skip auto-fill if the page already looks ~70% filled (don't clobber user edits).
function pageLooksFilled() {
  const inputs = Array.from(document.querySelectorAll("input, select")).filter((el) => {
    if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
    if (el.id === "captcha" || el.id === "capt") return false;
    if (el.tagName === "INPUT") {
      const t = (el.type || "text").toLowerCase();
      if (["button", "submit", "checkbox", "radio", "hidden", "file", "image"].includes(t)) return false;
    }
    return true;
  });
  const checks = Array.from(document.querySelectorAll('input[type="checkbox"]')).filter((e) => e.offsetWidth > 0);
  const radios = [...new Set(Array.from(document.querySelectorAll('input[type="radio"]')).filter((e) => e.offsetWidth > 0 && e.name).map((e) => e.name))];
  const total = inputs.length + checks.length + radios.length;
  if (total === 0) return false;
  let filled = 0;
  inputs.forEach((el) => {
    const v = el.value ? el.value.trim() : "";
    if (el.tagName === "SELECT") { if (v && !v.toLowerCase().includes("select")) filled++; }
    else if (v) filled++;
  });
  checks.forEach((e) => { if (e.checked) filled++; });
  radios.forEach((n) => { if (document.querySelector(`input[name="${n}"]:checked`)) filled++; });
  return filled / total >= 0.7;
}

if (document.readyState === "complete" || document.readyState === "interactive") setTimeout(boot, 500);
else document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 500));

// Rebuild the widget when relevant settings change.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.showWidget) {
    const existing = document.getElementById("iv-float-widget-container");
    if (existing) existing.remove();
    if (changes.showWidget.newValue !== false) captureTempId().then(buildWidget);
  }
});
