// A student's own timetable, from a calendar link (.ics / webcal) or an
// uploaded .ics file. Most universities give each student a personal
// timetable calendar link, and Moodle and Blackboard can export assignment
// deadlines the same way. The events are used to spot clashes and appear on
// the Calendar tab and in the morning summary.
import dns from "node:dns/promises";
import net from "node:net";
import { isoDate } from "./dates.js";

const WINDOW_BACK_DAYS = 1;
const WINDOW_AHEAD_DAYS = 120;
const MAX_EVENTS = 1500;
const pad = (n) => String(n).padStart(2, "0");
const localIso = (d) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function unfold(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

const unescape = (s) => String(s || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();

// Wall-clock time in `tz` -> real instant (Date).
function zonedToDate(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo, d, h, mi);
  try {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const offsetAt = (t) => {
      const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
    };
    const t1 = guess - offsetAt(guess);
    return new Date(guess - offsetAt(t1));
  } catch {
    return new Date(y, mo, d, h, mi); // unknown zone: treat as local
  }
}

// Parse one DTSTART/DTEND/EXDATE value. Returns { date: Date, allDay }.
function parseWhen(params, value) {
  const v = value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (!h) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi)), allDay: false };
  const tz = (params.match(/TZID=("?)([^;:"]+)\1/i) || [])[2];
  if (tz && tz !== process.env.TZ) return { date: zonedToDate(+y, +mo - 1, +d, +h, +mi, tz.replace(/^\//, "")), allDay: false };
  return { date: new Date(+y, +mo - 1, +d, +h, +mi), allDay: false };
}

function parseRule(s) {
  return Object.fromEntries(String(s).split(";").map((kv) => kv.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k.toUpperCase(), v]));
}

const DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// Expand a (simple) repeating event into dates inside the window.
function occurrences(start, rule, exdates, from, to) {
  if (!rule) return [start];
  const r = parseRule(rule);
  const freq = r.FREQ;
  if (!["DAILY", "WEEKLY"].includes(freq)) return [start];
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const until = r.UNTIL ? parseWhen("", r.UNTIL)?.date : null;
  const count = r.COUNT ? Number(r.COUNT) : Infinity;
  const days = freq === "WEEKLY" && r.BYDAY ? r.BYDAY.split(",").map((x) => DOW[x.slice(-2)]).filter((x) => x !== undefined) : null;
  const out = [];
  let n = 0;
  const skip = new Set(exdates.map((d) => d.getTime()));
  for (let i = 0; i < 800 && n < count; i++) {
    const base = new Date(start);
    if (freq === "DAILY") base.setDate(base.getDate() + i * interval);
    else base.setDate(base.getDate() + i * 7 * interval);
    const list = days
      ? days.map((dw) => { const x = new Date(base); x.setDate(x.getDate() - x.getDay() + dw); return x; }).filter((x) => x >= start).sort((a, b) => a - b)
      : [base];
    for (const x of list) {
      if (until && x > until) return out;
      if (n >= count) return out;
      n++;
      if (x > to) return out;
      if (x >= from && !skip.has(x.getTime())) out.push(x);
    }
  }
  return out;
}

export function parseICS(text, now = new Date()) {
  const from = new Date(now.getTime() - WINDOW_BACK_DAYS * 86400_000);
  const to = new Date(now.getTime() + WINDOW_AHEAD_DAYS * 86400_000);
  const lines = unfold(text);
  let calName = "";
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = { ex: [] }; continue; }
    if (line === "END:VEVENT") {
      if (cur?.start) {
        const dur = cur.end ? cur.end.date - cur.start.date : cur.start.allDay ? 86400_000 : 3600_000;
        if (!/^CANCELLED$/i.test(cur.status || "")) {
          for (const s of occurrences(cur.start.date, cur.rrule, cur.ex, from, to)) {
            const e = new Date(s.getTime() + Math.max(dur, 0));
            if (e < from || s > to) continue;
            events.push({
              title: (cur.summary || "(no title)").slice(0, 120),
              start: localIso(s),
              end: localIso(e),
              ...(cur.start.allDay ? { allDay: true } : {}),
              ...(cur.location ? { location: cur.location.slice(0, 120) } : {}),
              source: "timetable",
            });
            if (events.length >= MAX_EVENTS * 2) break;
          }
        }
      }
      cur = null;
      continue;
    }
    const i = line.indexOf(":");
    if (i < 0) continue;
    const head = line.slice(0, i);
    const value = line.slice(i + 1);
    const [name, ...rest] = head.split(";");
    const params = rest.join(";");
    const key = name.toUpperCase();
    if (!cur) { if (key === "X-WR-CALNAME") calName = unescape(value).slice(0, 80); continue; }
    if (key === "SUMMARY") cur.summary = unescape(value);
    else if (key === "LOCATION") cur.location = unescape(value);
    else if (key === "STATUS") cur.status = value.trim();
    else if (key === "DTSTART") cur.start = parseWhen(params, value);
    else if (key === "DTEND") cur.end = parseWhen(params, value);
    else if (key === "RRULE") cur.rrule = value;
    else if (key === "EXDATE") for (const v of value.split(",")) { const w = parseWhen(params, v); if (w) cur.ex.push(w.date); }
  }
  events.sort((a, b) => a.start.localeCompare(b.start));
  if (!events.length && !/BEGIN:VCALENDAR/.test(text)) throw new Error("That doesn't look like a calendar (.ics) file.");
  return { name: calName, events: events.slice(0, MAX_EVENTS) };
}

// ---------------------------------------------------------------- fetching a link
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || (x.startsWith("::ffff:") && privateIp(x.slice(7)));
}

async function safeUrl(raw) {
  let s = String(raw || "").trim();
  if (/^webcals?:\/\//i.test(s)) s = s.replace(/^webcals?:/i, "https:");
  let u;
  try { u = new URL(s); } catch { throw new Error("That link doesn't look right. It should start with https:// or webcal://"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && process.env.ALLOW_HTTP_CALENDARS === "1")) throw new Error("Please use an https:// or webcal:// calendar link.");
  if (process.env.ALLOW_PRIVATE_CALENDARS !== "1") {
    const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!addrs.length) throw new Error("Couldn't find that website. Check the link.");
    if (addrs.some((a) => privateIp(a.address))) throw new Error("That link points to a private network address, which isn't allowed.");
  }
  return u;
}

export async function fetchICS(rawUrl) {
  let u = await safeUrl(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(u, { redirect: "manual", headers: { accept: "text/calendar, */*" }, signal: AbortSignal.timeout(12_000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      u = await safeUrl(new URL(r.headers.get("location"), u).toString());
      continue;
    }
    if (!r.ok) throw new Error(r.status === 404 ? "The calendar link wasn't found (404). Copy it again from your university's timetable page." : `The calendar website answered with an error (${r.status}).`);
    const reader = r.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 5_000_000) { reader.cancel().catch(() => {}); throw new Error("That calendar is too big (over 5 MB)."); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("Too many redirects.");
}
