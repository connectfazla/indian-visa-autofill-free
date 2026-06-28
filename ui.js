// Shared UI logic for popup.html and sidepanel.html.
import {
  extractPdfText, heuristicParse, aiParse, fileToBase64, getAiSettings,
} from "./extract.js";

const $ = (id) => document.getElementById(id);

const RESERVED = [
  "lastServiceMode", "lastSelectedProfile", "recentTempIds",
  "iv_custom_hotels", "aiProvider", "aiApiKey", "aiModel",
  "autoFillOnLoad", "showWidget",
];

let pendingProfile = null; // holds a freshly extracted, not-yet-saved profile

function setStatus(msg, kind = "") {
  const el = $("statusMessage");
  if (!el) return;
  el.textContent = msg;
  el.className = kind;
}

function currentMode() {
  return $("btn-bgd").classList.contains("active") ? "BGD" : "PASSPORT";
}

// ---- Mode toggle ----
function applyMode(mode) {
  $("btn-bgd").className = mode === "BGD" ? "toggle-btn active" : "toggle-btn";
  $("btn-passport").className = mode === "PASSPORT" ? "toggle-btn active" : "toggle-btn";
  const hint = $("uploadHint");
  if (hint) hint.textContent = mode === "BGD"
    ? "Upload the application PDF (text is read locally)."
    : "Upload a passport image or PDF. Images need an AI key (Settings).";
}

function setMode(mode) {
  chrome.storage.local.set({ lastServiceMode: mode });
  applyMode(mode);
  renderProfiles(false);
}

// ---- Profile list ----
async function renderProfiles(hidden) {
  const listEl = $(hidden ? "hiddenProfileList" : "profileList");
  if (!listEl) return;
  listEl.innerHTML = "";
  const all = await chrome.storage.local.get(null);
  const last = all.lastSelectedProfile;
  const mode = currentMode();
  const search = ($("searchInput")?.value || "").toLowerCase();

  const keys = Object.keys(all)
    .filter((k) => (k.startsWith("BGD_") || k.startsWith("PASSPORT_")))
    .filter((k) => all[k]._type === mode)
    .filter((k) => (hidden ? all[k]._isHidden === true : all[k]._isHidden !== true))
    .sort().reverse();

  let count = 0;
  for (const key of keys) {
    const p = all[key];
    const name = p._savedName || "Unknown";
    if (search && !name.toLowerCase().includes(search)) continue;
    count++;

    const row = document.createElement("div");
    row.className = "profile-item";
    row.dataset.key = key;
    if (key === last) row.classList.add("selected");

    const actions = hidden
      ? '<button class="show-btn">Show</button><button class="del-btn">Del</button>'
      : '<button class="edit-btn">Edit</button><button class="rename-btn">Name</button><button class="hide-btn">Hide</button><button class="del-btn">Del</button>';
    row.innerHTML = `<span class="profile-name">${escapeHtml(name)}</span><div class="profile-actions">${actions}</div>`;

    if (!hidden) {
      row.addEventListener("click", async (e) => {
        if (e.target.tagName === "BUTTON") return;
        await chrome.storage.local.set({ lastSelectedProfile: key });
        document.querySelectorAll(".profile-item").forEach((r) => r.classList.remove("selected"));
        row.classList.add("selected");
      });
    }
    wireRowButtons(row, key, p, mode, hidden);
    listEl.appendChild(row);
  }
  if (count === 0) listEl.innerHTML = '<div class="empty">No profiles found.</div>';
}

function wireRowButtons(row, key, p, mode, hidden) {
  const edit = row.querySelector(".edit-btn");
  if (edit) edit.onclick = () => chrome.tabs.create({ url: `editor.html?profile=${encodeURIComponent(key)}` });

  const rename = row.querySelector(".rename-btn");
  if (rename) rename.onclick = async () => {
    const name = prompt("New profile name:", p._savedName);
    if (name && name !== p._savedName) {
      const moved = { ...p, _savedName: name };
      const newKey = `${mode}_${Date.now()}`;
      await chrome.storage.local.set({ [newKey]: moved });
      await chrome.storage.local.remove(key);
      const last = (await chrome.storage.local.get("lastSelectedProfile")).lastSelectedProfile;
      if (key === last) await chrome.storage.local.set({ lastSelectedProfile: newKey });
      renderProfiles(false);
    }
  };

  const hide = row.querySelector(".hide-btn");
  if (hide) hide.onclick = async () => {
    if (!confirm("Hide this profile?")) return;
    p._isHidden = true;
    await chrome.storage.local.set({ [key]: p });
    renderProfiles(false);
  };

  const show = row.querySelector(".show-btn");
  if (show) show.onclick = async () => {
    p._isHidden = false;
    await chrome.storage.local.set({ [key]: p });
    renderProfiles(true);
  };

  row.querySelector(".del-btn").onclick = async () => {
    if (!confirm("Delete this profile permanently?")) return;
    await chrome.storage.local.remove(key);
    renderProfiles(hidden);
  };
}

// ---- Extraction ----
async function onExtract() {
  const fileEl = $("fileUpload");
  const file = fileEl?.files[0];
  if (!file) return setStatus("Please choose a file.", "error");
  if (file.size > 8 * 1024 * 1024) { fileEl.value = ""; return setStatus("File too large (max 8MB).", "error"); }

  const mode = currentMode();
  const isPdf = file.type === "application/pdf";
  setStatus("Reading document...", "processing");
  $("extractBtn").disabled = true;

  try {
    let profile;
    if (isPdf) {
      const text = await extractPdfText(file);
      profile = heuristicParse(text);
      pendingProfile = { ...profile, _sourceText: text };
    } else {
      // Image: local heuristics can't OCR — require the AI key.
      const { apiKey } = await getAiSettings();
      if (!apiKey) throw new Error("Image files need an AI key. Add one in Settings, or upload a PDF.");
      setStatus("Extracting with AI...", "processing");
      const base64 = await fileToBase64(file);
      profile = await aiParse({ imageBase64: base64, mimeType: file.type });
      pendingProfile = { ...profile };
    }
    pendingProfile._type = mode;
    showPreview(pendingProfile);
    setStatus("Review the result, then save.", "success");
  } catch (err) {
    console.error(err);
    setStatus(err.message, "error");
  } finally {
    $("extractBtn").disabled = false;
  }
}

async function onRefineAi() {
  if (!pendingProfile) return setStatus("Extract a document first.", "error");
  const { apiKey } = await getAiSettings();
  if (!apiKey) return setStatus("No AI key saved. Add one in Settings.", "error");
  setStatus("Refining with AI...", "processing");
  try {
    const refined = await aiParse({ text: pendingProfile._sourceText || "" });
    refined._type = pendingProfile._type;
    refined._sourceText = pendingProfile._sourceText;
    pendingProfile = refined;
    showPreview(pendingProfile);
    setStatus("Refined. Review and save.", "success");
  } catch (err) {
    setStatus(err.message, "error");
  }
}

function profileDisplayName(p) {
  const parts = [p.givenName, p.surname].filter(Boolean);
  return parts.length ? parts.join(" ") : "New Profile";
}

function showPreview(p) {
  const box = $("previewBox");
  if (!box) return;
  const name = profileDisplayName(p);
  box.classList.remove("hidden");
  $("previewFields").innerHTML = `
    <div><b>Name:</b> ${escapeHtml(name)}</div>
    <div><b>Passport:</b> ${escapeHtml(p.passNo || "—")}</div>
    <div><b>DOB:</b> ${escapeHtml(p.dob || "—")}</div>
    <div><b>Expiry:</b> ${escapeHtml(p.passExpire || "—")}</div>
    <div><b>Nationality:</b> ${escapeHtml(p.nationality || "—")}</div>`;
}

async function onSaveProfile() {
  if (!pendingProfile) return;
  const p = { ...pendingProfile };
  delete p._sourceText;
  p._savedName = profileDisplayName(p);
  const key = `${p._type}_${Date.now()}`;
  await chrome.storage.local.set({ [key]: p, lastSelectedProfile: key });
  pendingProfile = null;
  $("previewBox").classList.add("hidden");
  $("fileUpload").value = "";
  $("fileName").textContent = "";
  setStatus("Saved.", "success");
  renderProfiles(false);
  if (confirm(`Saved "${p._savedName}". Open it in the editor?`)) {
    chrome.tabs.create({ url: `editor.html?profile=${encodeURIComponent(key)}` });
  }
}

// ---- Autofill the active tab ----
async function onAutofill() {
  const selected = document.querySelector(".profile-item.selected");
  if (!selected) return setStatus("Select a profile first.", "error");
  const key = selected.dataset.key;
  const got = await chrome.storage.local.get(key);
  if (!got[key]) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/indianvisa-bangladesh\.nic\.in/.test(tab.url || "")) {
    return setStatus("Open the visa application page first.", "error");
  }
  chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }, () => {
    chrome.tabs.sendMessage(tab.id, { type: "FILL_FORM", data: got[key] });
    if (typeof window.close === "function") window.close();
  });
}

// ---- Import / Export (plain JSON for transparency) ----
function gatherProfiles(all) {
  const out = {};
  for (const k in all) {
    if (RESERVED.includes(k)) continue;
    if (all[k] && all[k]._type) out[k] = all[k];
  }
  return out;
}

async function onExportAll() {
  const all = await chrome.storage.local.get(null);
  const profiles = gatherProfiles(all);
  if (Object.keys(profiles).length === 0) return setStatus("No profiles to export.", "error");
  downloadJson(JSON.stringify(profiles, null, 2), "visa-profiles.json");
}

function onImportClick() { $("importFileInput").click(); }

async function onImportFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    let parsed;
    try { parsed = JSON.parse(ev.target.result); } catch { return alert("Invalid or corrupted profile file."); }
    const all = await chrome.storage.local.get(null);
    const toSet = {};
    let imported = 0;
    for (const k in parsed) {
      const p = parsed[k];
      if (!p || !p._type) continue;
      let key = k;
      if (all[key]) {
        key = `${p._type}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        if (p._savedName) p._savedName += " (Imported)";
      }
      toSet[key] = p;
      imported++;
    }
    if (imported > 0) {
      await chrome.storage.local.set(toSet);
      alert(`Imported ${imported} profile(s).`);
      renderProfiles(false);
    } else {
      alert("No valid profiles found in that file.");
    }
    $("importFileInput").value = "";
  };
  reader.readAsText(file);
}

function downloadJson(content, filename) {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  if (chrome.downloads && chrome.downloads.download) {
    chrome.permissions.request({ permissions: ["downloads"] }, (granted) => {
      if (granted) chrome.downloads.download({ url, filename, conflictAction: "uniquify" }, () => URL.revokeObjectURL(url));
      else fallbackDownload(url, filename);
    });
  } else {
    fallbackDownload(url, filename);
  }
}

function fallbackDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---- Views ----
function showView(id) {
  ["main-content", "hidden-view", "temp-ids-view", "settings-view"].forEach((v) => {
    const el = $(v);
    if (el) el.classList.toggle("hidden", v !== id);
  });
}

async function renderTempIds() {
  const el = $("tempIdsList");
  el.innerHTML = "";
  const list = (await chrome.storage.local.get("recentTempIds")).recentTempIds || [];
  if (list.length === 0) { el.innerHTML = '<div class="empty">No Temporary IDs saved yet.</div>'; return; }
  list.sort((a, b) => b.timestamp - a.timestamp).forEach((t) => {
    const row = document.createElement("div");
    row.className = "temp-id-row";
    row.innerHTML = `<div class="temp-id-val">${escapeHtml(t.id)}</div>
      <div class="temp-id-pass">Passport: ${escapeHtml(t.passport || "Unknown")}</div>
      <div class="temp-id-date">${new Date(t.timestamp).toLocaleString()}</div>`;
    el.appendChild(row);
  });
}

async function loadSettings() {
  const s = await chrome.storage.local.get(["aiProvider", "aiApiKey", "aiModel", "autoFillOnLoad", "showWidget"]);
  $("aiProvider").value = s.aiProvider || "anthropic";
  $("aiApiKey").value = s.aiApiKey || "";
  $("aiModel").value = s.aiModel || "";
  $("autoFillOnLoadToggle").checked = s.autoFillOnLoad === true;
  $("showWidgetToggle").checked = s.showWidget !== false;
}

async function saveSettings() {
  await chrome.storage.local.set({
    aiProvider: $("aiProvider").value,
    aiApiKey: $("aiApiKey").value.trim(),
    aiModel: $("aiModel").value.trim(),
    autoFillOnLoad: $("autoFillOnLoadToggle").checked,
    showWidget: $("showWidgetToggle").checked,
  });
  setStatus("Settings saved.", "success");
  showView("main-content");
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---- Wire up ----
document.addEventListener("DOMContentLoaded", async () => {
  $("btn-bgd").onclick = () => setMode("BGD");
  $("btn-passport").onclick = () => setMode("PASSPORT");
  $("fileUpload").addEventListener("change", (e) => {
    const f = e.target.files[0];
    $("fileName").textContent = f ? f.name : "";
  });
  $("extractBtn").onclick = onExtract;
  $("refineAiBtn").onclick = onRefineAi;
  $("savePreviewBtn").onclick = onSaveProfile;
  $("discardPreviewBtn").onclick = () => { pendingProfile = null; $("previewBox").classList.add("hidden"); $("fileUpload").value = ""; $("fileName").textContent = ""; setStatus("", ""); };
  $("autofillButton").onclick = onAutofill;
  $("searchInput").addEventListener("input", () => renderProfiles(false));

  $("viewHiddenBtn").onclick = () => { showView("hidden-view"); renderProfiles(true); };
  $("backToMainBtn").onclick = () => showView("main-content");
  $("viewTempIdsBtn").onclick = () => { showView("temp-ids-view"); renderTempIds(); };
  $("backFromTempIdsBtn").onclick = () => showView("main-content");
  $("settingsBtn").onclick = () => { showView("settings-view"); loadSettings(); };
  $("backFromSettingsBtn").onclick = () => showView("main-content");
  $("saveSettingsBtn").onclick = saveSettings;

  $("exportBtn").onclick = onExportAll;
  $("importBtn").onclick = onImportClick;
  $("importFileInput").addEventListener("change", onImportFile);

  const sidePanelBtn = $("openSidePanelBtn");
  if (sidePanelBtn) sidePanelBtn.onclick = async () => {
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel && chrome.sidePanel.open) { await chrome.sidePanel.open({ windowId: win.id }); window.close(); }
    else alert("Side Panel not supported in this browser.");
  };

  const mode = (await chrome.storage.local.get("lastServiceMode")).lastServiceMode || "BGD";
  applyMode(mode);
  renderProfiles(false);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (Object.keys(changes).some((k) => k.startsWith("BGD_") || k.startsWith("PASSPORT_") || k === "lastSelectedProfile")) {
      renderProfiles(!$("hidden-view").classList.contains("hidden"));
    }
  });
});
