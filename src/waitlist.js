// Waitlist sign-ups. Two free ways to keep them, both optional:
//  1. WAITLIST_WEBHOOK_URL: each sign-up is POSTed as JSON to this URL, for
//     example a Google Apps Script web app that appends a row to your own
//     Google Sheet (see README). This survives restarts and costs nothing.
//  2. A local CSV file (WAITLIST_FILE, default data/waitlist.csv). Fine on your
//     own computer, but on Render's free plan the disk is wiped on every
//     deploy or restart, so use the webhook there.
import fs from "node:fs/promises";
import path from "node:path";

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const FILE = process.env.WAITLIST_FILE || path.join(process.cwd(), "data", "waitlist.csv");
const perSession = new Map(); // sid -> count (simple abuse cap)

export async function joinWaitlist(sid, { email, consent } = {}) {
  email = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) throw new Error("That email address doesn't look right.");
  if (consent !== true) throw new Error("Please tick the box to agree to be emailed about the launch.");
  const n = perSession.get(sid) || 0;
  if (n >= 5) throw new Error("You've already joined. Thanks!");
  perSession.set(sid, n + 1);

  const at = new Date().toISOString();
  let stored = null;
  const hook = process.env.WAITLIST_WEBHOOK_URL;
  if (hook) {
    try {
      const r = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, consent: true, at, source: "inbox-zero-agent" }), redirect: "follow", signal: AbortSignal.timeout(8000) });
      if (r.ok) stored = "sheet";
    } catch {}
  }
  try {
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.appendFile(FILE, `${at},${email}\n`);
    stored ||= "server";
  } catch {}
  if (!stored) throw new Error("Sorry, we couldn't save that right now. Please try again later.");
  return { ok: true, stored };
}
