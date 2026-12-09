// Date helpers. Sample emails are written relative to "today" so the demo
// always has upcoming deadlines, whatever day it is run.

export function startOfToday(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function addDays(base, n) {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

// Next given weekday (0=Sun..6=Sat) at least `minAhead` days after base.
export function nextDow(base, dow, minAhead = 1) {
  let d = addDays(base, minAhead);
  while (d.getDay() !== dow) d = addDays(d, 1);
  return d;
}

// Next working day at least `minAhead` days ahead.
export function nextWorkday(base, minAhead = 1) {
  let d = addDays(base, minAhead);
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays(d, 1);
  return d;
}

const pad = (n) => String(n).padStart(2, "0");

export function isoDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isoAt(d, hhmm) {
  return `${isoDate(d)}T${hhmm}`;
}

export function longDate(d) {
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

export function weekday(d) {
  return d.toLocaleDateString("en-GB", { weekday: "long" });
}

export function sentAt(base, daysAgo, hhmm) {
  return isoAt(addDays(base, -daysAgo), hhmm);
}
