// Read-only Gmail connector: IMAP with a Google "app password", or the Gmail
// API after "Sign in with Google" (optional, see googleConfigured()).
// The mailbox is opened read-only (EXAMINE), so nothing is marked as read,
// moved or deleted. Credentials come from env vars or the in-app form and are
// kept in memory only: never written to disk, logged or sent to the browser.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import crypto from "node:crypto";

const HOST = process.env.GMAIL_IMAP_HOST || "imap.gmail.com";
const PORT = Number(process.env.GMAIL_IMAP_PORT || 993);
const SECURE = process.env.GMAIL_IMAP_SECURE !== "false"; // tests only

// Credentials are kept per browser session (cookie id), so on a shared
// deployment one visitor can never read another visitor's mailbox.
// GMAIL_USER / GMAIL_APP_PASSWORD env vars are a local-only convenience and
// are ignored when the app is public (APP_PASSWORD set).
// With student accounts, only use them on your own computer (never on Render).
const PUBLIC = Boolean(process.env.APP_PASSWORD || process.env.RENDER || process.env.DATABASE_URL);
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
    configured: Boolean(s.user && (s.pass || s.token)),
    via: s.token ? "google" : s.pass ? "app-password" : null,
    sendMode: s.token ? "send" : SMTP_BLOCKED ? "drafts" : "send",
    state: s.connected ? "connected" : s.lastError ? "error" : "disconnected",
    account: s.user ? { email: s.user } : null,
    error: s.lastError,
  };
}

export function setGmailCredentials(sid, user, pass) {
  const s = get(sid);
  s.user = String(user || "").trim();
  s.pass = String(pass || "").replace(/\s+/g, "");
  s.token = null;
  s.connected = false;
  s.lastError = null;
}

export function disconnectGmail(sid) {
  const s = sessions.get(sid);
  // Best effort: tell Google to revoke a "Sign in with Google" token.
  if (s?.token) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(s.token)}`, { method: "POST" }).catch(() => {});
  sessions.delete(sid);
}

// ---------------------------------------------------------------- Sign in with Google
// Optional. When GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set, visitors
// can connect Gmail with Google OAuth instead of an app password. Scopes are
// gmail.readonly (read the inbox) and gmail.compose (send a reply only after
// the user confirms it). The access token lives in memory for about an hour
// and is never stored on disk or sent to the browser.
const G_API = process.env.GOOGLE_API_BASE || "https://gmail.googleapis.com";
const G_TOKEN = process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const G_AUTH = process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"];
export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export function googleAuthUrl(sid, redirectUri) {
  const s = get(sid);
  s.oauthState = crypto.randomBytes(16).toString("hex");
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "online",
    include_granted_scopes: "true",
    prompt: "select_account",
    state: s.oauthState,
  });
  return `${G_AUTH}?${q}`;
}

export async function finishGoogleSignIn(sid, { code, state, redirectUri }) {
  const s = get(sid);
  const expected = s.oauthState;
  s.oauthState = null;
  if (!expected || !state || state !== expected) throw new Error("The sign-in link expired. Please try Sign in with Google again.");
  const r = await fetch(G_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok || !tok.access_token) throw new Error("Google didn't accept the sign-in. Please try again.");
  const granted = String(tok.scope || "");
  if (!granted.includes("gmail.readonly")) throw new Error("Please tick the box that lets the app read your Gmail, then try again.");
  const prof = await gapi(tok.access_token, "/gmail/v1/users/me/profile");
  s.user = prof.emailAddress;
  s.pass = "";
  s.token = tok.access_token;
  s.canSend = granted.includes("gmail.compose");
  s.expires = Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60_000;
  s.connected = false;
  s.lastError = null;
  return s.user;
}

async function gapi(token, path, init = {}) {
  const r = await fetch(G_API + path, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers || {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(r.status === 401 ? "Your Google sign-in has expired. Click Connect Gmail and sign in again." : data?.error?.message || `Gmail API error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}

function checkToken(s) {
  if (s.token && Date.now() > s.expires) {
    s.token = null;
    s.user = "";
    s.connected = false;
    throw new Error("Your Google sign-in has expired. Click Connect Gmail and sign in again.");
  }
}

async function fetchGmailApi(s, n) {
  checkToken(s);
  const list = await gapi(s.token, `/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=${n}`);
  const ids = list.messages || [];
  const msgs = [];
  for (let i = 0; i < ids.length; i += 10) {
    msgs.push(...(await Promise.all(ids.slice(i, i + 10).map((m) => gapi(s.token, `/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=raw`).catch(() => null)))));
  }
  const out = [];
  for (const m of msgs) {
    if (!m?.raw) continue;
    const parsed = await simpleParser(Buffer.from(m.raw, "base64url").subarray(0, 300_000)).catch(() => null);
    if (parsed) out.push(toEmail(parsed, new Date(Number(m.internalDate) || Date.now())));
  }
  return out;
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
function toEmail(parsed, fallbackDate) {
  const fromObj = parsed.from?.value?.[0];
  const text = parsed.text || (parsed.html ? htmlToText(parsed.html) : "");
  const when = parsed.date || fallbackDate || new Date();
  return {
    from: fromObj ? (fromObj.name ? `${fromObj.name} <${fromObj.address}>` : fromObj.address) : "Unknown sender",
    subject: parsed.subject || "(no subject)",
    date: localIso(new Date(when)),
    body: text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000),
    source: "gmail",
  };
}

const finish = (emails) => {
  emails.sort((a, b) => b.date.localeCompare(a.date));
  return emails.map((e, i) => ({ id: `g${String(i + 1).padStart(2, "0")}`, ...e }));
};

export const MAX_EMAILS = Math.max(10, Number(process.env.MAX_EMAILS) || 200);

export async function fetchGmail(sid, top = 20) {
  const creds = get(sid);
  const n = Math.min(Math.max(Number(top) || 20, 1), MAX_EMAILS);
  if (creds.token) {
    try {
      const emails = await fetchGmailApi(creds, n);
      creds.connected = true;
      creds.lastError = null;
      return finish(emails);
    } catch (err) {
      creds.connected = false;
      creds.lastError = (err?.message || "Gmail error").slice(0, 200);
      throw new Error(creds.lastError);
    }
  }
  if (!creds.user || !creds.pass) throw new Error("Gmail isn't set up. Enter your Gmail address and app password.");
  try {
    const emails = await imapFetch(creds, n);
    creds.connected = true;
    creds.lastError = null;
    return finish(emails);
  } catch (err) {
    creds.connected = false;
    creds.lastError = friendly(err);
    throw new Error(creds.lastError);
  }
}

async function imapFetch({ user, pass }, n) {
  const client = new ImapFlow({
    host: HOST,
    port: PORT,
    secure: SECURE,
    auth: { user, pass },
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
          if (parsed) emails.push(toEmail(parsed, msg.internalDate));
        }
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (err) {
    try { client.close(); } catch {}
    throw err;
  }
  return emails;
}

// ---------------------------------------------------------------- morning summary helpers
// The app-password login of a connected session, so a student can choose to
// save it (encrypted) for the morning summary. Google sign-in tokens last only
// an hour, so they can't be used for that.
export function gmailSavedCreds(sid) {
  const s = sessions.get(sid);
  return s && s.connected && s.pass && !s.token ? { user: s.user, pass: s.pass } : null;
}

export async function fetchGmailWith(creds, top = 30) {
  try {
    return finish(await imapFetch(creds, Math.min(Math.max(Number(top) || 30, 1), 50)));
  } catch (err) {
    throw new Error(friendly(err));
  }
}

// Put a message straight into the student's own Gmail inbox (IMAP, port 993,
// which works on Render's free plan). Used to deliver the morning summary
// without any email-sending service.
export async function deliverToOwnInbox(creds, { subject, text, html }) {
  const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from: `Inbox Zero Agent <${creds.user}>`, to: creds.user, subject, text, html });
  const client = new ImapFlow({ host: HOST, port: PORT, secure: SECURE, auth: { user: creds.user, pass: creds.pass }, logger: false });
  try {
    await client.connect();
    await client.append("INBOX", built.message, [], new Date());
    await client.logout();
  } catch (err) {
    try { client.close(); } catch {}
    throw new Error(friendly(err));
  }
}

// ---------------------------------------------------------------- sending
// Only ever called after the user confirms a specific draft in the UI.
// Locally this sends through Gmail SMTP (port 465). Render's free plan blocks
// SMTP ports, so there it saves the reply to Gmail Drafts over IMAP (993)
// instead, and the user clicks Send in Gmail.

const SMTP_HOST = process.env.GMAIL_SMTP_HOST || "smtp.gmail.com";
const SMTP_PORT = Number(process.env.GMAIL_SMTP_PORT || 465);
export const SMTP_BLOCKED = Boolean(process.env.RENDER) || process.env.GMAIL_SEND_MODE === "drafts";
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const sentCount = new Map(); // sid -> number of sends (simple abuse cap)

function checkMessage(creds, { to, subject, body }) {
  if (!creds.user || !(creds.pass || creds.token) || !creds.connected) throw new Error("Connect Gmail first.");
  if (!EMAIL_RE.test(String(to || "").trim())) throw new Error("The recipient address doesn't look valid.");
  if (!String(body || "").trim()) throw new Error("The reply is empty.");
}

export async function sendViaGmail(sid, msg) {
  const creds = get(sid);
  checkMessage(creds, msg);
  const n = sentCount.get(sid) || 0;
  if (n >= 20) throw new Error("Send limit reached for this session (20).");
  const mail = { from: creds.user, to: msg.to.trim(), subject: String(msg.subject || "").slice(0, 300), text: String(msg.body).slice(0, 20000) };

  if (creds.token) {
    // Signed in with Google: send over the Gmail API (HTTPS works everywhere).
    checkToken(creds);
    if (!creds.canSend) throw new Error("You didn't allow sending when you signed in. Disconnect Gmail and sign in again, or use 'Open in email app'.");
    const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(mail);
    await gapi(creds.token, "/gmail/v1/users/me/messages/send", { method: "POST", body: JSON.stringify({ raw: built.message.toString("base64url") }) });
    sentCount.set(sid, n + 1);
    return { mode: "sent" };
  }

  if (SMTP_BLOCKED) {
    // Build the message and drop it into the Gmail Drafts folder.
    const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(mail);
    const client = new ImapFlow({ host: HOST, port: PORT, secure: SECURE, auth: { user: creds.user, pass: creds.pass }, logger: false });
    try {
      await client.connect();
      const boxes = await client.list();
      const drafts = boxes.find((b) => b.specialUse === "\\Drafts")?.path || "[Gmail]/Drafts";
      await client.append(drafts, built.message, ["\\Draft"]);
      await client.logout();
    } catch (err) {
      try { client.close(); } catch {}
      throw new Error(friendly(err));
    }
    sentCount.set(sid, n + 1);
    return { mode: "draft" };
  }

  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port: SMTP_PORT, secure: SMTP_PORT === 465,
    auth: { user: creds.user, pass: creds.pass },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    logger: false,
  });
  try {
    await transport.sendMail(mail);
  } catch (err) {
    if (/ETIMEDOUT|ECONNREFUSED|ENETUNREACH|Greeting never received|Connection timeout/i.test(String(err?.message) + String(err?.code))) {
      throw new Error("Couldn't reach Gmail's sending server from here (the network may block it). Use 'Open in email app' instead.");
    }
    throw new Error(friendly(err));
  }
  sentCount.set(sid, n + 1);
  return { mode: "sent" };
}
