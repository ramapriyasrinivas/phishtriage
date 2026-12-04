// =============================================================
// index.js — the PhishTriage Cloudflare Worker.
//
// Flow for POST /api/analyze:
//   1. Read the email the user pasted (sender, subject, body, links).
//   2. Run our simple rule checks (rules.js) -> score + findings.
//   3. Send the email AND the rule findings to Workers AI.
//   4. Workers AI explains the tactics, gives a Low/Medium/High
//      verdict, and writes a Tier-1 SOC escalation note.
//   5. Return everything to the web page as JSON.
//
// The web page itself (public/index.html) is served automatically
// by Cloudflare's static assets; this Worker only handles /api/*.
// =============================================================

import { runRules, defang } from "./rules.js";
import { buildFollowupMessages } from "./followup.js";

// The Workers AI model we use. Meta's Llama 3.3 70B, fp8 "fast" version.
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Stop huge pastes from blowing up the AI prompt.
const MAX_FIELD_LENGTH = 8000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/analyze" && request.method === "POST") {
      return handleAnalyze(request, env);
    }

    if (url.pathname === "/api/followup" && request.method === "POST") {
      return handleFollowup(request, env);
    }

    return json({ error: "Not found" }, 404);
  },
};

async function handleAnalyze(request, env) {
  // ---- 1. Read and tidy the input ----
  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }

  const email = {
    sender: clip(input.sender),
    subject: clip(input.subject),
    body: clip(input.body),
    links: clip(input.links),
  };

  if (!email.body && !email.subject) {
    return json({ error: "Please provide at least a subject or body." }, 400);
  }

  // ---- 2. Rule-based checks (fast, predictable, no AI) ----
  const rules = runRules(email);

  // ---- 3 & 4. Ask Workers AI to explain and triage ----
  let ai;
  try {
    ai = await askWorkersAI(env, email, rules);
  } catch (err) {
    // If AI is down, the app still works using the rule verdict alone.
    console.error(JSON.stringify({ msg: "Workers AI failed", error: String(err) }));
    ai = {
      verdict: rules.verdict,
      tactics: ["AI explanation unavailable; showing rule-based results only."],
      summary: "",
      escalation_note: "",
      ai_error: true,
    };
  }

  // ---- 5. Send it all back ----
  return json({ model: MODEL, rules, ai });
}

// ---- POST /api/followup ----
// Body: { email, findings, verdict, question, history }
// Stateless: the browser sends the chat history each time; we store nothing.
async function handleFollowup(request, env) {
  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }

  // Turn the input into chat messages (this also validates it).
  let messages;
  try {
    messages = buildFollowupMessages(input);
  } catch (err) {
    return json({ error: err.message }, 400);
  }

  try {
    const result = await env.AI.run(MODEL, { messages, max_tokens: 400, temperature: 0.3 });
    const answer = String(result?.response ?? "").trim();
    if (!answer) throw new Error("Empty AI response");
    // Defang any links/domains so the answer is safe to copy around.
    return json({ answer: defang(answer) });
  } catch (err) {
    console.error(JSON.stringify({ msg: "Follow-up AI failed", error: String(err) }));
    return json({ error: "The AI mentor is unavailable right now. Please try again." }, 502);
  }
}

// Builds the prompt, calls the model, and parses its JSON answer.
async function askWorkersAI(env, email, rules) {
  const systemPrompt = `You are a Tier-1 SOC analyst assistant who triages suspicious emails.
Reply with ONLY a JSON object, no extra text, in exactly this shape:
{
  "verdict": "Low" | "Medium" | "High",
  "summary": "one or two sentences in plain English",
  "tactics": ["short plain-English explanation of each social engineering tactic used"],
  "escalation_note": "a short Tier-1 SOC escalation note (3-5 lines) with: verdict, key indicators, recommended actions"
}
Use "Low" for normal, legitimate mail. Be concise. Do not invent indicators that are not in the email.`;

  const userPrompt = `EMAIL
From: ${email.sender || "(none)"}
Subject: ${email.subject || "(none)"}
Body:
${email.body || "(none)"}
Extra links: ${email.links || "(none)"}

AUTOMATED RULE CHECKS (score ${rules.score}, rule verdict ${rules.verdict}):
${rules.findings.map((f) => `- ${f.rule}: ${f.detail}`).join("\n") || "- No rules triggered"}`;

  const result = await env.AI.run(MODEL, {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    max_tokens: 700,
    temperature: 0.2, // low = more consistent answers
  });

  // The model usually returns { response: "<text>" }, but can return an object.
  const raw = result?.response;
  const parsed = typeof raw === "object" && raw !== null ? raw : parseJsonFromText(String(raw ?? ""));

  // Only accept the three allowed verdicts; otherwise fall back to the rules.
  const verdict = ["Low", "Medium", "High"].includes(parsed.verdict) ? parsed.verdict : rules.verdict;

  return {
    verdict,
    summary: String(parsed.summary || ""),
    tactics: Array.isArray(parsed.tactics) ? parsed.tactics.map(String) : [],
    // Defang URLs/domains/IPs so the note is safe to paste into a ticket.
    escalation_note: defang(parsed.escalation_note),
  };
}

// Models sometimes wrap JSON in ```code fences``` or extra words.
// Grab the first {...} block and parse it.
function parseJsonFromText(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON in AI response");
  return JSON.parse(text.slice(start, end + 1));
}

// Make sure a field is a string and not too long.
function clip(value) {
  return String(value ?? "").trim().slice(0, MAX_FIELD_LENGTH);
}

// Small helper to send JSON responses.
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
