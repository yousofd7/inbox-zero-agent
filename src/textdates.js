// Finds dates and times written in ordinary email text, for the rule-based
// (no Claude) mode. Understands the formats Moodle, Blackboard, Canvas and
// university timetabling emails use, e.g.
//   "Friday, 12 December 2026, 5:00 PM"   "12/12/2026 23:59"   "Dec 12, 2026 11:59 PM"
//   "Thursday 14:00-15:00"   "tomorrow at 2pm"   "2026-12-12"   "12th Dec"
// UK style is assumed for numeric dates (day/month/year).
import { startOfToday, addDays, isoDate } from "./dates.js";

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY = "(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)";
const TIME = "(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?";

const pad = (n) => String(n).padStart(2, "0");
const dayIndex = (s) => DAYS.findIndex((d) => d.startsWith(s.toLowerCase().slice(0, 3)));

function mkDate(y, m, d) {
  const x = new Date(y, m, d);
  return x.getMonth() === m && x.getDate() === d ? x : null;
}

// Year missing: pick the next time that day comes round (allowing a few days back
// for "was due" emails).
function withYear(m, d, today) {
  for (const y of [today.getFullYear(), today.getFullYear() + 1]) {
    const x = mkDate(y, m, d);
    if (x && x >= addDays(today, -7)) return x;
  }
  return mkDate(today.getFullYear(), m, d);
}

function to24(h, min, ap) {
  h = Number(h);
  min = Number(min || 0);
  if (h > 23 || min > 59) return null;
  ap = (ap || "").replace(/\./g, "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return `${pad(h)}:${pad(min)}`;
}

// All date mentions in the text, in order: { index, length, date: Date }.
export function findDates(text, now = new Date()) {
  const today = startOfToday(now);
  const out = [];
  const add = (m, date) => { if (date) out.push({ index: m.index, length: m[0].length, date }); };
  const lower = text.toLowerCase();
  let m;

  // 2026-12-12
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = iso.exec(lower))) add(m, mkDate(+m[1], +m[2] - 1, +m[3]));
  // 12/12/2026, 12/12/26, 12.12.2026 (UK order)
  const num = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b/g;
  while ((m = num.exec(lower))) {
    let y = +m[3];
    if (y < 100) y += 2000;
    add(m, mkDate(y, +m[2] - 1, +m[1]));
  }
  // (Friday,) 12(th) (of) December (2026)
  const dmy = new RegExp(`\\b(?:${DAY},?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+${MON}\\b,?(?:\\s+(\\d{4}))?`, "g");
  while ((m = dmy.exec(lower))) {
    const mon = MONTHS[m[3].slice(0, m[3].startsWith("sept") ? 4 : 3)];
    add(m, m[4] ? mkDate(+m[4], mon, +m[2]) : withYear(mon, +m[2], today));
  }
  // (Friday,) December 12(th)(,) (2026)
  const mdy = new RegExp(`\\b(?:${DAY},?\\s+)?${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b,?(?:\\s+(\\d{4}))?`, "g");
  while ((m = mdy.exec(lower))) {
    const mon = MONTHS[m[2].slice(0, m[2].startsWith("sept") ? 4 : 3)];
    add(m, m[4] ? mkDate(+m[4], mon, +m[3]) : withYear(mon, +m[3], today));
  }
  // today / tonight / tomorrow
  const rel = /\b(today|tonight|this evening|tomorrow|tmrw)\b/g;
  while ((m = rel.exec(lower))) add(m, /tom|tmrw/.test(m[1]) ? addDays(today, 1) : today);
  // (on|this|next) Thursday
  const wd = /\b(next\s+|this\s+|on\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g;
  while ((m = wd.exec(lower))) {
    const idx = dayIndex(m[2]);
    if (idx < 0) continue;
    let d = addDays(today, 1);
    while (d.getDay() !== idx) d = addDays(d, 1);
    add(m, d);
  }

  // Drop matches inside a longer match (e.g. "Friday" inside "Friday, 12 December").
  out.sort((a, b) => a.index - b.index || b.length - a.length);
  const kept = [];
  for (const x of out) {
    const last = kept[kept.length - 1];
    if (last && x.index < last.index + last.length) continue;
    kept.push(x);
  }
  return kept;
}

// A time (or time range) close after position `from`, e.g. "5:00 PM", "14:00-15:00", "2pm to 3pm", "noon".
export function timeNear(text, from = 0, span = 45) {
  const s = text.slice(from, from + span).toLowerCase();
  if (/\bmidday|noon\b/.test(s)) return { start: "12:00" };
  if (/\bmidnight\b/.test(s)) return { start: "23:59" };
  const range = new RegExp(`${TIME}\\s*(?:-|–|—|to|until|till)\\s*${TIME}`);
  let m = s.match(range);
  if (m && (m[2] || m[3] || m[5] || m[6])) {
    const ap1 = m[3] || (m[6] && Number(m[1]) <= Number(m[4]) ? m[6] : "");
    const a = to24(m[1], m[2], ap1);
    const b = to24(m[4], m[5], m[6]);
    if (a && b) return { start: a, end: b };
  }
  const re = new RegExp(`(?:^|[^\\d/.-])${TIME}`, "g");
  while ((m = re.exec(s))) {
    if (!m[2] && !m[3]) continue; // a lone number isn't a time
    const t = to24(m[1], m[2], m[3]);
    if (t) return { start: t };
  }
  return null;
}

// The best date (and time) for a deadline: prefer a date right after words
// like "due", "deadline", "submit by", "closes"; else the first date in the text.
export function findDeadline(text, now = new Date()) {
  const dates = findDates(text, now);
  if (!dates.length) return null;
  const lower = text.toLowerCase();
  const cue = /(due date|due on|due by|due|deadline|submit(?:ted)? by|submission date|closes?|closing date|cut-?off|no later than|by)\b[:\s]*/g;
  let best = null;
  let m;
  while ((m = cue.exec(lower))) {
    const after = dates.find((d) => d.index >= m.index && d.index - (m.index + m[0].length) <= 25);
    if (after) { best = after; break; }
  }
  best ||= dates[0];
  const t = timeNear(text, best.index + best.length) || timeNear(text, Math.max(0, best.index - 12), 12);
  const day = isoDate(best.date);
  return { date: day, time: t?.start || null, end: t?.end || null, due: t?.start ? `${day}T${t.start}` : day, match: best };
}

// The first date in the text that has a time next to it (for lectures, meetings).
export function findSlot(text, now = new Date(), preferAfter = null) {
  const dates = findDates(text, now);
  const lower = text.toLowerCase();
  const startAt = preferAfter ? Math.max(0, lower.search(preferAfter)) : 0;
  const ordered = [...dates.filter((d) => d.index >= startAt), ...dates.filter((d) => d.index < startAt)];
  for (const d of ordered) {
    const t = timeNear(text, d.index + d.length) || timeNear(text, Math.max(0, d.index - 20), 20);
    if (t) return { date: isoDate(d.date), start: t.start, end: t.end || null };
  }
  return null;
}

export function addMinutesLocal(iso, mins) {
  const [d, t] = iso.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const x = new Date(y, mo - 1, da, h, mi + mins);
  return `${isoDate(x)}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
}
