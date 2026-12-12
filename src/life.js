// Student-life rules for the rule-based (no Claude) mode:
//   - scams aimed at students: fake Student Finance, rent/deposit and job (money mule) emails
//   - real money dates: rent, loan instalments, bills, wages
//   - group projects: who's doing what, and who has gone quiet
// With Claude on, the same tools are used, guided by the system prompt.
import { findDeadline, findDates, findSlot } from "./textdates.js";
import { isoDate, startOfToday, addDays } from "./dates.js";

const addrOf = (from = "") => ((from.match(/<([^>]+)>/) || [, from])[1] || "").trim().toLowerCase();
const OFFICIAL_FINANCE = /(\.gov\.uk|@slc\.co\.uk|\.slc\.co\.uk)$/;

// ---------------------------------------------------------------- scams

export function scamCheck(email) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  const from = addrOf(email.from);
  const flag = (scam_type, note) => [{ tool: "flag_email", input: { email_id: email.id, kind: "suspicious", scam_type, note } }];

  // Fake Student Finance / loan emails from an unofficial address.
  if (/student (finance|loan)|maintenance loan|tuition fee loan|\bslc\b/.test(lower)
    && /bank details|card details|verify|confirm your (details|account|identity)|log ?in|suspend|on hold|update your/.test(lower)
    && !OFFICIAL_FINANCE.test(from)) {
    return flag("student_finance", "Looks like a fake Student Finance email: it isn't from an official address and asks you to confirm details. Student Finance never asks for bank details by email. Check only by typing the official website address yourself.");
  }
  // Rent scams: pay a deposit before viewing, or by untraceable transfer.
  if (/deposit|holding fee|first month'?s rent|rent in advance/.test(lower)
    && /before (the |a |any )?viewing|without (a )?viewing|can'?t (show|do a viewing)|abroad|overseas|keys (by|in the) post|western union|moneygram|gift card|crypto|bitcoin|send (the )?money (today|now)|secure (it|the (room|flat|house)) (today|now)/.test(lower)) {
    return flag("rent", "Possible rent scam: asks for a deposit before you've seen the place, or by an untraceable payment. Never pay before viewing in person and checking the landlord or agent.");
  }
  // Job scams and money mule recruiting.
  if (/(earn|make|paid) £?\s?\d[\d,]*\s*(\+\s*)?(per|a|each|\/)\s*(week|day|hour|transaction)|work from home|easy money|no experience (needed|required)|payment (processing|agent)|personal assistant/.test(lower)
    && /bank account|receive (payments|money|funds)|transfer (the |it )?(money|funds|on)|keep (a |\d+% )|registration fee|pay (for|a fee for) (training|your starter|equipment)|forward (the )?(money|parcels|packages)|reshipping/.test(lower)) {
    return flag("job", "Possible job scam or money mule offer: real jobs never pay you to move money through your bank account or charge you a fee to start. Moving money for others is a crime even if you didn't know.");
  }
  return null;
}

// ---------------------------------------------------------------- money

const money = (s) => Number(String(s).replace(/,/g, ""));

export function moneyCalls(email, now = new Date()) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  const amt = text.match(/£\s?(\d[\d,]*(?:\.\d{2})?)/);
  if (!amt) return null;
  let kind = null;
  let direction = "out";
  if (/maintenance loan|loan (payment|instalment)|instalment|student finance/.test(lower) && /(will be )?paid (in)?to|payment (date|of)|you('ll| will) (get|receive)/.test(lower)) { kind = "loan"; direction = "in"; }
  else if (/\brent\b/.test(lower)) kind = "rent";
  else if (/payslip|wages|pay day|payday|salary|you('ll| will) be paid/.test(lower)) { kind = "wages"; direction = "in"; }
  else if (/bill|direct debit|amount due|payment due|statement|balance due|phone contract|energy|broadband|council tax/.test(lower)) kind = "bill";
  if (!kind) return null;
  const dl = findDeadline(text, now);
  let date = dl?.due?.slice(0, 10);
  if (!date) {
    const first = findDates(text, now).map((d) => d.date).find((d) => d >= startOfToday(now));
    if (first) date = isoDate(first);
  }
  if (!date) return null;
  const amount = money(amt[1]);
  const label = { loan: "Student loan instalment", rent: "Rent", wages: "Wages", bill: "Bill" }[kind];
  const calls = [{ tool: "track_payment", input: { email_id: email.id, title: `${label}: ${email.subject.slice(0, 60)}`, amount, date, direction, kind } }];
  if (direction === "out") {
    const days = Math.round((new Date(`${date}T00:00`) - startOfToday(now)) / 86400000);
    calls.push({ tool: "create_task", input: { email_id: email.id, title: `Pay ${kind === "rent" ? "rent" : "the bill"}: £${amount.toFixed(2).replace(/\.00$/, "")}`, due: date, priority: days <= 3 ? "high" : "medium", category: "Money", details: "Found by simple rules (Claude is off), so check the amount and date." } });
  }
  return calls;
}

// ---------------------------------------------------------------- group projects

const STOP = new Set(["Hi", "Hey", "Dear", "Thanks", "Best", "Cheers", "Deadline", "Due", "Note", "Subject", "From", "To", "Date", "Meeting", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Today", "Tomorrow", "Please", "Also", "Re", "Fwd", "Group", "Team", "Everyone", "All"]);

export function groupCalls(email, now = new Date()) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  if (!/group (project|work|assignment|report|presentation|coursework)|team project|our (project|presentation|report)|who'?s doing what|split (the|up the) (work|tasks)/.test(lower)) return null;

  const members = new Map();
  const add = (name, patch) => {
    const key = name.toLowerCase();
    members.set(key, { name, ...(members.get(key) || {}), ...patch });
  };
  // "Chloe: research", "- Sam - prototype", "Tom (t.lee@uni.ac.uk) – slides", "You: testing write-up"
  for (const line of email.body.split(/\n/)) {
    const m = line.match(/^\s*(?:[-•*]|\d+[.)])?\s*([A-Z][a-z]{1,14}|You|Me)(?:\s*\(([^)]*)\))?\s*[:\-–—]\s*(.{3,90})$/);
    if (!m || STOP.has(m[1])) continue;
    const role = m[3].trim().replace(/[.;]$/, "");
    const mail = (m[2] || "").match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0];
    if (/^(you|me)$/i.test(m[1]) && m[1] === "You") add("You", { role, me: true });
    else add(m[1], { role, ...(mail ? { email: mail } : {}) });
  }
  // "I'll do the slides" from the sender.
  const sender = (email.from || "").replace(/<.*>/, "").trim().split(/\s+/)[0];
  if (members.has("me") && sender) { const me = members.get("me"); members.delete("me"); add(sender, { role: me.role, email: addrOf(email.from) }); }
  // Who has gone quiet?
  const quietRe = /(?:haven'?t|have not|not) heard (?:back )?from ([A-Z][a-z]{1,14})|no (?:reply|response|word) from ([A-Z][a-z]{1,14})|([A-Z][a-z]{1,14}) (?:hasn'?t|has not) (?:replied|responded|been in touch|answered|done|sent)|([A-Z][a-z]{1,14}) (?:has|seems to have) gone quiet/g;
  let q;
  while ((q = quietRe.exec(text))) {
    const name = q[1] || q[2] || q[3] || q[4];
    if (!STOP.has(name)) add(name, { quiet: true });
  }
  // Find addresses mentioned in the email for members without one.
  const addrs = text.match(/[\w.+-]+@[\w.-]+\.\w+/g) || [];
  for (const m of members.values()) {
    if (m.me || m.email) continue;
    const hit = addrs.find((a) => a.toLowerCase().split("@")[0].includes(m.name.toLowerCase()));
    if (hit) m.email = hit;
  }
  if (sender && !members.has(sender.toLowerCase()) && members.size) add(sender, { email: addrOf(email.from), role: "organising" });
  const list = [...members.values()];
  if (list.length < 2) return null;

  const dl = findDeadline(text, now);
  const project = (email.subject.replace(/^(re|fwd?):\s*/gi, "").replace(/[-–—:]\s*who'?s doing what.*$/i, "").trim() || "Group project").slice(0, 80);
  const mine = list.find((m) => m.me);
  const calls = [{ tool: "note_group_project", input: { email_id: email.id, project, ...(dl ? { due: dl.due } : {}), my_role: mine?.role, members: list.filter((m) => !m.me).map(({ name, email: e, role, quiet }) => ({ name, ...(e ? { email: e } : {}), ...(role ? { role } : {}), quiet: Boolean(quiet) })) } }];
  if (mine?.role) calls.push({ tool: "create_task", input: { email_id: email.id, title: `${project}: ${mine.role.replace(/^\w/, (c) => c.toUpperCase())}`.slice(0, 100), due: dl?.due, priority: dl && (new Date(dl.due.slice(0, 10)) - startOfToday(now)) / 86400000 <= 3 ? "high" : "medium", category: "Group project" } });
  for (const m of list.filter((x) => x.quiet && x.email)) {
    calls.push({ tool: "draft_reply", input: { email_id: email.id, to: m.email, subject: `${project}: quick check-in`, body: chaseUp(m.name, project, m.role, dl?.due) } });
  }
  return calls;
}

export function chaseUp(name, project, role, due) {
  const when = due ? ` before the deadline on ${new Date(`${due.slice(0, 10)}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}` : "";
  return `Hi ${name},\n\nHope you're doing OK. Just checking in on ${project}${role ? `: you're down for ${role}` : ""}. Could you let us know how it's going, or if you'd like a hand or want to swap parts? It would be great to pull everything together${when}.\n\nNo worries if things have been busy, just drop a quick reply so we can plan.\n\nThanks,`;
}


// ---------------------------------------------------------------- part-time work

const overlapsAny = (calendar, start, end) => (calendar || []).filter((e) => !e.allDay && e.end && e.start < end && start < e.end && !/^shift\b/i.test(e.title));
const firstName = (from = "") => from.replace(/<.*>/, "").trim().split(/\s+/)[0] || "there";
const niceDay = (d) => new Date(`${d}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

// Shift rotas from work, and genuine job offers or interview invites.
// Scam job emails are caught earlier by scamCheck.
export function jobCalls(email, now = new Date(), calendar = []) {
  const text = `${email.subject}\n${email.body}`;
  const lower = text.toLowerCase();
  const from = addrOf(email.from);
  const employer = (email.from || "").replace(/<.*>/, "").trim() || "work";
  const calls = [];

  if (/\brota\b|your shifts?|shifts? (for|next|this) week|work schedule|you('re| are) (working|on shift|rostered)|schedule for (next|this) week/.test(lower)) {
    const seen = new Set();
    for (const line of email.body.split(/\n/)) {
      if (!/\d/.test(line)) continue;
      const slot = findSlot(line, now);
      if (!slot || !slot.end || slot.end <= slot.start) continue;
      const start = `${slot.date}T${slot.start}`;
      const end = `${slot.date}T${slot.end}`;
      if (seen.has(start)) continue;
      seen.add(start);
      const clashes = overlapsAny(calendar, start, end);
      calls.push({ tool: "check_calendar", input: { start, end } });
      calls.push({ tool: "create_calendar_event", input: { email_id: email.id, title: `Shift: ${employer}`.slice(0, 100), start, end, notes: clashes.length ? `Clashes with ${clashes.map((c) => c.title).join(", ")}.` : "Work shift (found by simple rules)." } });
      if (clashes.length) {
        calls.push({ tool: "create_task", input: { email_id: email.id, title: `Swap your ${niceDay(slot.date).split(" ")[0]} shift: it clashes with ${clashes[0].title}`.slice(0, 110), due: isoDate(addDays(new Date(`${slot.date}T00:00`), -1)) < isoDate(startOfToday(now)) ? isoDate(startOfToday(now)) : isoDate(addDays(new Date(`${slot.date}T00:00`), -1)), priority: "high", category: "Job" } });
        if (from.includes("@") && !/no-?reply/.test(from)) {
          calls.push({ tool: "draft_reply", input: { email_id: email.id, to: from, subject: `Re: ${email.subject}`.slice(0, 120), body: `Hi ${firstName(email.from)},\n\nThanks for the rota. I have ${clashes[0].title} on ${niceDay(slot.date)} (${clashes[0].start.slice(11, 16)}-${clashes[0].end.slice(11, 16)}), which clashes with my ${slot.start}-${slot.end} shift. Could I swap it or start later that day? I'm happy to pick up another shift that week.\n\nThanks,` } });
        }
      }
    }
    if (calls.length) return calls;
  }

  if (/interview|we('d| would) like to offer you|offer you (the|a) (role|position|job)|job offer|trial shift|successful in your application/.test(lower) && /role|position|job|shift|assistant|vacancy|application/.test(lower)) {
    const slot = findSlot(text, now);
    const what = /interview/.test(lower) ? "interview" : /trial shift/.test(lower) ? "trial shift" : "job offer";
    if (slot && slot.start) {
      const start = `${slot.date}T${slot.start}`;
      const end = slot.end && slot.end > slot.start ? `${slot.date}T${slot.end}` : `${slot.date}T${String(Math.min(Number(slot.start.slice(0, 2)) + 1, 23)).padStart(2, "0")}${slot.start.slice(2)}`;
      const clashes = overlapsAny(calendar, start, end);
      calls.push({ tool: "check_calendar", input: { start, end } });
      calls.push({ tool: "create_calendar_event", input: { email_id: email.id, title: `${clashes.length ? "TENTATIVE: " : ""}${what === "interview" ? "Interview" : what === "trial shift" ? "Trial shift" : "Job"}: ${employer}`.slice(0, 100), start, end, notes: clashes.length ? `Clashes with ${clashes.map((c) => c.title).join(", ")}.` : "" } });
    }
    const dl = findDeadline(text, now);
    calls.push({ tool: "create_task", input: { email_id: email.id, title: `Reply to ${employer} about the ${what}`.slice(0, 110), due: dl?.due?.slice(0, 10) || isoDate(addDays(startOfToday(now), 2)), priority: "high", category: "Job", details: what === "job offer" ? "Check the hours fit around your timetable before you accept." : "Confirm you can make it, or ask for another time." } });
    return calls;
  }
  return null;
}
