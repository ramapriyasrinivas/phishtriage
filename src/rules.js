// =============================================================
// rules.js — simple, readable rule-based phishing checks.
//
// No AI here. These are plain "if this, then flag it" rules that
// a Tier-1 SOC analyst would run by eye. Each finding adds points
// to a score, and the score becomes a Low / Medium / High verdict.
// =============================================================

// Brands that phishers love to impersonate, mapped to their REAL domains.
const BRANDS = {
  paypal: ["paypal.com"],
  microsoft: ["microsoft.com", "office.com", "live.com", "outlook.com"],
  apple: ["apple.com", "icloud.com"],
  amazon: ["amazon.com"],
  google: ["google.com", "gmail.com"],
  netflix: ["netflix.com"],
  docusign: ["docusign.com", "docusign.net"],
  chase: ["chase.com"],
  wellsfargo: ["wellsfargo.com"],
};

// Words that pressure the reader to act fast without thinking.
const URGENCY_WORDS = [
  "urgent", "immediately", "within 24 hours", "act now", "final notice",
  "suspended", "locked", "unusual activity", "verify your account",
  "expire", "last chance", "action required", "asap",
];

// Words that ask for secrets or money: the actual "payload" of most phish.
const SENSITIVE_WORDS = [
  "password", "login", "sign in", "credentials", "ssn",
  "social security", "gift card", "wire transfer", "bank details",
  "credit card", "payment information",
];

// Link shorteners hide where a link really goes.
const SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "ow.ly"];

// ---------- small helpers ----------

// Find every http(s) URL in a block of text.
export function extractUrls(text) {
  const matches = (text || "").match(/https?:\/\/[^\s"'<>)]+/gi) || [];
  return [...new Set(matches)]; // remove duplicates
}

// Get the hostname from a URL ("https://a.b.com/x" -> "a.b.com").
function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// Get the domain from an email address ("Bob <bob@x.com>" -> "x.com").
function senderDomain(sender) {
  const m = (sender || "").match(/@([a-z0-9.-]+)/i);
  return m ? m[1].toLowerCase() : null;
}

// Keep only the last two labels: "login.paypal.com" -> "paypal.com".
// (Simple on purpose; good enough for a demo.)
function baseDomain(host) {
  return host.split(".").slice(-2).join(".");
}

// Undo common character swaps: "paypa1" -> "paypal", "micr0soft" -> "microsoft".
function normalizeLookalikes(s) {
  return s
    .replace(/0/g, "o")
    .replace(/1/g, "l")
    .replace(/3/g, "e")
    .replace(/5/g, "s")
    .replace(/rn/g, "m")
    .replace(/-/g, "");
}

// Does this host pretend to be a brand without actually being that brand?
function lookalikeBrand(host) {
  const cleaned = normalizeLookalikes(host);
  for (const [brand, realDomains] of Object.entries(BRANDS)) {
    const isReal = realDomains.some((d) => host === d || host.endsWith("." + d));
    if (!isReal && cleaned.includes(brand)) return brand;
  }
  return null;
}

// ---------- defanging ----------

// "Defang" URLs, domains and IPs so they can't be clicked by accident
// when an analyst pastes the note into a ticket or chat:
//   http://paypa1-secure.com/login  ->  hxxp://paypa1-secure[.]com/login
//   192.168.45.10                   ->  192[.]168[.]45[.]10
export function defang(text) {
  return (
    String(text || "")
      // 1) Full URLs: http -> hxxp, and every dot -> [.]
      .replace(/https?:\/\/[^\s"'<>)]+/gi, (url) =>
        url.replace(/^http/i, "hxxp").replace(/\./g, "[.]")
      )
      // 2) Bare IP addresses (no http:// in front)
      .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, (ip) => ip.replace(/\./g, "[.]"))
      // 3) Bare domains like "paypa1-secure.com" or "bit.ly".
      //    The lookbehind skips email addresses ("bob@x.com" stays readable).
      .replace(/(?<![@\w.[\]-])(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, (d) => d.replace(/\./g, "[.]"))
  );
}

// ---------- the main rule engine ----------

// email = { sender, subject, body, links }
// Returns { score, verdict, findings: [...], urls: [...] }
export function runRules(email) {
  const findings = [];
  // Each finding: what we saw, why it matters, and how many points it adds.
  const add = (rule, detail, points) => findings.push({ rule, detail, points });

  const fullText = `${email.subject || ""}\n${email.body || ""}`.toLowerCase();
  const fromDomain = senderDomain(email.sender);

  // 1) Collect URLs from the body AND the separate "links" box.
  const urls = extractUrls(`${email.body || ""}\n${email.links || ""}`);

  // 2) Check each link.
  for (const url of urls) {
    const host = hostOf(url);
    if (!host) continue;

    const brand = lookalikeBrand(host);
    if (brand) add("Lookalike domain", `${host} imitates "${brand}" but is not its real domain`, 3);

    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) add("Raw IP link", `${url} points at a bare IP address`, 3);

    if (host.startsWith("xn--") || host.includes(".xn--"))
      add("Punycode domain", `${host} may use look-alike Unicode characters`, 3);

    if (SHORTENERS.includes(host)) add("Link shortener", `${host} hides the real destination`, 1);

    if (url.toLowerCase().startsWith("http://")) add("No HTTPS", `${url} is not encrypted`, 1);

    if (fromDomain && baseDomain(host) !== baseDomain(fromDomain))
      add("Sender/link mismatch", `Email is from ${fromDomain} but links to ${host}`, 1);
  }

  // 3) Check the sender itself.
  if (fromDomain) {
    const brand = lookalikeBrand(fromDomain);
    if (brand) add("Lookalike sender", `${fromDomain} imitates "${brand}"`, 3);
  }

  // 4) Look for pressure and secret-stealing language.
  const urgencyHits = URGENCY_WORDS.filter((w) => fullText.includes(w));
  if (urgencyHits.length) add("Urgency language", `Found: ${urgencyHits.join(", ")}`, Math.min(urgencyHits.length, 3));

  const sensitiveHits = SENSITIVE_WORDS.filter((w) => fullText.includes(w));
  if (sensitiveHits.length) add("Asks for sensitive info", `Found: ${sensitiveHits.join(", ")}`, 2);

  // 5) Add it all up and turn the score into a verdict.
  const score = findings.reduce((sum, f) => sum + f.points, 0);
  const verdict = score >= 6 ? "High" : score >= 3 ? "Medium" : "Low";

  return { score, verdict, findings, urls };
}
