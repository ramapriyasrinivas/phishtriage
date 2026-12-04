// =============================================================
// followup.js — builds the prompt for "Ask a Follow-Up".
//
// The backend is STATELESS: nothing is saved on the server.
// The browser keeps the short chat history and sends it with
// every question. This file just turns that input into the
// list of chat messages we hand to Workers AI.
// =============================================================

const MAX_QUESTION = 500;   // longest follow-up question we accept
const MAX_TEXT = 4000;      // longest email field / past message we accept
const MAX_HISTORY = 6;      // only the last 6 chat messages (3 Q&A pairs)
const MAX_FINDINGS = 20;

const SYSTEM_PROMPT = `You are a friendly Tier-1 SOC mentor helping a junior analyst with an email they just triaged.
Answer the analyst's follow-up question concisely: short paragraphs or bullet points, under 180 words.
Base your answer only on the email, the rule findings, and the verdict provided. Do not invent indicators.
If asked to draft a message to an employee, write it ready to send, in plain non-technical language.
Never tell anyone to click, open, or visit a link from the email.`;

// Make sure something is a string and not too long.
const clip = (value, max) => String(value ?? "").trim().slice(0, max);

// input = { email, findings, verdict, question, history }
// Returns the messages array for env.AI.run, or throws an Error
// with a friendly message if the input is bad.
export function buildFollowupMessages(input) {
  const question = clip(input?.question, MAX_QUESTION);
  if (!question) throw new Error("Please type a follow-up question.");

  const email = input?.email || {};
  const verdict = ["Low", "Medium", "High"].includes(input?.verdict) ? input.verdict : "Unknown";

  // Rule findings come from the earlier /api/analyze result.
  const findings = (Array.isArray(input?.findings) ? input.findings : [])
    .slice(0, MAX_FINDINGS)
    .map((f) => `- ${clip(f?.rule, 100)}: ${clip(f?.detail, 300)}`);

  // Only keep valid chat turns (user/assistant) and only the most recent few.
  const history = (Array.isArray(input?.history) ? input.history : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: clip(m.content, MAX_TEXT) }));

  // The email and findings go first, so the model knows what we're talking about.
  const context = `THE EMAIL BEING DISCUSSED
From: ${clip(email.sender, 300) || "(none)"}
Subject: ${clip(email.subject, 300) || "(none)"}
Body:
${clip(email.body, MAX_TEXT) || "(none)"}
Hidden links: ${clip(email.links, 1000) || "(none)"}

RULE FINDINGS:
${findings.join("\n") || "- No rules triggered"}

PRIOR VERDICT: ${verdict}`;

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: context },
    { role: "assistant", content: "Got it. I've reviewed the email, findings and verdict. What's your question?" },
    ...history,
    { role: "user", content: question },
  ];
}
