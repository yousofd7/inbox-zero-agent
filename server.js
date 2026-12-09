// Inbox-to-tasks agent: tiny HTTP server (no framework) that serves the UI
// and streams the agent's work to the browser as Server-Sent Events.
process.env.TZ ||= "Europe/London";

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSampleInbox } from "./src/sample-emails.js";
import { runLive, runMock } from "./src/agent.js";
import { gmailStatus, setGmailCredentials, fetchGmail, disconnectGmail, sendViaGmail, SMTP_BLOCKED, googleConfigured, googleAuthUrl, finishGoogleSignIn } from "./src/gmail.js";
import { joinWaitlist } from "./src/waitlist.js";
import { outlookConfigured, outlookStatus, startDeviceLogin, fetchInbox, disconnectOutlook } from "./src/outlook.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, "public");
const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];
const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// ---- Access password (for public hosting) and per-visitor sessions
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const AUTH_TOKEN = APP_PASSWORD ? crypto.createHmac("sha256", APP_PASSWORD).update("inbox-agent-auth-v1").digest("hex") : "";

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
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

const LOGIN_PAGE = (error) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Inbox Zero Agent</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef2ff;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1e1b4b}
form{background:#fff;padding:32px;border-radius:20px;box-shadow:0 10px 40px rgba(30,27,75,.12);width:min(360px,90vw);display:flex;flex-direction:column;gap:14px}
h1{margin:0;font-size:22px}p{margin:0;color:#64748b;font-size:14px}input{font:inherit;padding:11px 12px;border:1.5px solid #e2e8f0;border-radius:12px}
button{font:inherit;font-weight:700;padding:11px;border:0;border-radius:12px;color:#fff;background:linear-gradient(135deg,#6366f1,#7c3aed);cursor:pointer}.err{color:#e11d48;font-weight:600}</style></head>
<body><form method="post" action="/login"><h1>Inbox Zero Agent</h1><p>Enter the access password to try the demo.</p><p style="font-size:13px"><a href="/privacy.html">Privacy</a> &middot; <a href="/terms.html">Terms</a></p>${error ? '<p class="err">Wrong password, try again.</p>' : ""}
<input type="password" name="password" placeholder="Access password" autofocus required autocomplete="current-password"><button>Enter</button></form></body></html>`;

const LEGAL_PAGES = new Set(["/privacy.html", "/terms.html", "/legal.css"]);
const loginAttempts = new Map(); // ip -> { n, until }
const runningSessions = new Set(); // one agent run at a time per visitor

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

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
    if (data.length > 2_000_000) throw new Error("Body too large");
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
    // Access gate: everything except the login page needs the password cookie.
    if (APP_PASSWORD) {
      if (url.pathname === "/login" && req.method === "POST") {
        const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",")[0].trim();
        const a = loginAttempts.get(ip) || { n: 0, until: 0 };
        if (Date.now() < a.until) { res.writeHead(429, { "content-type": "text/html" }); return res.end(LOGIN_PAGE(true)); }
        let body = "";
        for await (const chunk of req) { body += chunk; if (body.length > 10_000) break; }
        const pw = new URLSearchParams(body).get("password") || "";
        if (safeEqual(pw, APP_PASSWORD)) {
          loginAttempts.delete(ip);
          res.writeHead(303, { location: "/", "set-cookie": [...setCookies, cookie(req, "auth", AUTH_TOKEN, 7 * 86400)] });
          return res.end();
        }
        a.n++;
        if (a.n >= 5) { a.until = Date.now() + 60_000; a.n = 0; }
        loginAttempts.set(ip, a);
        res.writeHead(401, { "content-type": "text/html; charset=utf-8" });
        return res.end(LOGIN_PAGE(true));
      }
      if (!safeEqual(cookies.auth || "", AUTH_TOKEN) && !LEGAL_PAGES.has(url.pathname)) {
        if (url.pathname.startsWith("/api/")) return json(res, 401, { error: "Please log in again (refresh the page)." });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(LOGIN_PAGE(false));
      }
    }

    if (req.method === "GET" && url.pathname === "/api/config") {
      return json(res, 200, { live: hasKey, defaultModel: DEFAULT_MODEL, models: MODELS, outlook: outlookConfigured(), public: Boolean(APP_PASSWORD), gmailSendMode: SMTP_BLOCKED ? "drafts" : "send", googleSignIn: googleConfigured() });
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
      return json(res, 200, { emails: emails.map(publicEmail), existingCalendar });
    }

    if (req.method === "POST" && url.pathname === "/api/process") {
      const body = await readBody(req);
      const sample = buildSampleInbox();
      const byId = new Map(sample.emails.map((e) => [e.id, e]));
      // Re-attach mock scripts to sample emails the browser sent back unchanged.
      const emails = (body.emails || []).slice(0, 50).map((e) => {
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
        const args = { emails, existingCalendar: sample.existingCalendar, emit, signal: ac.signal };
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

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Inbox-to-tasks agent running at http://localhost:${PORT}`);
  if (APP_PASSWORD) console.log("Access password: ON (visitors must enter APP_PASSWORD)");
  console.log(gmailStatus("startup").configured ? "Gmail: ready to connect (GMAIL_USER and GMAIL_APP_PASSWORD set)" : "Gmail: not set up (you can also enter it in the app)");
  console.log(outlookConfigured() ? "Outlook: ready to connect (MS_CLIENT_ID set)" : "Outlook: not set up (set MS_CLIENT_ID to enable Connect Outlook)");
  console.log(hasKey ? `Live mode: Claude (${DEFAULT_MODEL})` : "Mock mode: no ANTHROPIC_API_KEY set, using scripted agent");
});
