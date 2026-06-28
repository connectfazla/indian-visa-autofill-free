// Minimal service worker.
// Its only job: proxy the optional "Bring Your Own Key" AI extraction request,
// so the API call uses the extension's optional host permission and avoids page CORS.
// There is NO login, NO credit system, and NO third-party backend.

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "AI_EXTRACT") {
    handleAiExtract(msg)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || "AI request failed" }));
    return true; // keep the message channel open for the async response
  }
});

// Open the side panel when the toolbar icon is clicked (optional convenience).
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}

const SCHEMA_HINT = `Return ONLY a JSON object (no markdown, no prose) with these keys when present, all values as strings:
surname, givenName, gender (M/F/X), dob (dd/mm/yyyy), pobTown, pobCountry, citizenId,
religion, education, nationality, passNo, passPlace, passDate (dd/mm/yyyy),
passExpire (dd/mm/yyyy), pres_add1, pres_add2, pres_add3, pres_country, pincode,
pres_phone, mobile, email_id, perm_address1, perm_address2, perm_address3,
fthrname, father_nationality, father_place_of_birth, mother_name, mother_place_of_birth,
marital_status (0=Married 1=Single), spouse_name, occupation, empname, empdesignation, empaddress.
Use empty string for anything you cannot read. Dates must be dd/mm/yyyy.`;

async function handleAiExtract({ provider, apiKey, model, imageBase64, mimeType, text }) {
  if (!apiKey) throw new Error("No API key set");
  if (provider === "anthropic") {
    return callAnthropic({ apiKey, model, imageBase64, mimeType, text });
  }
  return callOpenAI({ apiKey, model, imageBase64, mimeType, text });
}

function stripToJson(s) {
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Model did not return JSON");
  return JSON.parse(s.slice(start, end + 1));
}

async function callAnthropic({ apiKey, model, imageBase64, mimeType, text }) {
  const content = [];
  if (imageBase64) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: mimeType || "image/jpeg", data: imageBase64 },
    });
  }
  content.push({
    type: "text",
    text: `${SCHEMA_HINT}\n\nDocument:\n${text || "(see attached image)"}`,
  });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: model || "claude-opus-4-8",
      max_tokens: 1500,
      messages: [{ role: "user", content }],
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || `Anthropic ${res.status}`);
  const out = (json.content || []).map((c) => c.text || "").join("");
  return stripToJson(out);
}

async function callOpenAI({ apiKey, model, imageBase64, mimeType, text }) {
  const content = [{ type: "text", text: `${SCHEMA_HINT}\n\nDocument:\n${text || "(see attached image)"}` }];
  if (imageBase64) {
    content.push({
      type: "image_url",
      image_url: { url: `data:${mimeType || "image/jpeg"};base64,${imageBase64}` },
    });
  }
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: model || "gpt-4o",
      messages: [{ role: "user", content }],
      max_tokens: 1500,
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || `OpenAI ${res.status}`);
  return stripToJson(json.choices?.[0]?.message?.content || "");
}
