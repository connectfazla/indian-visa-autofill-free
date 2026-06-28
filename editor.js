// Profile editor: loads a stored profile by ?profile=<key>, lets the user edit
// every field, and saves it back to chrome.storage.local.
const nameEl = document.getElementById("profileName");
const saveButtons = document.querySelectorAll(".saveButton");
const statusEls = document.querySelectorAll(".status");
const container = document.querySelector(".container");

let profileKey = "";
let profile = {};

document.addEventListener("DOMContentLoaded", async () => {
  const key = new URLSearchParams(window.location.search).get("profile");
  if (!key) { document.body.innerHTML = "<h1>Error: No profile selected.</h1>"; return; }
  profileKey = key;
  nameEl.textContent = "Loading...";

  const got = await chrome.storage.local.get(key);
  if (!got[key]) { document.body.innerHTML = `<h1>Error: Could not load data for ${key}.</h1>`; return; }
  profile = got[key];
  nameEl.textContent = profile._savedName || key;

  container.querySelectorAll("input, select, textarea").forEach((el) => {
    if (!Object.prototype.hasOwnProperty.call(profile, el.id)) return;
    const val = profile[el.id];
    if (el.tagName === "SELECT") {
      if (Array.from(el.options).some((o) => o.value === String(val))) {
        el.value = val;
      } else {
        const match = Array.from(el.options).find((o) => o.text.toUpperCase() === String(val).toUpperCase());
        if (match) el.value = match.value;
      }
    } else {
      el.value = val;
    }
  });
});

saveButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    statusEls.forEach((s) => (s.textContent = "Saving..."));
    const updated = { ...profile };
    container.querySelectorAll("input, select, textarea").forEach((el) => {
      if (el.id) updated[el.id] = el.value;
    });
    // Keep a human-readable label for the previous-visa-type dropdown.
    const oldVisaType = document.getElementById("old_visa_type_id");
    if (oldVisaType) updated.oldVisaTypeRaw = oldVisaType.options[oldVisaType.selectedIndex]?.text || "";

    await chrome.storage.local.set({ [profileKey]: updated });
    profile = updated;
    statusEls.forEach((s) => (s.textContent = "Saved!"));
    setTimeout(() => statusEls.forEach((s) => (s.textContent = "")), 2000);
  });
});
