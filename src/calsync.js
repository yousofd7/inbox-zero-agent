// "Add to my calendar" in one click.
//  - Google Calendar: needs GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (the same
//    Google app used for "Sign in with Google") and the Google Calendar API
//    switched on. The student connects once; a renewable token is saved,
//    encrypted, in their account.
//  - Outlook Calendar: uses the Outlook connection (MS_CLIENT_ID), which now
//    also asks for permission to add calendar events.
// Without either, the app still offers per-item "Google" / "Outlook" links
// that open the calendar with the event filled in (no setup at all).
import crypto from "node:crypto";
import { seal, unseal, saveUser } from "./accounts.js";

const G_TOKEN = process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const G_AUTH = process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
const G_CAL = process.env.GOOGLE_CALENDAR_BASE || "https://www.googleapis.com/calendar/v3";
const CAL_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const googleCalendarConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const pending = new Map(); // state -> { uid, at }

export function googleCalendarAuthUrl(uid, redirectUri) {
  const state = `cal.${crypto.randomBytes(16).toString("hex")}`;
  pending.set(state, { uid, at: Date.now() });
  for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60_000) pending.delete(k);
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: CAL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `${G_AUTH}?${q}`;
}

export const isCalendarState = (state) => String(state || "").startsWith("cal.");

export async function finishGoogleCalendar(user, { code, state, redirectUri }) {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.uid !== user?.id) throw new Error("The Google Calendar link expired. Please try again.");
  const r = await fetch(G_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok || !tok.access_token) throw new Error("Google didn't accept the connection. Please try again.");
  if (!String(tok.scope || "").includes("calendar")) throw new Error("Please tick the box that lets the app add events to your calendar, then try again.");
  const old = unseal(user.gcal) || {};
  user.gcal = seal({ refresh: tok.refresh_token || old.refresh, access: tok.access_token, exp: Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60_000 });
  await saveUser(user);
}

async function googleAccess(user) {
  const g = unseal(user.gcal);
  if (!g) throw new Error("Connect Google Calendar first.");
  if (g.access && Date.now() < g.exp) return g.access;
  if (!g.refresh) throw new Error("Your Google Calendar connection expired. Connect it again.");
  const r = await fetch(G_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: g.refresh, grant_type: "refresh_token" }),
  });
  const tok = await r.json().catch(() => ({}));
  if (!r.ok || !tok.access_token) {
    user.gcal = null;
    await saveUser(user);
    throw new Error("Google Calendar access was removed or expired. Connect it again.");
  }
  user.gcal = seal({ ...g, access: tok.access_token, exp: Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60_000 });
  await saveUser(user);
  return tok.access_token;
}

export async function disconnectGoogleCalendar(user) {
  const g = unseal(user.gcal);
  if (g?.refresh) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(g.refresh)}`, { method: "POST" }).catch(() => {});
  user.gcal = null;
  await saveUser(user);
}

// ---------------------------------------------------------------- shared shape
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, "0");

function localToDate(iso) {
  const [d, t = "00:00"] = iso.split("T");
  const [y, m, dd] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(y, m - 1, dd, h, mi);
}
const nextDayIso = (iso) => { const x = localToDate(iso); x.setDate(x.getDate() + 1); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };

// Turn an approved event or task (from the browser) into a plain calendar entry.
export function toEntry(x) {
  const title = String(x.title || "").slice(0, 200);
  const notes = [x.notes, x.details, x.priority && `Priority: ${x.priority}`, "Added by Inbox Zero Agent"].filter(Boolean).join("\n").slice(0, 2000);
  const location = x.location ? String(x.location).slice(0, 200) : "";
  if (x.start && x.end && DATETIME_RE.test(x.start) && DATETIME_RE.test(x.end)) return { id: String(x.id), title, start: x.start, end: x.end, location, notes };
  if (x.due && DATETIME_RE.test(x.due)) {
    const end = localToDate(x.due);
    const start = new Date(end.getTime() - 30 * 60_000);
    const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return { id: String(x.id), title: `Due: ${title}`, start: fmt(start), end: x.due, location, notes };
  }
  if (x.due && DATE_RE.test(x.due)) return { id: String(x.id), title: `Due: ${title}`, allDay: true, date: x.due, location, notes };
  return null;
}

export async function addToGoogle(user, items) {
  const token = await googleAccess(user);
  const results = [];
  for (const raw of items.slice(0, 50)) {
    const e = toEntry(raw);
    if (!e) { results.push({ id: String(raw.id), ok: false, error: "No date" }); continue; }
    const body = e.allDay
      ? { summary: e.title, description: e.notes, location: e.location || undefined, start: { date: e.date }, end: { date: nextDayIso(e.date) }, transparency: "transparent" }
      : { summary: e.title, description: e.notes, location: e.location || undefined, start: { dateTime: localToDate(e.start).toISOString() }, end: { dateTime: localToDate(e.end).toISOString() }, reminders: { useDefault: true } };
    const r = await fetch(`${G_CAL}/calendars/primary/events`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    results.push(r.ok ? { id: e.id, ok: true, link: data.htmlLink } : { id: e.id, ok: false, error: data?.error?.message || `Google error ${r.status}` });
  }
  return results;
}

// Body for Microsoft Graph POST /me/events.
export function outlookEventBody(e) {
  if (e.allDay) return { subject: e.title, body: { contentType: "text", content: e.notes }, location: e.location ? { displayName: e.location } : undefined, isAllDay: true, showAs: "free", start: { dateTime: `${e.date}T00:00:00`, timeZone: "UTC" }, end: { dateTime: `${nextDayIso(e.date)}T00:00:00`, timeZone: "UTC" } };
  const utc = (iso) => localToDate(iso).toISOString().slice(0, 19);
  return { subject: e.title, body: { contentType: "text", content: e.notes }, location: e.location ? { displayName: e.location } : undefined, start: { dateTime: utc(e.start), timeZone: "UTC" }, end: { dateTime: utc(e.end), timeZone: "UTC" } };
}
