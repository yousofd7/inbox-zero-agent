// Rules for university systems, used when Claude isn't switched on:
//  - Moodle, Blackboard, Canvas, Turnitin and similar: assignment deadlines,
//    deadline changes, submission receipts, grades and feedback.
//  - Timetabling emails: moved, rescheduled, cancelled or room-changed
//    lectures, seminars, labs and exams, checked against the timetable.
// Each rule returns the same tool calls Claude would make, so the rest of the
// app works the same in both modes.
import { startOfToday, isoDate } from "./dates.js";
import { findDeadline, findSlot, findDates, addMinutesLocal } from "./textdates.js";

const LMS = /moodle|blackboard|canvas|instructure|turnitin|brightspace|d2l|\bvle\b|learn\.|\blms\b|gradescope|panopto/i;
const CLASS_WORDS = "lecture|seminar|tutorial|lab|practical|workshop|class|session|exam|in-class test|test|module|lesson";
const TIMETABLE = new RegExp(`timetabl|room change|change of room|venue change|(?:${CLASS_WORDS})[^.\\n]{0,60}\\b(?:moved|rescheduled|cancelled|canceled|postponed|relocated|will now|has been changed)`, "i");

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
const addrOf = (from) => (String(from).match(/<([^>]+)>/) || [, from])[1];

function overlaps(aS, aE, bS, bE) { return aS < bE && bS < aE; }

export function clashesWith(calendar, start, end) {
  return (calendar || []).filter((ev) => ev.end && !ev.allDay && overlaps(start, end, ev.start, ev.end));
}

// Assignment / quiz name from a Moodle/Blackboard/Canvas subject line.
function assignmentName(email) {
  let s = clean(email.subject)
    .replace(/^(re|fwd?):\s*/i, "")
    .replace(/^(moodle|blackboard|canvas|turnitin)\s*[:\-–|]\s*/i, "")
    .replace(/^(reminder|notification|announcement)\s*[:\-–|]\s*/i, "")
    .replace(/^((due date|deadline)\s+(changed|extended|updated)|extension (granted|approved)|(feedback|grades?|marks?)\s+(released|available|posted|published))\s*(for)?\s*[:\-–|]?\s*/i, "")
    .replace(/^(assignment|quiz|assessment|coursework|submission)\s+(due( soon)?|reminder|deadline)\s*[:\-–|]?\s*/i, "")
    .replace(/\s*(is|are)?\s*(due|overdue)( soon| today| tomorrow)?\s*$/i, "")
    .replace(/\s*[:\-–|]\s*(due|deadline).*$/i, "")
    .replace(/\s*(has been|was)\s+(extended|changed|updated)\s*$/i, "")
    .replace(/[\s:\-–|]+$/, "");
  const body = String(email.body || "");
  const named = body.match(/(?:assignment|quiz|assessment|activity)\s*(?:name|title)?\s*[:"“]\s*([^\n"”]{3,80})/i);
  if ((!s || s.length < 3) && named) s = named[1];
  return clean(s).slice(0, 90) || "assignment";
}

function course(email) {
  const m = `${email.subject}\n${email.body}`.match(/\b(?:course|module|unit)\s*[:\-]\s*([^\n]{3,60})/i) || `${email.subject}`.match(/\b([A-Z]{2,5}\d{3,5}[A-Z]?)\b/);
  return m ? clean(m[1]) : "";
}

function priorityFor(due, now) {
  const days = Math.round((new Date(`${due.slice(0, 10)}T00:00`) - startOfToday(now)) / 86400000);
  return days <= 2 ? "high" : days <= 7 ? "medium" : "low";
}

// ---------------------------------------------------------------- Moodle & co
function lmsCalls(email, now) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  const id = email.id;
  const src = (`${email.from}\n${lower}`.toLowerCase().match(/moodle|blackboard|canvas|instructure|turnitin|brightspace|gradescope/) || ["your VLE"])[0].replace("instructure", "canvas");
  const where = src === "your VLE" ? "your VLE" : src[0].toUpperCase() + src.slice(1);

  if (/digital receipt|submission (received|receipt|confirmation)|successfully submitted|you have submitted|has been submitted|submission was successful/.test(lower)) {
    return [{ tool: "mark_no_action", input: { email_id: id, reason: `${where} submission receipt. Keep it as proof of submission.` } }];
  }
  if (/(grade|mark|feedback|result)s?\b[^.\n]{0,40}\b(released|available|posted|published|ready)|has been graded|new feedback/.test(lower)) {
    return [{ tool: "flag_email", input: { email_id: id, kind: "fyi", note: `${where}: grades or feedback are ready for ${assignmentName(email)}.` } }];
  }
  const changed = /(due date|deadline)[^.\n]{0,40}(changed|extended|moved|updated)|extension (has been )?(granted|approved)|has been extended/.test(lower);
  const isDeadline = changed || /\bdue\b|deadline|submit|submission|closes|overdue|quiz|assignment/.test(lower);
  if (!isDeadline) return null;
  const dl = findDeadline(text, now);
  const name = assignmentName(email);
  const mod = course(email);
  if (!dl) {
    return [{ tool: "flag_email", input: { email_id: id, kind: "needs_clarification", note: `${where} message about "${name}" but no date was found. Check the deadline on ${where}.` } }];
  }
  const due = dl.time ? dl.due : `${dl.date}T23:59`;
  const overdue = /overdue|late/.test(lower) && due < `${isoDate(now)}T${String(now.getHours()).padStart(2, "0")}:00`;
  const quiz = /\bquiz\b|\btest\b/.test(lower) && !/assignment/.test(lower);
  const title = `${overdue ? "Overdue: submit" : changed ? "New deadline: submit" : quiz ? (/quiz|test/i.test(name) ? "Do" : "Do the quiz") : "Submit"} ${name}${quiz ? "" : ` on ${where}`}`.replace(/\s+/g, " ");
  const details = [mod && `Module: ${mod}.`, changed && "The deadline was changed. This is the new date.", !dl.time && "No time given, so it's set to 23:59. Check the exact time.", where === "your VLE" ? "From a university system email." : `From a ${where} email.`].filter(Boolean).join(" ");
  return [{ tool: "create_task", input: { email_id: id, title, details, due, priority: overdue ? "high" : priorityFor(due, now), category: "Coursework" } }];
}

// ---------------------------------------------------------------- timetable changes
function classTitle(email) {
  const text = `${email.subject}\n${email.body}`;
  const m = text.match(new RegExp(`(?:your\\s+)?([A-Z][\\w&'’ -]{2,50}?)\\s+(${CLASS_WORDS})\\b`, "i"));
  const base = m ? `${clean(m[1]).replace(/^(change to your timetable|timetable change|the|your)\s*:?\s*/i, "")} ${m[2].toLowerCase()}` : clean(email.subject).replace(/^(re|fwd?):\s*/i, "");
  return base.replace(/^./, (c) => c.toUpperCase()).slice(0, 80);
}

function roomOf(text) {
  const m = text.match(/\b(?:in|room|venue|location|now in|moved to)\s*:?\s*((?:[Rr]oom\s+)?[A-Z]{0,4}\s?\d{1,4}[A-Z]?(?:\.\d+)?|(?:the\s+)?[A-Z][\w']+(?:\s+[A-Z][\w']+){0,3}\s+(?:Hall|Building|Theatre|Room|Centre|Center|Lab|Library))/);
  return m ? clean(m[1]) : "";
}

function timetableCalls(email, now, calendar) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  const id = email.id;
  const title = classTitle(email);
  const calls = [];

  if (/cancel+ed|will not (take place|run)|won't (take place|run)|is off\b/.test(lower) && !/(moved|rescheduled|will now|instead)/.test(lower)) {
    const d = findDates(text, now)[0];
    calls.push({ tool: "flag_email", input: { email_id: id, kind: "fyi", note: `${title} is cancelled${d ? ` on ${d.date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}` : ""}. Nothing to attend.` } });
    return calls;
  }

  const slot = findSlot(text, now, /(will now|now take|moved to|rescheduled to|new (time|date|room)|instead|from now on|will be held|takes place)/i);
  if (!slot) {
    const room = roomOf(text);
    calls.push({ tool: "flag_email", input: { email_id: id, kind: room ? "fyi" : "needs_clarification", note: room ? `${title}: the room has changed to ${room}.` : `Timetable change for ${title}, but no new date or time was found. Check your timetable.` } });
    return calls;
  }
  const start = `${slot.date}T${slot.start}`;
  const end = slot.end && slot.end > slot.start ? `${slot.date}T${slot.end}` : addMinutesLocal(start, 60);
  const location = roomOf(text);
  const evTitle = `${title} (${/room|venue/.test(lower) && !/moved|rescheduled|time/.test(lower) ? "room change" : "moved"})`;
  calls.push({ tool: "check_calendar", input: { start, end } });
  const clashes = clashesWith(calendar, start, end).filter((c) => !c.title.toLowerCase().includes(title.toLowerCase().split(" ")[0]));
  calls.push({ tool: "create_calendar_event", input: { email_id: id, title: evTitle, start, end, ...(location ? { location } : {}), notes: clashes.length ? `Clashes with ${clashes.map((c) => c.title).join(", ")}.` : "Timetable change from a university email." } });
  if (clashes.length) {
    calls.push({ tool: "create_task", input: { email_id: id, title: `Sort out clash: ${title} vs ${clashes[0].title}`, details: `${title} now runs ${slot.start}-${end.slice(11)} on ${slot.date}, overlapping ${clashes.map((c) => `${c.title} (${c.start.slice(11)}-${c.end.slice(11)})`).join(", ")}.`, due: slot.date, priority: "high", category: "Clash" } });
  }
  return calls;
}

// ---------------------------------------------------------------- exams / tests announced
function examCalls(email, now, calendar) {
  const text = `${email.subject}\n${email.body}`;
  if (!/\b(exam|in-class test|class test|midterm|viva|presentation slot)\b/i.test(text)) return null;
  const slot = findSlot(text, now);
  if (!slot) return null;
  const start = `${slot.date}T${slot.start}`;
  const end = slot.end && slot.end > slot.start ? `${slot.date}T${slot.end}` : addMinutesLocal(start, 120);
  const title = clean(email.subject).replace(/^(re|fwd?):\s*/i, "").replace(/:?\s*(date|time)s?\s*(confirmed|announced)?$/i, "").slice(0, 70);
  const location = roomOf(text);
  const calls = [
    { tool: "check_calendar", input: { start, end } },
    { tool: "create_calendar_event", input: { email_id: email.id, title, start, end, ...(location ? { location } : {}), notes: "From a university email." } },
    { tool: "create_task", input: { email_id: email.id, title: `Revise for ${title}`, due: isoDate(new Date(new Date(`${slot.date}T00:00`).getTime() - 86400000)), priority: priorityFor(slot.date, now), category: "Exam" } },
  ];
  const clashes = clashesWith(calendar, start, end);
  if (clashes.length) calls.push({ tool: "create_task", input: { email_id: email.id, title: `Sort out clash: ${title} vs ${clashes[0].title}`, due: isoDate(now), priority: "high", category: "Clash" } });
  return calls;
}

export function isUniSystemEmail(email) {
  const head = `${email.from}\n${email.subject}`;
  return LMS.test(head) || LMS.test(String(email.body || "").slice(0, 600)) || TIMETABLE.test(`${email.subject}\n${email.body}`);
}

// Returns tool calls for university-system emails, or null if it isn't one.
export function uniCalls(email, now = new Date(), calendar = []) {
  const text = `${email.subject}\n${email.body}`;
  const from = `${email.from} ${addrOf(email.from)}`;
  if (TIMETABLE.test(text) || /timetabl/i.test(from)) return timetableCalls(email, now, calendar);
  if (LMS.test(from) || LMS.test(email.subject) || (LMS.test(text.slice(0, 600)) && /\bdue\b|deadline|submi|grade|feedback/i.test(text))) return lmsCalls(email, now);
  return examCalls(email, now, calendar);
}
