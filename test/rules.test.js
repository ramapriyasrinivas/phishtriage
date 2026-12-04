// Quick sanity check for the rule engine: node test/rules.test.js
import { runRules } from "../src/rules.js";

const cases = [
  ["safe", "Low", { sender: "GitHub <noreply@github.com>", subject: "[my-hackathon-project] New star on your repository",
    body: "Hi there,\n\nalex-dev starred your repository.\n\nView it on GitHub: https://github.com/example/my-hackathon-project" }],
  ["suspicious", "Medium", { sender: "IT Helpdesk <helpdesk@company-support.net>", subject: "Action required: shared document waiting for review",
    body: "A document has been shared with you by HR. Please review it today.\n\nOpen document: https://bit.ly/3xHrDoc" }],
  ["phish", "High", { sender: "PayPal Security <service@paypa1-secure.com>", subject: "URGENT: Your account has been suspended",
    body: "Unusual activity. Verify your account immediately. Sign in to confirm your password and credit card details:\n\n[Verify Account Button]",
    links: "http://192.168.45.10/paypal/verify" }],
];

let failed = 0;
for (const [name, expected, email] of cases) {
  const r = runRules(email);
  const ok = r.verdict === expected;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: verdict=${r.verdict} score=${r.score} (expected ${expected})`);
}
process.exit(failed ? 1 : 0);
