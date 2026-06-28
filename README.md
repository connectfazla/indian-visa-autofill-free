# Indian Visa Autofill Free 🇮🇳

> **Free, open-source Chrome extension that autofills the Indian visa application form
> (`indianvisa-bangladesh.nic.in`) from your passport PDF — 100% locally, no login, no
> credits, no tracking.**

Applying for an Indian visa from Bangladesh means re-typing the same passport details
across a long, multi-page government form. **Indian Visa Autofill Free** reads your
passport / visa **PDF** right inside your browser, turns it into a reusable profile, and
fills every page of the application with one click. The CAPTCHA stays manual — you type it
yourself — and nothing ever leaves your computer.

<p align="center"><em>Local PDF parsing · MRZ reader · multi-page autofill · profile manager · optional bring-your-own AI key</em></p>

---

## ✨ Why use it

- **Free & private** — runs entirely in your browser. No account, no credits, no server, no analytics.
- **Fast** — fill a 6-page visa form in seconds instead of minutes.
- **Reusable profiles** — extract once, autofill for the whole family, edit anytime.
- **Accurate** — reads the passport **MRZ** (machine-readable zone) for reliable name,
  passport number, date of birth, expiry and nationality.
- **Optional AI boost** — plug in *your own* Anthropic or OpenAI key to read passport
  **images** or improve accuracy. The key is stored locally and only ever sent to that provider.

> **No CAPTCHA automation.** This tool never reads, sends, or solves the website's CAPTCHA.
> You enter it yourself — keeping the extension a personal time-saver, not a bot.

---

## 🚀 Features

| | |
|---|---|
| 📄 **Local PDF extraction** | Reads PDF text in-browser with Mozilla PDF.js — fully offline. |
| 🔎 **MRZ + heuristic parser** | Pulls structured data from the passport machine-readable zone and labelled fields. |
| 🤖 **Optional AI extraction** | Bring your own Claude / OpenAI key to parse images or refine results. |
| 👥 **Profile manager** | Extract, edit, rename, hide, search and delete profiles. BGD (PDF) & Passport modes. |
| 📝 **Full field editor** | Every field on the form, with proper dropdowns. |
| ⚡ **One-click multi-page autofill** | Personal, passport, address, family, profession, medical, declarations & place-of-stay. |
| 🏨 **Reference / hotel selector** | Built-in references plus your own saved locations, with a State → District picker. |
| 🧩 **Floating widget** | On-page panel to pick a profile, Fill Form, go to Next Page, or download a PDF draft. |
| 🔁 **Import / export** | Back up or share profiles as plain JSON. |
| 🆔 **Temporary ID history** | Auto-saves the Temporary Application IDs the site generates. |
| 🎨 **Clean, minimal UI** | Lightweight popup and side panel. |

---

## 📦 Installation

### Load unpacked (developer mode)

1. **Download** this repository (green **Code → Download ZIP**) and unzip it, or `git clone` it.
2. Open **`chrome://extensions`** in Chrome (or any Chromium browser — Edge, Brave, Opera).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the project folder (the one containing `manifest.json`).
5. Pin the extension to your toolbar.

> Works on Google Chrome, Microsoft Edge, Brave, and other Chromium browsers (Manifest V3).

---

## 📖 How to use

### 1. Create a profile
1. Click the toolbar icon to open the popup (or the **⇲** side-panel button).
2. Choose a mode:
   - **BGD · PDF** — for the application/passport **PDF**.
   - **Passport** — for a passport **image** (needs an AI key, see below).
3. Click the upload box, pick your file, and press **Extract**.
4. Review the preview (name, passport no, DOB, expiry, nationality) and click **Save Profile**.
5. Optionally open the **editor** to fill in or correct any field.

### 2. Autofill the form
1. Open the Indian visa application at **`indianvisa-bangladesh.nic.in`**.
2. Either:
   - use the **floating widget** (bottom-right) → select a profile → **Fill Form**, or
   - open the popup → select a profile → **Autofill Active Tab**.
3. Use **Next Page ➔** to move through the form and re-fill each page.
4. **Enter the CAPTCHA manually** and continue. ✍️
5. Pick a **reference / hotel** when prompted (built-in options or your own saved ones).

### 3. (Optional) Enable AI extraction
1. Open **⚙ Settings**.
2. Choose **Anthropic (Claude)** or **OpenAI** and paste **your own API key**.
3. Now you can extract passport **images** and use **Refine · AI** for tricky PDFs.

The key is stored only in your browser's local storage and is sent **only** to the provider
you selected — requested as an optional permission at the moment of the call.

---

## ⚙️ Settings

| Setting | What it does |
|---|---|
| **AI provider + key** | Optional. Enables image extraction and "Refine · AI". |
| **Model override** | Optional. Pin a specific model (e.g. `claude-opus-4-8`, `gpt-4o`). |
| **Show floating widget** | Toggle the on-page widget on the visa site. |
| **Auto-fill on page load** | Auto-fills with your last profile (skipped if the page already looks ~70% filled, so it won't overwrite your edits). |

---

## 🔒 Privacy

- Your passport data and profiles never leave your device — they live in `chrome.storage.local`.
- With **no AI key set, the extension makes zero network requests.** You can verify this in
  DevTools → **Network**.
- No analytics, no telemetry, no remote backend, no login.
- The CAPTCHA is never accessed.

---

## 🛠️ How it works

```
passport PDF ──► PDF.js text extraction ──► MRZ + heuristic parser ──► profile (JSON)
                                              └► optional: your AI key ─┘
profile ──► content script ──► fills each page of indianvisa-bangladesh.nic.in
```

- `extract.js` — PDF text extraction + MRZ/heuristic parser + optional AI bridge.
- `content.js` — the page-aware autofill engine, reference selector, and floating widget.
- `ui.js` — popup / side-panel logic (profiles, import/export, settings).
- `background.js` — minimal service worker; only proxies the optional AI request.

---

## 📂 Project structure

```
manifest.json            Chrome MV3 manifest
background.js            Service worker (optional AI proxy only)
content.js              Autofill engine + on-page widget
extract.js              PDF.js + MRZ/heuristic parser + AI bridge
ui.js                   Popup / side-panel logic
popup.html / .css       Popup UI
sidepanel.html          Side-panel UI
editor.html / editor.js Full profile editor
modal.css               On-page widget & modal styles
states-and-districts.json   India state → district reference data
build/                  Mozilla PDF.js (pdf.mjs, pdf.worker.mjs)
icons/                  Extension icons
```

---

## ❓ FAQ

**Is it free?** Yes — completely free and open source.

**Does it need an account or credits?** No. There is no login and no paid backend.

**Does it solve the CAPTCHA?** No, by design. You type the CAPTCHA yourself.

**Do I need an API key?** No. PDFs work fully offline. A key is only needed for passport
*images* or optional AI refinement.

**Which browsers?** Chrome, Edge, Brave, and other Chromium browsers (Manifest V3).

**Is my passport data uploaded anywhere?** No — everything stays in your browser.

---

## 🧰 Tech

Manifest V3 · vanilla JavaScript (ES modules) · [PDF.js](https://mozilla.github.io/pdf.js/)
· ICAO 9303 MRZ parsing · no build step.

## 📜 License

MIT for the extension code (see [LICENSE](LICENSE)). Bundled **PDF.js** is © Mozilla,
licensed under Apache-2.0. `states-and-districts.json` is public reference data.

## ⚠️ Disclaimer

This is an **independent, unofficial** productivity tool. It is not affiliated with,
endorsed by, or connected to the Government of India, the Indian High Commission, or any
official visa service. Always **review every field** before submitting your application.

---

<sub>Keywords: indian visa autofill, indian visa form filler, indianvisa-bangladesh.nic.in
autofill, bangladesh india visa, passport pdf autofill chrome extension, free visa form
autofill, MRZ passport reader, indian visa application helper.</sub>
