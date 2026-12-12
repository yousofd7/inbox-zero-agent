// Inbox-to-tasks agent: tiny HTTP server (no framework) that serves the UI
// and streams the agent's work to the browser as Server-Sent Events.
process.env.TZ ||= "Europe/London";

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSampleInbox } from "./src/sample-emails.js";
import { runLive, runMock, polishEmail } from "./src/agent.js";
import { gmailStatus, setGmailCredentials, fetchGmail, MAX_EMAILS, disconnectGmail, sendViaGmail, gmailSavedCreds, SMTP_BLOCKED, googleConfigured, googleAuthUrl, finishGoogleSignIn } from "./src/gmail.js";
import { joinWaitlist } from "./src/waitlist.js";
import { outlookConfigured, outlookStatus, startDeviceLogin, fetchInbox, disconnectOutlook, outlookCalendarEnabled, addToOutlook, outlookRefreshToken } from "./src/outlook.js";
import { initStore, storeKind } from "./src/store.js";
import { initSecrets, signUp, signIn, createSession, userFromSession, endSession, publicUser, saveUser, getBoard, saveBoard, changePassword, deleteUser, seal, sweepSessions, getUser } from "./src/accounts.js";
import { parseICS, fetchICS } from "./src/timetable.js";
import { googleCalendarConfigured, googleCalendarAuthUrl, isCalendarState, finishGoogleCalendar, disconnectGoogleCalendar, addToGoogle, toEntry, outlookEventBody } from "./src/calsync.js";
import { runMorningFor, runDueMornings, startMorningTimer } from "./src/morning.js";
import { emailProvider } from "./src/notify.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];
const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// ---- Student accounts. APP_PASSWORD, if set, is the "class code" a student
// needs to create an account, so strangers can't sign up.
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const CRON_SECRET = process.env.CRON_SECRET || "";

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) {
      try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
    }
  }
  return out;
}

function cookie(req, name, value, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const LOGIN_PAGE = ({ mode = "signin", error = "", email = "" } = {}) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#6366f1"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/icon-192.png"><title>Inbox Zero Agent</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:#eef2ff;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1e1b4b;padding:16px}
.card{background:#fff;padding:28px;border-radius:20px;box-shadow:0 10px 40px rgba(30,27,75,.12);width:min(400px,100%);display:flex;flex-direction:column;gap:14px}
h1{margin:0;font-size:24px}p{margin:0;color:#64748b;font-size:15px;line-height:1.45}.tabs{display:flex;background:#eef2ff;border-radius:12px;padding:4px}.tabs a{flex:1;text-align:center;padding:10px;border-radius:9px;font-weight:700;color:#4338ca;text-decoration:none}.tabs a.on{background:#fff;box-shadow:0 1px 4px rgba(30,27,75,.12)}
form{display:flex;flex-direction:column;gap:12px}label{display:flex;flex-direction:column;gap:5px;font-size:14px;font-weight:600}input{font:inherit;font-size:16px;padding:12px;border:1.5px solid #e2e8f0;border-radius:12px;width:100%}
button{font:inherit;font-size:16px;font-weight:700;padding:13px;border:0;border-radius:12px;color:#fff;background:linear-gradient(135deg,#6366f1,#7c3aed);cursor:pointer;min-height:48px}.err{color:#e11d48;font-weight:600}.small{font-size:13px}a{color:#4f46e5}</style></head>
<body><main class="card"><h1>Inbox Zero Agent</h1><p>Your inbox, timetable and deadlines in one to-do list. Each student has their own private account. <a href="/welcome">What does it do?</a></p>
<nav class="tabs"><a href="/login" class="${mode === "signin" ? "on" : ""}">Sign in</a><a href="/signup" class="${mode === "signup" ? "on" : ""}">Create account</a></nav>
${error ? `<p class="err" role="alert">${escHtml(error)}</p>` : ""}
${mode === "signin" ? `<form method="post" action="/auth/login">
<label>Email<input type="email" name="email" value="${escHtml(email)}" required autocomplete="email" autofocus></label>
<label>Password<input type="password" name="password" required autocomplete="current-password"></label>
<button>Sign in</button></form>
<p class="small">Forgot your password? Ask the person who runs this app to reset it.</p>` : `<form method="post" action="/auth/signup">
<label>Your first name<input name="name" autocomplete="given-name" maxlength="80"></label>
<label>Email<input type="email" name="email" value="${escHtml(email)}" required autocomplete="email"></label>
<label>Password (8+ characters)<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
${APP_PASSWORD ? `<label>Class code<input name="code" required autocomplete="off" placeholder="Ask whoever shared this app"></label>` : ""}
<button>Create my account</button></form>
<p class="small">By creating an account you agree to the <a href="/terms.html">Terms</a> and <a href="/privacy.html">Privacy Policy</a>.</p>`}
<p class="small"><a href="/privacy.html">Privacy</a> &middot; <a href="/terms.html">Terms</a></p></main></body></html>`;

const OPEN_PAGES = new Set(["/welcome", "/welcome.html", "/api/waitlist", "/privacy.html", "/terms.html", "/legal.css", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png"]);
const loginAttempts = new Map(); // ip -> { n, until }
const runningSessions = new Set(); // one agent run at a time per visitor

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",")[0].trim();
}

function tooManyTries(req) {
  const a = loginAttempts.get(clientIp(req));
  return a && Date.now() < a.until;
}
function countTry(req, ok) {
  const ip = clientIp(req);
  if (ok) return loginAttempts.delete(ip);
  const a = loginAttempts.get(ip) || { n: 0, until: 0 };
  a.n++;
  if (a.n >= 6) { a.until = Date.now() + 5 * 60_000; a.n = 0; }
  loginAttempts.set(ip, a);
}

async function readForm(req) {
  let body = "";
  for await (const chunk of req) { body += chunk; if (body.length > 10_000) break; }
  return Object.fromEntries(new URLSearchParams(body));
}

function html(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
}

const sampleIds = new Set(buildSampleInbox().emails.map((e) => e.id));

// Where Google sends the user back after sign-in. Must match the redirect URI
// registered in Google Cloud exactly.
function redirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  if (process.env.RENDER_EXTERNAL_URL) return `${process.env.RENDER_EXTERNAL_URL.replace(/\/$/, "")}/api/google/callback`;
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0];
  return `${proto}://${req.headers.host}/api/google/callback`;
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 6_000_000) throw new Error("Body too large");
  }
  return data ? JSON.parse(data) : {};
}

// Strip the mock scripts before sending emails to the browser.
const publicEmail = ({ mock, ...rest }) => rest;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const cookies = parseCookies(req);
  const setCookies = [];
  let sid = cookies.sid;
  if (!sid || !/^[a-f0-9]{32}$/.test(sid)) {
    sid = crypto.randomBytes(16).toString("hex");
    setCookies.push(cookie(req, "sid", sid, 86400));
  }
  if (setCookies.length) res.setHeader("set-cookie", setCookies);
  try {
    if (url.pathname === "/api/health") return json(res, 200, { ok: true });

    // ---- Morning summaries: called every 15 min by a free outside pinger.
    if (url.pathname === "/api/cron/morning") {
      if (!CRON_SECRET || !safeEqual(url.searchParams.get("key") || req.headers["x-cron-key"] || "", CRON_SECRET)) return json(res, 403, { error: "Wrong or missing key. Set CRON_SECRET and use ?key=..." });
      runDueMornings().catch((err) => console.error(err));
      return json(res, 200, { ok: true, started: new Date().toISOString() });
    }

    // ---- Sign in / sign up / sign out
    if (url.pathname === "/login" && req.method === "GET") return html(res, 200, LOGIN_PAGE({ mode: "signin" }));
    if (url.pathname === "/signup" && req.method === "GET") return html(res, 200, LOGIN_PAGE({ mode: "signup" }));
    if ((url.pathname === "/auth/login" || url.pathname === "/auth/signup") && req.method === "POST") {
      const signup = url.pathname === "/auth/signup";
      const mode = signup ? "signup" : "signin";
      const f = await readForm(req);
      if (tooManyTries(req)) return html(res, 429, LOGIN_PAGE({ mode, error: "Too many tries. Wait 5 minutes and try again.", email: f.email }));
      try {
        if (signup && APP_PASSWORD && !safeEqual(String(f.code || "").trim(), APP_PASSWORD)) throw new Error("That class code isn't right.");
        const user = signup ? await signUp(f) : await signIn(f);
        countTry(req, true);
        const { token, maxAge } = await createSession(user.id);
        // Fresh browser session id, so nothing from a previous visitor carries over.
        const newSid = crypto.randomBytes(16).toString("hex");
        disconnectGmail(sid);
        disconnectOutlook(sid);
        res.writeHead(303, { location: signup ? "/?welcome=1" : "/", "set-cookie": [cookie(req, "session", token, maxAge), cookie(req, "sid", newSid, 30 * 86400)] });
        return res.end();
      } catch (err) {
        countTry(req, false);
        return html(res, signup ? 400 : 401, LOGIN_PAGE({ mode, error: err.message, email: f.email }));
      }
    }
    if (url.pathname === "/auth/logout" && req.method === "POST") {
      await endSession(cookies.session);
      disconnectGmail(sid);
      disconnectOutlook(sid);
      res.writeHead(303, { location: "/login", "set-cookie": [cookie(req, "session", "", 0), cookie(req, "sid", crypto.randomBytes(16).toString("hex"), 30 * 86400)] });
      return res.end();
    }

    // Welcome page for new visitors (also open to signed-in students).
    if ((url.pathname === "/welcome" || url.pathname === "/welcome.html") && req.method === "GET") {
      const page = await fs.readFile(path.join(PUBLIC, "welcome.html"), "utf8");
      return html(res, 200, page);
    }

    const user = await userFromSession(cookies.session);
    if (!user && url.pathname === "/") { res.writeHead(303, { location: "/welcome" }); return res.end(); }
    if (!user && !OPEN_PAGES.has(url.pathname)) {
      if (url.pathname.startsWith("/api/")) return json(res, 401, { error: "Please sign in again (refresh the page)." });
      res.writeHead(303, { location: "/login" });
      return res.end();
    }

    if (req.method === "GET" && url.pathname === "/api/config") {
      return json(res, 200, {
        maxEmails: MAX_EMAILS, live: hasKey, defaultModel: DEFAULT_MODEL, models: MODELS, outlook: outlookConfigured(), public: Boolean(APP_PASSWORD),
        gmailSendMode: SMTP_BLOCKED ? "drafts" : "send", googleSignIn: googleConfigured(),
        googleCalendar: googleCalendarConfigured(), outlookCalendar: outlookCalendarEnabled(),
        emailProvider: emailProvider(), storage: storeKind(), storageTemporary: storeKind() === "file" && Boolean(process.env.RENDER),
        morningPinger: Boolean(CRON_SECRET), user: publicUser(user),
      });
    }

    // ---- The student's own account and data
    if (url.pathname === "/api/me" && req.method === "GET") return json(res, 200, publicUser(user));
    if (url.pathname === "/api/me/board" && req.method === "GET") return json(res, 200, (await getBoard(user.id)) || {});
    if ((url.pathname === "/api/me/board" && req.method === "PUT") || (url.pathname === "/api/me/board-beacon" && req.method === "POST")) {
      const body = await readBody(req).catch(() => null);
      if (!body) return json(res, 400, { error: "Bad data" });
      try { const b = await saveBoard(user.id, body); return json(res, 200, { ok: true, saved: b.saved }); }
      catch (err) { return json(res, 400, { error: err.message }); }
    }
    if (url.pathname === "/api/me/settings" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      const s = user.settings || {};
      if (body.name !== undefined) user.name = String(body.name || "").trim().slice(0, 80);
      if (body.morning) {
        const m = body.morning;
        s.morning = { enabled: Boolean(m.enabled), hour: Math.min(Math.max(Number(m.hour) || 7, 4), 12), email: m.email !== false, whatsapp: Boolean(m.whatsapp) };
      }
      if (body.whatsapp) {
        s.whatsapp = { phone: String(body.whatsapp.phone || "").replace(/[^\d+ ]/g, "").slice(0, 20), key: body.whatsapp.key === undefined ? s.whatsapp?.key || "" : String(body.whatsapp.key || "").trim().slice(0, 40) };
      }
      if (body.exam) {
        const until = String(body.exam.until || "");
        s.exam = { on: Boolean(body.exam.on), until: /^\d{4}-\d{2}-\d{2}$/.test(until) ? until : "" };
      }
      if (body.supportUrl !== undefined) {
        const u = String(body.supportUrl || "").trim().slice(0, 300);
        s.supportUrl = /^https:\/\/[^\s<>"']+$/i.test(u) ? u : "";
      }
      user.settings = s;
      await saveUser(user);
      return json(res, 200, publicUser(user));
    }
    if (url.pathname === "/api/me/password" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      try { await changePassword(user, body.current, body.next); return json(res, 200, { ok: true }); }
      catch (err) { return json(res, 400, { error: err.message }); }
    }
    if (url.pathname === "/api/me/delete" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      if (String(body.confirm || "").trim().toLowerCase() !== user.email) return json(res, 400, { error: "Type your email address to confirm." });
      await disconnectGoogleCalendar(user).catch(() => {});
      await deleteUser(user);
      disconnectGmail(sid);
      disconnectOutlook(sid);
      res.writeHead(200, { "content-type": "application/json", "set-cookie": [cookie(req, "session", "", 0)] });
      return res.end(JSON.stringify({ ok: true }));
    }
    // Save the connected inbox (encrypted) so the morning summary can read it.
    if (url.pathname === "/api/me/mailbox" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      const g = gmailSavedCreds(sid);
      const o = outlookRefreshToken(sid);
      const pick = body.kind === "outlook" ? (o && { kind: "outlook", refresh: o }) : body.kind === "gmail" ? (g && { kind: "gmail", ...g }) : (g && { kind: "gmail", ...g }) || (o && { kind: "outlook", refresh: o });
      if (!pick) return json(res, 400, { error: "Connect Gmail (with an app password) or Outlook first, then try again. Sign in with Google can't be used for the morning run." });
      user.mailbox = seal(pick);
      user.lastMailCheck = null;
      await saveUser(user);
      return json(res, 200, publicUser(user));
    }
    if (url.pathname === "/api/me/mailbox" && req.method === "DELETE") {
      user.mailbox = null;
      await saveUser(user);
      return json(res, 200, publicUser(user));
    }
    if (url.pathname === "/api/me/morning/test" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      try {
        const r = await runMorningFor(user.id, { deliver: body.deliver !== false });
        return json(res, 200, { text: r.summary.text, sent: r.sent, errors: r.errors, user: publicUser(await getUser(user.id)) });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    // Timetable: a calendar link (https/webcal) or an uploaded .ics file.
    if (url.pathname === "/api/me/timetable" && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      try {
        const text = body.url ? await fetchICS(body.url) : String(body.ics || "");
        if (!text.trim()) throw new Error("Paste a calendar link or choose an .ics file.");
        const parsed = parseICS(text);
        user.timetable = { url: body.url ? String(body.url).trim().slice(0, 2000) : "", name: parsed.name || (body.filename ? String(body.filename).slice(0, 80) : ""), events: parsed.events, updated: new Date().toISOString(), error: null };
        await saveUser(user);
        return json(res, 200, { ...publicUser(user), events: parsed.events });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (url.pathname === "/api/me/timetable" && req.method === "DELETE") {
      user.timetable = null;
      await saveUser(user);
      return json(res, 200, publicUser(user));
    }

    // ---- Add approved items straight to Google / Outlook Calendar
    if (url.pathname === "/api/calendar/google/start" && req.method === "GET") {
      if (!googleCalendarConfigured()) return json(res, 404, { error: "Google Calendar isn't set up on this server." });
      res.writeHead(302, { location: googleCalendarAuthUrl(user.id, redirectUri(req)) });
      return res.end();
    }
    if (url.pathname === "/api/calendar/google/disconnect" && req.method === "POST") {
      await disconnectGoogleCalendar(user);
      return json(res, 200, publicUser(user));
    }
    if ((url.pathname === "/api/calendar/google" || url.pathname === "/api/calendar/outlook") && req.method === "POST") {
      const body = await readBody(req).catch(() => ({}));
      const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
      if (!items.length) return json(res, 400, { error: "Nothing to add. Approve some items first." });
      try {
        if (url.pathname.endsWith("google")) return json(res, 200, { results: await addToGoogle(user, items) });
        const entries = items.map(toEntry).filter(Boolean);
        return json(res, 200, { results: await addToOutlook(sid, entries, outlookEventBody) });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }

    // ---- Gmail (read-only, IMAP + app password). Passwords never leave memory.
    if (req.method === "GET" && url.pathname === "/api/gmail/status") return json(res, 200, gmailStatus(sid));
    if (req.method === "POST" && url.pathname === "/api/gmail/connect") {
      const body = await readBody(req).catch(() => ({}));
      if (body.user || body.pass) setGmailCredentials(sid, body.user, body.pass);
      try {
        const emails = await fetchGmail(sid, body.top || 20);
        const st = gmailStatus(sid);
        return json(res, 200, { emails, account: st.account, via: st.via, sendMode: st.sendMode });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "POST" && url.pathname === "/api/gmail/send") {
      const body = await readBody(req).catch(() => ({}));
      try {
        return json(res, 200, await sendViaGmail(sid, body));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    // ---- Sign in with Google (optional; needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)
    if (req.method === "GET" && url.pathname === "/api/google/start") {
      if (!googleConfigured()) return json(res, 404, { error: "Sign in with Google isn't set up on this server." });
      res.writeHead(302, { location: googleAuthUrl(sid, redirectUri(req)) });
      return res.end();
    }
    if (req.method === "GET" && url.pathname === "/api/google/callback") {
      if (isCalendarState(url.searchParams.get("state"))) {
        let to = "/?calendar=google";
        try {
          if (url.searchParams.get("error")) throw new Error("Google Calendar connection was cancelled.");
          await finishGoogleCalendar(user, { code: url.searchParams.get("code") || "", state: url.searchParams.get("state") || "", redirectUri: redirectUri(req) });
        } catch (err) {
          to = `/?calendar=error&msg=${encodeURIComponent(err.message.slice(0, 160))}`;
        }
        res.writeHead(302, { location: to });
        return res.end();
      }
      let to = "/?gmail=google";
      try {
        if (url.searchParams.get("error")) throw new Error(url.searchParams.get("error") === "access_denied" ? "Google sign-in was cancelled." : "Google sign-in failed. Please try again.");
        await finishGoogleSignIn(sid, { code: url.searchParams.get("code") || "", state: url.searchParams.get("state") || "", redirectUri: redirectUri(req) });
      } catch (err) {
        to = `/?gmail=error&msg=${encodeURIComponent(err.message.slice(0, 160))}`;
      }
      res.writeHead(302, { location: to });
      return res.end();
    }

    // ---- Email writer: "Polish with Claude" (only when an API key is set)
    if (req.method === "POST" && url.pathname === "/api/polish") {
      if (!hasKey) return json(res, 400, { error: "Claude is off on this server, so the template is used as it is." });
      const body = await readBody(req).catch(() => ({}));
      try { return json(res, 200, await polishEmail({ ...body, model: DEFAULT_MODEL })); }
      catch (err) { console.error(err); return json(res, 502, { error: "Claude couldn't polish it just now. Try again in a minute." }); }
    }

    // ---- Waitlist
    if (req.method === "POST" && url.pathname === "/api/waitlist") {
      const body = await readBody(req).catch(() => ({}));
      try {
        return json(res, 200, await joinWaitlist(sid, body));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/gmail/disconnect") {
      disconnectGmail(sid);
      return json(res, 200, gmailStatus(sid));
    }

    // ---- Outlook (read-only, Microsoft Graph)
    if (req.method === "GET" && url.pathname === "/api/outlook/status") return json(res, 200, outlookStatus(sid));
    if (req.method === "POST" && url.pathname === "/api/outlook/connect") {
      try {
        return json(res, 200, await startDeviceLogin(sid));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "GET" && url.pathname === "/api/outlook/messages") {
      try {
        return json(res, 200, { emails: await fetchInbox(sid, url.searchParams.get("top") || 20) });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === "POST" && url.pathname === "/api/outlook/disconnect") {
      disconnectOutlook(sid);
      return json(res, 200, outlookStatus(sid));
    }

    if (req.method === "GET" && url.pathname === "/api/inbox") {
      const { emails, existingCalendar } = buildSampleInbox();
      return json(res, 200, { emails: emails.map(publicEmail), existingCalendar, timetable: user.timetable?.events || [] });
    }

    if (req.method === "POST" && url.pathname === "/api/process") {
      const body = await readBody(req);
      const sample = buildSampleInbox();
      const byId = new Map(sample.emails.map((e) => [e.id, e]));
      // Re-attach mock scripts to sample emails the browser sent back unchanged.
      const emails = (body.emails || []).slice(0, MAX_EMAILS).map((e) => {
        const s = byId.get(e.id);
        return s && s.body === e.body ? s : { id: String(e.id), from: String(e.from || "Unknown"), subject: String(e.subject || "(no subject)"), date: e.date, body: String(e.body || "") };
      });
      if (!emails.length) return json(res, 400, { error: "No emails selected" });
      if (runningSessions.has(sid)) return json(res, 429, { error: "A run is already in progress in this browser." });

      const wantLive = body.mode !== "mock" && hasKey;
      const model = MODELS.includes(body.model) ? body.model : DEFAULT_MODEL;

      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      const ac = new AbortController();
      res.on("close", () => ac.abort());
      const emit = (ev) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };

      const started = Date.now();
      runningSessions.add(sid);
      try {
        const usesSample = emails.some((e) => sampleIds.has(e.id));
        const existingCalendar = [...(usesSample ? sample.existingCalendar : []), ...(user.timetable?.events || [])];
        const args = { emails, existingCalendar, emit, signal: ac.signal };
        if (wantLive) await runLive({ ...args, model });
        else await runMock({ ...args, briefing: emails.length === sample.emails.length ? sample.briefing : null, speed: Number(body.speed) || 1 });
        emit({ type: "done", ms: Date.now() - started, mode: wantLive ? "live" : "mock" });
      } catch (err) {
        if (!ac.signal.aborted) {
          console.error(err);
          emit({ type: "error", text: err?.message || String(err) });
        }
      } finally {
        runningSessions.delete(sid);
      }
      return res.end();
    }

    if (req.method === "GET") {
      const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const file = path.join(PUBLIC, path.normalize(rel));
      if (!file.startsWith(PUBLIC)) return json(res, 403, { error: "Forbidden" });
      const data = await fs.readFile(file).catch(() => null);
      if (!data) return json(res, 404, { error: "Not found" });
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
      return res.end(data);
    }

    json(res, 405, { error: "Method not allowed" });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: err.message });
  }
});

await initStore();
await initSecrets();
setInterval(() => sweepSessions().catch(() => {}), 6 * 3600_000).unref();
startMorningTimer();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Inbox-to-tasks agent running at http://localhost:${PORT}`);
  console.log(`Accounts: ON. Storage: ${storeKind() === "postgres" ? "database (DATABASE_URL), kept safely" : "local file data/store.json"}`);
  if (storeKind() === "file" && process.env.RENDER) console.log("WARNING: no DATABASE_URL, so accounts are wiped whenever Render restarts. See README 'Keep accounts safe'.");
  console.log(APP_PASSWORD ? "Class code: ON (new students need APP_PASSWORD to create an account)" : "Class code: OFF (anyone with the link can create an account)");
  console.log(CRON_SECRET ? "Morning summaries: ON (/api/cron/morning)" : "Morning summaries: set CRON_SECRET to let an outside pinger wake the app");
  console.log(gmailStatus("startup").configured ? "Gmail: ready to connect (GMAIL_USER and GMAIL_APP_PASSWORD set)" : "Gmail: not set up (you can also enter it in the app)");
  console.log(outlookConfigured() ? "Outlook: ready to connect (MS_CLIENT_ID set)" : "Outlook: not set up (set MS_CLIENT_ID to enable Connect Outlook)");
  console.log(hasKey ? `Live mode: Claude (${DEFAULT_MODEL})` : "Mock mode: no ANTHROPIC_API_KEY set, using scripted agent");
});
