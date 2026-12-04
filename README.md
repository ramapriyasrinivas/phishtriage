# PhishTriage 🎣🛡️

**🔗 Live demo: https://phishtriage.phishtriage.workers.dev**

Runs on a **Cloudflare Worker** (`phishtriage`) with **Workers AI** (model **`@cf/meta/llama-3.3-70b-instruct-fp8-fast`**).

Paste a suspicious email, or pick one of three samples, and PhishTriage tells you how risky it is,
**why** it's risky in plain English, and writes a Tier-1 SOC escalation note you can copy straight into a ticket.

Built for the **Best Use of Cloudflare** prize at Tech League Champion Round.

## Features

- Low/Medium/High verdict from both the rule checks and Workers AI, shown side by side
- Plain-English explanation of the social engineering tactics
- **Extracted Indicators (IOCs)**: the sender domain, defanged URLs and matched urgency keywords
- Tier-1 SOC escalation note with defanged links (`hxxp://evil[.]com`), safe to paste into a ticket
- **Download Report (.txt)** with the verdict, IOCs, AI breakdown and SOC note
- **Ask a Follow-Up**: chat with an AI Tier-1 SOC mentor about the email (`POST /api/followup`), with 3 starter buttons. Chat history stays in the browser, so the Worker stays stateless
- 3 sample emails (safe, suspicious, high-risk phishing) and a Clear button

## Cloudflare stack

| Piece | What it does |
|---|---|
| **Cloudflare Worker** (`phishtriage`, `src/index.js`) | Handles `POST /api/analyze` (rule checks plus Workers AI triage) and `POST /api/followup` (SOC mentor Q&A) |
| **Workers AI**, model **`@cf/meta/llama-3.3-70b-instruct-fp8-fast`** | Explains social engineering tactics, gives a Low/Medium/High verdict and writes the SOC note |
| **Workers Static Assets** (`public/`) | Serves the web page from Cloudflare's edge |
| **Workers Logs + Traces** | Turned on in `wrangler.jsonc` for debugging |

## How it works

```
Browser ──POST /api/analyze──▶ Worker
                                 ├─ 1. rules.js: rule-based checks  ──▶ score + findings
                                 ├─ 2. Workers AI (Llama 3.3 70B)   ──▶ tactics, verdict, SOC note
                                 └─ 3. JSON back to the page
```

### 1. Rule-based checks (`src/rules.js`), no AI

Each rule adds points. A score of 0–2 is **Low**, 3–5 is **Medium** and 6 or more is **High**.

| Rule | Points |
|---|---|
| Lookalike domain in a link (`paypa1-secure.com`, `micr0soft…`) | +3 |
| Lookalike sender domain | +3 |
| Link to a raw IP address | +3 |
| Punycode (`xn--`) domain | +3 |
| Asks for passwords, card numbers, gift cards and similar | +2 |
| Urgency words ("urgent", "suspended", "within 24 hours"…) | +1 each, max 3 |
| Link shortener (bit.ly and similar) | +1 |
| Plain `http://` link | +1 |
| Link domain doesn't match the sender's domain | +1 |

### 2. Workers AI

The Worker sends the email **plus the rule findings** to Llama 3.3. It asks for a JSON reply containing
a verdict, a summary, a list of tactics and an escalation note. If the AI call fails, the app still
works and shows the rule-based verdict on its own.

## Run it

```bash
npm install
npx wrangler login      # one time
npm test                # checks the rule engine against the 3 samples
npm run dev             # local dev at http://localhost:8787 (Workers AI runs remotely)
npm run deploy          # deploy to <name>.workers.dev
```

## Development tools

Claude Code (Anthropic) was used as an AI coding assistant during development.

## Files

```
wrangler.jsonc      Worker config: AI binding, static assets, observability
src/index.js        The Worker: API route + Workers AI call
src/rules.js        Rule-based phishing checks + defang()
src/followup.js     Builds the follow-up chat prompt (stateless)
public/index.html   The web page (form, samples, results)
test/rules.test.js  Rule-engine sanity test
```
