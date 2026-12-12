// Read-only Outlook / Outlook.com connector using Microsoft Graph.
// Sign-in uses the OAuth 2.0 device code flow: the app shows a short code,
// the user enters it at microsoft.com/devicelogin, and we poll for a token.
// No client secret or redirect URL is needed (public client).
// Tokens are kept in memory only, so restarting the server signs you out.

const CLIENT_ID = process.env.MS_CLIENT_ID || "";
const TENANT = process.env.MS_TENANT || "common"; // work/school and personal Microsoft accounts
// Calendars.ReadWrite lets the student add approved items to their Outlook
// Calendar in one click. Set MS_CALENDAR=off to ask for mail reading only.
const SCOPES = `Mail.Read User.Read offline_access${process.env.MS_CALENDAR === "off" ? "" : " Calendars.ReadWrite"}`;
export const outlookCalendarEnabled = () => Boolean(CLIENT_ID) && process.env.MS_CALENDAR !== "off";
const AUTH = `${process.env.MS_LOGIN_BASE || "https://login.microsoftonline.com"}/${TENANT}/oauth2/v2.0`;
const GRAPH = process.env.MS_GRAPH_BASE || "https://graph.microsoft.com/v1.0"; // overridable for tests

// One sign-in per browser session (cookie id), so visitors never share a mailbox.
const sessions = new Map();
function get(sid) {
  let s = sessions.get(sid);
  if (!s) {
    s = { state: "disconnected", error: null, account: null, device: null, token: null, pollTimer: null };
    sessions.set(sid, s);
  }
  s.touched = Date.now();
  return s;
}
setInterval(() => {
  for (const [k, v] of sessions) if (Date.now() - v.touched > 2 * 3600_000) { clearTimeout(v.pollTimer); sessions.delete(k); }
}, 600_000).unref();

export const outlookConfigured = () => Boolean(CLIENT_ID);

export function outlookStatus(sid) {
  const { state, error, account, device } = get(sid);
  return {
    configured: outlookConfigured(),
    state,
    error,
    account,
    device: state === "pending" && device ? { user_code: device.user_code, verification_uri: device.verification_uri } : null,
  };
}

async function postForm(url, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  return res.json();
}

function friendlyError(json) {
  const d = json.error_description || json.error || "Unknown error";
  if (/AADSTS7000218|client_assertion|client_secret/.test(d)) return "Turn on 'Allow public client flows' in the app registration (Authentication page), then try again.";
  if (/AADSTS700016|AADSTS700038/.test(d)) return "The client ID wasn't found. Check MS_CLIENT_ID is the 'Application (client) ID' of your app registration.";
  if (/AADSTS90094|AADSTS65001|AADSTS90095|admin (approval|consent)/i.test(d)) return "Your organisation (e.g. your university) requires an admin to approve this app. Use a personal Outlook.com account or Gmail instead, or ask IT to approve it.";
  if (/AADSTS53003|AADSTS50105|AADSTS530003|Conditional Access|not assigned/i.test(d)) return "Your organisation's sign-in policy blocked this app. Use a personal account or Gmail instead.";
  if (/AADSTS50059|AADSTS9002331|AADSTS50020|account type/i.test(d)) return "Account type mismatch. In the app registration, set Supported account types to 'Any Entra ID tenant + personal Microsoft accounts' (multitenant + personal).";
  return d.split(" Trace ID")[0];
}

function stopPolling(session) {
  clearTimeout(session.pollTimer);
  session.pollTimer = null;
}

export async function startDeviceLogin(sid) {
  const session = get(sid);
  if (!CLIENT_ID) throw new Error("MS_CLIENT_ID is not set. See the README section 'Connect your Outlook inbox'.");
  stopPolling(session);
  const json = await postForm(`${AUTH}/devicecode`, { client_id: CLIENT_ID, scope: SCOPES });
  if (!json.device_code) {
    Object.assign(session, { state: "error", error: friendlyError(json) });
    throw new Error(session.error);
  }
  Object.assign(session, {
    state: "pending",
    error: null,
    device: { ...json, expires_at: Date.now() + json.expires_in * 1000 },
  });
  schedulePoll(session, json.interval || 5);
  return outlookStatus(sid);
}

function schedulePoll(session, seconds) {
  session.pollTimer = setTimeout(() => poll(session), seconds * 1000);
}

async function poll(session) {
  const d = session.device;
  if (!d || session.state !== "pending") return;
  if (Date.now() > d.expires_at) {
    Object.assign(session, { state: "error", error: "The sign-in code expired. Click Connect Outlook to get a new one." });
    return;
  }
  try {
    const json = await postForm(`${AUTH}/token`, {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      client_id: CLIENT_ID,
      device_code: d.device_code,
    });
    if (json.access_token) {
      saveToken(session, json);
      session.state = "connected";
      session.device = null;
      session.account = await fetchAccount(session).catch(() => null);
      return;
    }
    if (json.error === "authorization_pending") return schedulePoll(session, d.interval || 5);
    if (json.error === "slow_down") return schedulePoll(session, (d.interval || 5) + 5);
    if (json.error === "authorization_declined") {
      Object.assign(session, { state: "error", error: "Sign-in was declined." });
      return;
    }
    Object.assign(session, { state: "error", error: friendlyError(json) });
  } catch (err) {
    // Network hiccup: keep trying until the code expires.
    schedulePoll(session, d.interval || 5);
  }
}

function saveToken(session, json) {
  session.token = {
    access_token: json.access_token,
    refresh_token: json.refresh_token || session.token?.refresh_token,
    expires_at: Date.now() + (json.expires_in - 60) * 1000,
  };
}

async function accessToken(session) {
  const t = session.token;
  if (!t) throw new Error("Not connected to Outlook.");
  if (Date.now() < t.expires_at) return t.access_token;
  if (!t.refresh_token) throw new Error("Outlook session expired. Connect again.");
  const json = await postForm(`${AUTH}/token`, {
    grant_type: "refresh_token",
    client_id: CLIENT_ID,
    refresh_token: t.refresh_token,
    scope: SCOPES,
  });
  if (!json.access_token) {
    Object.assign(session, { state: "error", error: friendlyError(json), token: null });
    throw new Error(session.error);
  }
  saveToken(session, json);
  return session.token.access_token;
}

async function graph(session, path, headers = {}, init = {}) {
  const res = await fetch(`${GRAPH}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(session)}`, ...headers },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message || `Microsoft Graph error ${res.status}`);
  return json;
}

async function fetchAccount(session) {
  const me = await graph(session, "/me?$select=displayName,mail,userPrincipalName");
  return { name: me.displayName, email: me.mail || me.userPrincipalName };
}

const pad = (n) => String(n).padStart(2, "0");
function localIso(dateString) {
  const d = new Date(dateString);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Latest messages from the Inbox, as plain text, in the app's email shape.
export async function fetchInbox(sid, top = 20) {
  return inboxFor(get(sid), top);
}

async function inboxFor(session, top) {
  const n = Math.min(Math.max(Number(top) || 20, 1), Math.max(10, Number(process.env.MAX_EMAILS) || 200));
  const q = `$top=${n}&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,body,bodyPreview`;
  const json = await graph(session, `/me/mailFolders/inbox/messages?${q}`, { Prefer: 'outlook.body-content-type="text"' });
  return (json.value || []).map((m, i) => {
    const from = m.from?.emailAddress;
    const body = (m.body?.content || m.bodyPreview || "")
      .replace(/\r/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 4000);
    return {
      id: `o${String(i + 1).padStart(2, "0")}`,
      from: from ? `${from.name || from.address} <${from.address}>` : "Unknown sender",
      subject: m.subject || "(no subject)",
      date: localIso(m.receivedDateTime),
      body,
      source: "outlook",
    };
  });
}

export function disconnectOutlook(sid) {
  const session = sessions.get(sid);
  if (session) stopPolling(session);
  sessions.delete(sid);
}

// ---------------------------------------------------------------- calendar + morning summary

export async function addToOutlook(sid, entries, bodyFor) {
  const session = get(sid);
  if (session.state !== "connected") throw new Error("Connect Outlook first.");
  const results = [];
  for (const e of entries.slice(0, 50)) {
    try {
      const ev = await graph(session, "/me/events", { "content-type": "application/json" }, { method: "POST", body: JSON.stringify(bodyFor(e)) });
      results.push({ id: e.id, ok: true, link: ev.webLink });
    } catch (err) {
      const msg = /denied|forbidden|scope|Authorization/i.test(err.message) ? "Outlook didn't give calendar permission. Disconnect Outlook, connect again and accept." : err.message;
      results.push({ id: e.id, ok: false, error: msg });
    }
  }
  return results;
}

// The renewable sign-in token, so the morning summary can read the inbox
// while the student is away. Only saved (encrypted) if they turn that on.
export function outlookRefreshToken(sid) {
  const s = sessions.get(sid);
  return s?.state === "connected" ? s.token?.refresh_token || null : null;
}

export async function fetchInboxWithRefreshToken(refreshToken, top = 30) {
  const session = { state: "connected", token: { refresh_token: refreshToken, expires_at: 0 } };
  const emails = await inboxFor(session, top);
  return { emails, refreshToken: session.token?.refresh_token || refreshToken };
}
