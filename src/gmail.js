// Read-only Gmail connector over IMAP with a Google "app password".
// The mailbox is opened read-only (EXAMINE), so nothing is marked as read,
// moved or deleted. Credentials come from env vars or the in-app form and are
// kept in memory only: never written to disk, logged or sent to the browser.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

const HOST = process.env.GMAIL_IMAP_HOST || "imap.gmail.com";
const PORT = Number(process.env.GMAIL_IMAP_PORT || 993);
const SECURE = process.env.GMAIL_IMAP_SECURE !== "false"; // tests only

// Credentials are kept per browser session (cookie id), so on a shared
// deployment one visitor can never read another visitor's mailbox.
// GMAIL_USER / GMAIL_APP_PASSWORD env vars are a local-only convenience and
// are ignored when the app is public (APP_PASSWORD set).
const PUBLIC = Boolean(process.env.APP_PASSWORD);
const envCreds = () =>
  PUBLIC ? { user: "", pass: "" } : { user: process.env.GMAIL_USER || "", pass: (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "") };
const sessions = new Map(); // sid -> { user, pass, connected, lastError, touched }

function get(sid) {
  let s = sessions.get(sid);
  if (!s) {
    s = { ...envCreds(), connected: false, lastError: null };
    sessions.set(sid, s);
  }
  s.touched = Date.now();
  return s;
}

// Forget idle sessions after 2 hours.
setInterval(() => {
  for (const [k, v] of sessions) if (Date.now() - v.touched > 2 * 3600_000) sessions.delete(k);
}, 600_000).unref();

export function gmailStatus(sid) {
  const s = get(sid);
  return {
    configured: Boolean(s.user && s.pass),
    state: s.connected ? "connected" : s.lastError ? "error" : "disconnected",
    account: s.user ? { email: s.user } : null,
    error: s.lastError,
  };
}

export function setGmailCredentials(sid, user, pass) {
  const s = get(sid);
  s.user = String(user || "").trim();
  s.pass = String(pass || "").replace(/\s+/g, "");
  s.connected = false;
  s.lastError = null;
}

export function disconnectGmail(sid) {
  sessions.delete(sid);
}

function friendly(err) {
  const msg = `${err?.responseText || ""} ${err?.message || ""}`;
  if (err?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|Application-specific password required/i.test(msg)) {
    return "Gmail rejected the sign-in. Use your full Gmail address and a 16-letter app password (not your normal password). If you just made it, wait a minute and try again.";
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/.test(msg)) return "Couldn't reach imap.gmail.com. Check your internet connection.";
  return (err?.message || "Unknown Gmail error").slice(0, 200);
}

const pad = (n) => String(n).padStart(2, "0");
const localIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function htmlToText(html) {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
}

// Latest `top` messages from the Gmail inbox, newest first.
export async function fetchGmail(sid, top = 20) {
  const creds = get(sid);
  if (!creds.user || !creds.pass) throw new Error("Gmail isn't set up. Enter your Gmail address and app password.");
  const n = Math.min(Math.max(Number(top) || 20, 1), 50);
  const client = new ImapFlow({
    host: HOST,
    port: PORT,
    secure: SECURE,
    auth: { user: creds.user, pass: creds.pass },
    logger: false, // never log protocol traffic (it would include credentials)
  });
  const emails = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const exists = client.mailbox.exists;
      if (exists > 0) {
        const range = `${Math.max(1, exists - n + 1)}:*`;
        // Cap each message at 300 KB so big attachments don't slow things down.
        for await (const msg of client.fetch(range, { source: { maxLength: 300_000 }, internalDate: true })) {
          const parsed = await simpleParser(msg.source).catch(() => null);
          if (!parsed) continue;
          const fromObj = parsed.from?.value?.[0];
          const text = parsed.text || (parsed.html ? htmlToText(parsed.html) : "");
          const when = parsed.date || msg.internalDate || new Date();
          emails.push({
            from: fromObj ? (fromObj.name ? `${fromObj.name} <${fromObj.address}>` : fromObj.address) : "Unknown sender",
            subject: parsed.subject || "(no subject)",
            date: localIso(new Date(when)),
            body: text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000),
            source: "gmail",
          });
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
    creds.connected = true;
    creds.lastError = null;
  } catch (err) {
    creds.connected = false;
    creds.lastError = friendly(err);
    try { client.close(); } catch {}
    throw new Error(creds.lastError);
  }
  emails.sort((a, b) => b.date.localeCompare(a.date));
  return emails.map((e, i) => ({ id: `g${String(i + 1).padStart(2, "0")}`, ...e }));
}
