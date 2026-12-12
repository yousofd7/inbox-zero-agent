// Study, Work and money, and Home (Today): the student features that big assistants don't do.
//   1. Study planner: study sessions in the free gaps before each deadline
//   2. "Am I falling behind?" weekly score
//   3. Group projects: who's doing what, and a kind check-in for quiet teammates
//   4. Money and scam radar: rent, loan and bill dates, and student scams
//   5. Wellbeing check when the week is overloaded
//   6. Exam season mode: mutes non-urgent things during exams
// Everything here is worked out in the browser from the board, so it works
// the same with Claude on or off.
import { icon } from "/icons.js";
import { go } from "/nav.js";

let C = null; // helpers from app.js
export function setupWeek(ctx) { C = ctx; }

// ------------------------------------------------------------------ dates

const pad = (n) => String(n).padStart(2, "0");
const parseLocal = (s) => { const [d, t = "00:00"] = s.split("T"); const [y, m, dd] = d.split("-").map(Number); const [h, mi] = t.split(":").map(Number); return new Date(y, m - 1, dd, h || 0, mi || 0); };
const fmtLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayISO = (d) => fmtLocal(d).slice(0, 10);
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const daysUntil = (iso) => Math.round((startOfDay(parseLocal(iso)) - startOfDay(new Date())) / 86400000);
const nice = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => parseLocal(iso).toLocaleDateString("en-GB", opts);
const monday = (d = new Date()) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const gbp = (n) => `£${Number(n).toLocaleString("en-GB", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

const live = (t) => t.status !== "rejected";
const open = (t) => live(t) && !t.done;
const isOverdue = (t, now = new Date()) => open(t) && t.due && (t.due.includes("T") ? parseLocal(t.due) < now : t.due < dayISO(now));

// ------------------------------------------------------------------ exam season mode

export function examSettings() { return C?.state.user?.settings?.exam || { on: false, until: "" }; }
export function examActive() {
  const ex = examSettings();
  return Boolean(ex.on) && (!ex.until || dayISO(new Date()) <= ex.until);
}
// What stays visible in exam season mode.
export function isUrgent(t) {
  if (t.priority === "high" || /exam|revis/i.test(`${t.category} ${t.title}`)) return true;
  return Boolean(t.due) && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 3;
}
function examEvents() {
  return C.state.events.filter((e) => live(e) && /^(exam\b|exam:)|\bexam\b/i.test(e.title) && !/^study:/i.test(e.title) && daysUntil(e.start) >= 0)
    .sort((a, b) => a.start.localeCompare(b.start));
}
async function setExam(on, until = "") {
  try {
    const res = await fetch("/api/me/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ exam: { on, until } }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Couldn't save");
    C.state.user = data;
  } catch (err) {
    // Not signed in or offline: keep it for this visit.
    C.state.user = { ...(C.state.user || {}), settings: { ...(C.state.user?.settings || {}), exam: { on, until } } };
  }
  C.toast(on ? "Exam season mode on: non-urgent things are muted" : "Exam season mode off");
  C.renderAll();
}

// ------------------------------------------------------------------ study planner

const STUDY = /exam|essay|report|revis|presentation|dissertation|assignment|coursework|project|lab write|portfolio|write the|write-?up|section/i;
const NOT_STUDY = /\bform\b|^(book|reply|send|tell|ask|check|pay|return|renew|rebook|fill in)\b/i;
function defaultHours(t) {
  const s = `${t.category} ${t.title}`;
  if (/dissertation/i.test(s)) return 12;
  if (/essay|report|write-?up|portfolio/i.test(s)) return 8;
  if (/exam|revis/i.test(s)) return 6;
  if (/presentation|group/i.test(s)) return 4;
  return 3;
}
function planCandidates() {
  return C.state.tasks.filter((t) => open(t) && t.due && daysUntil(t.due) >= 2 && STUDY.test(t.title) && !NOT_STUDY.test(t.title))
    .sort((a, b) => a.due.localeCompare(b.due));
}
const hoursFor = (t) => C.state.plan?.[t.id] ?? defaultHours(t);

function busyList() {
  const s = C.state;
  return [
    ...s.existingCalendar, ...(s.timetable || []).filter((e) => !e.allDay),
    ...s.events.filter((e) => live(e)),
  ].filter((e) => e.start && e.end).map((e) => ({ a: parseLocal(e.start), b: parseLocal(e.end) }));
}

// Free study slots before the deadline, spread out over the days available.
function planSessions(task, hours, busy) {
  const len = hours >= 3 ? 90 : 60;
  const n = Math.max(1, Math.ceil((hours * 60) / len));
  const now = new Date();
  const first = startOfDay(addDays(now, now.getHours() >= 17 ? 1 : 0));
  const due = parseLocal(task.due);
  const lastDay = startOfDay(due.getHours() >= 12 ? due : addDays(due, -1));
  const days = [];
  for (let d = new Date(first); d <= lastDay && days.length < 60; d = addDays(d, 1)) days.push(new Date(d));
  if (!days.length) return [];
  const perDay = Math.ceil(n / days.length);
  // Spread: pick evenly spaced days, finishing the day before the deadline.
  const order = [];
  if (n <= days.length) for (let i = 0; i < n; i++) order.push(days[Math.round(((i + 1) * days.length) / n) - 1]);
  else for (const d of days) for (let k = 0; k < perDay; k++) order.push(d);
  const out = [];
  const clash = (a, b) => busy.some((x) => a < new Date(x.b.getTime() + 15 * 60000) && x.a < new Date(b.getTime() + 15 * 60000));
  for (const day of order) {
    if (out.length >= n) break;
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const from = new Date(day); from.setHours(weekend ? 10 : 9, 0, 0, 0);
    const to = new Date(day); to.setHours(weekend ? 18 : 21, 0, 0, 0);
    if (dayISO(day) === dayISO(now)) { const soon = new Date(now.getTime() + 30 * 60000); soon.setMinutes(soon.getMinutes() < 30 ? 30 : 60, 0, 0); if (soon > from) from.setTime(soon.getTime()); }
    if (dayISO(day) === dayISO(due)) to.setTime(Math.min(to.getTime(), due.getTime() - 60 * 60000));
    for (let a = new Date(from); a.getTime() + len * 60000 <= to.getTime(); a = new Date(a.getTime() + 30 * 60000)) {
      const b = new Date(a.getTime() + len * 60000);
      if (!clash(a, b)) { out.push({ start: fmtLocal(a), end: fmtLocal(b) }); busy.push({ a, b }); break; }
    }
  }
  return out;
}

function plannedFor(t) { return C.state.events.filter((e) => e.study && e.plan_for === t.id && live(e)); }

function plannerHTML() {
  const list = planCandidates();
  if (!list.length) return `<p class="muted">When you have coursework, exams or a group project coming up (at least two days away), I'll suggest study sessions in the free gaps of your timetable.</p>`;
  const busy = busyList();
  return list.slice(0, 8).map((t) => {
    const planned = plannedFor(t);
    const h = hoursFor(t);
    const sessions = planned.length ? planned : planSessions(t, h, busy);
    const days = Math.max(1, daysUntil(t.due));
    const perWeek = Math.round((h / Math.max(1, days / 7)) * 2) / 2;
    const until = nice(t.due, { weekday: "long", day: "numeric", month: "long" });
    const headline = days <= 7 ? `${h} hours before ${until}` : `About ${perWeek} hours a week until ${until}`;
    return `<div class="wk-plan" data-plan="${t.id}">
      <div class="wk-plan-head"><b>${C.esc(t.title)}</b><span class="chip">${daysUntil(t.due)} days left</span></div>
      <div class="wk-plan-sub">${icon("book", 13)} ${C.esc(headline)}
        ${planned.length ? "" : `<span class="wk-hours"><button type="button" class="mini" data-hours="-1" aria-label="Less study time">−</button>${h} h<button type="button" class="mini" data-hours="1" aria-label="More study time">+</button></span>`}</div>
      ${sessions.length ? `<ul class="wk-sessions">${sessions.map((s) => `<li>${C.esc(nice(s.start))} <b>${s.start.slice(11, 16)}–${s.end.slice(11, 16)}</b></li>`).join("")}</ul>` : `<p class="muted">No free gaps left before the deadline. Try fewer hours, or look at your evenings.</p>`}
      ${sessions.length < Math.ceil((h * 60) / (h >= 3 ? 90 : 60)) && !planned.length && sessions.length ? `<p class="muted small-note">Only found ${sessions.length} free slot${sessions.length === 1 ? "" : "s"} before the deadline.</p>` : ""}
      <div class="wk-actions">${planned.length
        ? `<span class="approved-badge">${icon("check", 12)} In your calendar</span><button type="button" class="src" data-unplan="${t.id}">remove sessions</button>`
        : sessions.length ? `<button type="button" class="small primary" data-addplan="${t.id}">${icon("plus", 13)} Add ${sessions.length} session${sessions.length === 1 ? "" : "s"} to my calendar</button>` : ""}</div>
    </div>`;
  }).join("");
}

function addPlan(t) {
  const sessions = planSessions(t, hoursFor(t), busyList());
  sessions.forEach((s, i) => C.state.events.push({
    id: `s${Date.now().toString(36)}${i}`, email_id: t.email_id, title: `Study: ${t.title}`.slice(0, 110), start: s.start, end: s.end,
    notes: `Study session planned for "${t.title}" (due ${nice(t.due)}).`, status: "approved", study: true, plan_for: t.id,
  }));
  C.toast(`${sessions.length} study session${sessions.length === 1 ? "" : "s"} added. Use the Google or Outlook buttons on the Calendar page to copy them.`);
  C.renderAll();
}

// ------------------------------------------------------------------ "Am I falling behind?"

function weekKey(d = new Date()) { return dayISO(monday(d)); }
function scoreNow() {
  const now = new Date();
  const mon = monday(now);
  const sun = addDays(mon, 7);
  const inWeek = (iso) => iso && parseLocal(iso) >= mon && parseLocal(iso) < sun;
  const tasks = C.state.tasks.filter(live);
  const done = tasks.filter((t) => t.done && ((t.doneAt && t.doneAt >= mon.getTime()) || inWeek(t.due)));
  const late = tasks.filter((t) => isOverdue(t, now));
  const comingUp = tasks.filter((t) => t.due && !t.done && !isOverdue(t, now) && daysUntil(t.due) <= 7);
  const total = done.length + comingUp.length + late.length;
  const level = late.length >= 3 ? "behind" : late.length >= 1 ? "bit" : "ok";
  return { done, late, comingUp, total, level };
}

function scoreHTML() {
  const s = scoreNow();
  C.state.weeks = { ...(C.state.weeks || {}), [weekKey()]: { done: s.done.length, due: s.comingUp.length, late: s.late.length } };
  const labels = { ok: "On track", bit: "A little behind", behind: "Falling behind" };
  const nudges = {
    ok: s.comingUp.length ? `Nice work. ${s.comingUp.length} thing${s.comingUp.length === 1 ? " is" : "s are"} due in the next 7 days, so keep going at a steady pace.` : "Nothing overdue and nothing due in the next 7 days. Enjoy it!",
    bit: `${s.late.length} thing${s.late.length === 1 ? " is" : "s are"} overdue. Start with the smallest one today. If something needs more time, it's fine to ask for it.`,
    behind: `${s.late.length} things are overdue. That happens to lots of students. Pick one thing to finish today, ask for extensions where you can, and talk to someone if it's getting heavy (see "Feeling the pressure?" below).`,
  };
  const pct = s.total ? Math.round((s.done.length / s.total) * 100) : 100;
  const hist = Object.entries(C.state.weeks).sort(([a], [b]) => a.localeCompare(b)).slice(-4);
  return `<div class="wk-score ${s.level}">
    <div class="wk-ring" style="--p:${pct}"><span>${pct}%</span></div>
    <div><div class="wk-level">${labels[s.level]}</div><p>${C.esc(nudges[s.level])}</p>
      <div class="wk-counts"><span class="c-done">${icon("check", 12)} ${s.done.length} done</span><span class="c-up">${icon("clock", 12)} ${s.comingUp.length} coming up</span><span class="c-late">${icon("alert", 12)} ${s.late.length} overdue</span></div>
      ${s.late.length ? `<ul class="wk-late">${s.late.slice(0, 4).map((t) => `<li>${C.esc(t.title)} <span class="muted">(${C.esc(C.friendlyDate(t.due))})</span></li>`).join("")}</ul>` : ""}
    </div></div>
    ${hist.length > 1 ? `<div class="wk-hist" aria-label="Last weeks">${hist.map(([k, v]) => { const tot = v.done + v.due + v.late || 1; return `<div class="wk-bar" title="Week of ${nice(k)}: ${v.done} done, ${v.late} overdue"><i style="height:${Math.round((v.done / tot) * 100)}%"></i><span>${nice(k, { day: "numeric", month: "short" })}</span></div>`; }).join("")}</div>` : ""}`;
}

// ------------------------------------------------------------------ wellbeing

function load() {
  const now = new Date();
  const next7 = C.state.tasks.filter((t) => open(t) && t.due && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 7);
  const high3 = next7.filter((t) => t.priority === "high" && daysUntil(t.due) <= 3);
  const late = C.state.tasks.filter((t) => isOverdue(t, now));
  const exams = examEvents().filter((e) => daysUntil(e.start) <= 7);
  const overloaded = next7.length >= 6 || high3.length >= 3 || late.length >= 3 || (exams.length >= 2 && next7.length >= 3);
  return { next7, high3, late, exams, overloaded };
}

const SUPPORT = [
  { name: "Student Space", what: "free support for students, by text, phone or online", url: "https://studentspace.org.uk" },
  { name: "Samaritans", what: "call 116 123, free, any time, day or night", url: "https://www.samaritans.org" },
  { name: "Shout", what: "text SHOUT to 85258, free, 24/7", url: "https://giveusashout.org" },
];

function supportHTML() {
  const uni = C.state.user?.settings?.supportUrl;
  return `<ul class="wk-support">
    <li>${icon("heart", 13)} <b>Your uni's Student Support or Wellbeing team</b>: ${uni ? `<a href="${C.esc(uni)}" target="_blank" rel="noopener">open their page</a>` : `<span class="muted">add the link to your uni's support page:</span> <span class="wk-inline"><input type="url" id="supportUrl" placeholder="https://…" /><button type="button" class="small" data-save-support>Save</button></span>`}</li>
    ${SUPPORT.map((s) => `<li>${icon("heart", 13)} <a href="${s.url}" target="_blank" rel="noopener"><b>${s.name}</b></a>: ${s.what}</li>`).join("")}
  </ul>
  <p class="muted small-note">These are UK services. If you're ever in danger, call 999.</p>`;
}

function extensionTargets() {
  return C.state.tasks.filter((t) => open(t) && t.due && daysUntil(t.due) >= 0 && daysUntil(t.due) <= 10 && /submit|essay|report|assignment|coursework|dissertation|portfolio/i.test(t.title) && !NOT_STUDY.test(t.title));
}

function wellbeingHTML(l) {
  if (!l.overloaded) return "";
  const ext = extensionTargets();
  const bits = [`${l.next7.length} deadline${l.next7.length === 1 ? "" : "s"} in the next 7 days`];
  if (l.high3.length) bits.push(`${l.high3.length} urgent in the next 3 days`);
  if (l.late.length) bits.push(`${l.late.length} overdue`);
  if (l.exams.length) bits.push(`${l.exams.length} exam${l.exams.length === 1 ? "" : "s"}`);
  return `<section class="wk-card wk-wellbeing" id="wk-wellbeing">
    <h3>${icon("heart", 16)} Feeling the pressure?</h3>
    <p>This week looks heavy: ${C.esc(bits.join(", "))}. That's a lot. A few things that help:</p>
    <ul class="wk-tips"><li>Do the most urgent thing first, then take a real break.</li><li>If you're ill or something's going on, you can usually ask for an <b>extension</b>. Most unis also have an "extenuating" or "mitigating circumstances" form.</li><li>Talking to someone early makes a difference.</li></ul>
    ${ext.length ? `<div class="wk-ext"><b>Ask for more time</b>${ext.slice(0, 4).map((t) => `<div class="wk-ext-row"><span>${C.esc(t.title)} <span class="muted">(${C.esc(C.friendlyDate(t.due))})</span></span>${C.state.drafts.some((d) => d.ext_for === t.id) ? `<button type="button" class="src" data-goto-replies>drafted, see Replies</button>` : `<button type="button" class="small" data-ext="${t.id}">${icon("mail", 13)} Draft extension request</button>`}</div>`).join("")}</div>` : ""}
    <details class="wk-support-inline"><summary>${icon("heart", 14)} Support you can talk to</summary>${supportHTML()}</details>
  </section>`;
}

function draftExtension(t) {
  const e = C.emailLookup(t.email_id);
  const addr = ((e?.from || "").match(/<([^>]+)>/) || [, e?.from || ""])[1] || "";
  const person = addr && !/no-?reply|do-?not-?reply|moodle|blackboard|canvas|turnitin/i.test(addr);
  const first = person ? (e.from.replace(/<.*>/, "").trim().replace(/^(dr|prof|professor|mr|mrs|ms)\.?\s+/i, "") || "") : "";
  const title = t.title.replace(/^(submit|write|finish)\s+/i, "");
  const name = C.state.user?.name ? `\n${C.state.user.name.split(" ")[0]}` : "";
  C.state.drafts.push({
    id: `x${Date.now().toString(36)}`, email_id: t.email_id, ext_for: t.id, sent: false,
    to: person ? addr : "",
    subject: `Extension request: ${title}`.slice(0, 120),
    body: `Dear ${person && e.from.match(/^(dr|prof)/i) ? e.from.replace(/<.*>/, "").trim() : first || "module leader"},\n\nI'm writing to ask whether I could have a short extension for ${title}, which is due ${nice(t.due, { weekday: "long", day: "numeric", month: "long" })}.\n\n[Say briefly why, for example illness, a family situation, or several deadlines and exams in the same week.]\n\nWould an extra [number] days be possible? I'm happy to fill in an extenuating circumstances form or send evidence if needed.\n\nThank you for your understanding.\n\nBest wishes,${name}`,
  });
  C.toast(person ? "Extension request drafted. Check it in Replies and add your reason." : "Extension request drafted. Add your module leader's email address in Replies.");
  C.renderAll();
}

// ------------------------------------------------------------------ group projects

export function chaseUpText(m, g) {
  const when = g.due ? ` before the deadline on ${nice(g.due, { weekday: "long", day: "numeric", month: "long" })}` : "";
  return `Hi ${m.name},\n\nHope you're doing OK. Just checking in on ${g.project}${m.role ? `: you're down for ${m.role}` : ""}. Could you let us know how it's going, or if you'd like a hand or want to swap parts? It would be great to pull everything together${when}.\n\nNo worries if things have been busy, just drop a quick reply so we can plan.\n\nThanks,`;
}

function groupsHTML() {
  const gs = C.state.groups || [];
  if (!gs.length) return `<p class="muted">When an email splits up group work, it shows here: who's doing what, the deadline, and anyone who's gone quiet, with a kind check-in ready to send.</p>`;
  return gs.map((g, gi) => {
    const quiet = g.members.filter((m) => m.quiet).length;
    return `<div class="wk-group">
      <div class="wk-plan-head"><b>${C.esc(g.project)}</b>${g.due ? `<span class="chip">due ${C.esc(nice(g.due))}${g.due.includes("T") ? ` ${g.due.slice(11, 16)}` : ""}</span>` : ""}</div>
      ${g.my_role ? `<div class="wk-me">${icon("user", 13)} Your part: <b>${C.esc(g.my_role)}</b></div>` : ""}
      <div class="wk-members">${g.members.map((m, mi) => {
        const drafted = m.email && C.state.drafts.some((d) => d.to === m.email && !d.sent);
        const act = !m.quiet ? "" : drafted ? `<button type="button" class="src" data-goto-replies>check-in drafted</button>`
          : m.email ? `<button type="button" class="small" data-chase="${gi}:${mi}">${icon("mail", 12)} Draft a check-in</button>`
          : `<button type="button" class="small" data-copychase="${gi}:${mi}">${icon("copy", 12)} Copy a check-in</button>`;
        return `<div class="wk-member ${m.quiet ? "quiet" : ""}">
          <div class="wk-member-top"><b>${C.esc(m.name)}</b>${m.quiet ? `<span class="wk-quiet">No reply yet</span>` : `<span class="wk-okay">${icon("check", 11)} in touch</span>`}</div>
          ${m.role ? `<div>${C.esc(m.role)}</div>` : ""}${m.email ? `<div class="muted">${C.esc(m.email)}</div>` : ""}
          ${m.quiet ? `<div class="wk-act">${act}<button type="button" class="src" data-heard="${gi}:${mi}">I've heard from them</button></div>` : ""}</div>`;
      }).join("")}</div>
      ${quiet ? "" : `<p class="muted small-note">Everyone's been in touch.</p>`}
    </div>`;
  }).join("");
}

// ------------------------------------------------------------------ money and scams

const SCAM_LABEL = { student_finance: "Fake Student Finance", rent: "Rent scam", job: "Job scam / money mule", other: "Scam" };

function moneyHTML() {
  const pays = (C.state.payments || []).filter((p) => daysUntil(p.date) >= -1 && daysUntil(p.date) <= 60).sort((a, b) => a.date.localeCompare(b.date));
  const out30 = pays.filter((p) => p.direction === "out" && daysUntil(p.date) <= 30).reduce((n, p) => n + p.amount, 0);
  const in30 = pays.filter((p) => p.direction === "in" && daysUntil(p.date) <= 30).reduce((n, p) => n + p.amount, 0);
  const scams = C.state.flags.filter((f) => f.kind === "suspicious");
  return `${pays.length ? `<div class="wk-money-sum"><span class="in">In next 30 days: <b>${gbp(in30)}</b></span><span class="out">Out: <b>${gbp(out30)}</b></span></div>
    <ul class="wk-pays">${pays.map((p) => `<li class="${p.direction}"><span class="wk-amt">${p.direction === "in" ? "+" : "−"}${gbp(p.amount)}</span><span>${C.esc(p.title)}<div class="muted">${C.esc(nice(p.date, { weekday: "long", day: "numeric", month: "long" }))} · ${daysUntil(p.date) <= 0 ? "today" : `in ${daysUntil(p.date)} day${daysUntil(p.date) === 1 ? "" : "s"}`}</div></span><span class="cal-links">${C.calendarLinks({ title: `${p.direction === "in" ? "Money in" : "Pay"}: ${p.title} (${gbp(p.amount)})`, due: p.date })}</span></li>`).join("")}</ul>`
    : `<p class="muted">Rent, student loan instalments, bills and wages from your emails show here, with their dates.</p>`}
    <h4>${icon("shield", 14)} Scam radar</h4>
    ${scams.length ? `<ul class="wk-scams">${scams.map((f) => `<li><span class="wk-scam-type">${C.esc(SCAM_LABEL[f.scam_type] || "Suspicious")}</span> <b>${C.esc(C.emailSubject(f.email_id))}</b><div class="muted">${C.esc(f.note)}</div><button type="button" class="src" data-src="${C.esc(f.email_id)}">view email</button></li>`).join("")}</ul>` : `<p class="muted">No scams spotted in this batch.</p>`}
    <details class="wk-rules"><summary>Three rules that stop most student scams</summary><ul>
      <li>Student Finance never asks for your bank details or password by email or text. Check by typing the official website address yourself.</li>
      <li>Never pay a deposit or rent before you've seen the place in person, and never by gift card, crypto or money transfer.</li>
      <li>A "job" that pays you to receive and send money through your account is money laundering (a money mule), and it's a crime.</li></ul></details>`;
}

// ------------------------------------------------------------------ the tab

function examHTML() {
  const ex = examSettings();
  const exams = examEvents();
  const active = examActive();
  if (active) {
    const muted = C.state.tasks.filter((t) => open(t) && !isUrgent(t)).length;
    return `<section class="wk-card wk-exam on"><div><h3>${icon("mute", 16)} Exam season mode is on</h3>
      <p>${muted} non-urgent thing${muted === 1 ? " is" : "s are"} hidden from your to-do list${ex.until ? ` until ${C.esc(nice(ex.until, { weekday: "long", day: "numeric", month: "long" }))}` : ""}. Your morning summary is just the essentials. Good luck!</p></div>
      <button type="button" class="small" data-exam="off">Turn off</button></section>`;
  }
  const next = exams[0];
  const last = exams[exams.length - 1];
  const until = last ? dayISO(parseLocal(last.start)) : "";
  if (next && daysUntil(next.start) <= 28) {
    return `<section class="wk-card wk-exam"><div><h3>${icon("book", 16)} Exams start ${C.esc(nice(next.start, { weekday: "long", day: "numeric", month: "long" }))}</h3>
      <p>That's in ${daysUntil(next.start)} day${daysUntil(next.start) === 1 ? "" : "s"}. Exam season mode hides non-urgent emails and tasks and sends you one short summary instead${until ? `, until your last exam on ${C.esc(nice(until))}` : ""}.</p></div>
      <button type="button" class="small primary" data-exam="on" data-until="${until}">Turn on exam mode</button></section>`;
  }
  return `<section class="wk-card wk-exam quiet"><div><h3>${icon("mute", 16)} Exam season mode</h3><p class="muted">Hides non-urgent emails and tasks during exams and keeps your morning summary short.</p></div>
    <button type="button" class="small" data-exam="on" data-until="">Turn on</button></section>`;
}

export function weekAlert() {
  if (!C) return "";
  const l = load();
  return l.overloaded || l.late.length ? "!" : "";
}

function card(title, ic, body, cls = "") { return `<section class="wk-card ${cls}"><h3>${icon(ic, 16)} ${title}</h3>${body}</section>`; }

export function renderStudy() {
  const el = document.getElementById("tab-study");
  if (!el || !C) return;
  el.innerHTML = `${examHTML()}
    ${card("Study planner", "book", `<p class="muted small-note">Study sessions placed in the free gaps of your calendar${C.state.timetable?.length ? " and timetable" : ""}, spread out before each deadline.</p>${plannerHTML()}`)}
    ${card("Group projects", "users", groupsHTML())}`;
  wire(el);
}

// ------------------------------------------------------------------ part-time work

const isShift = (e) => /^shift\b|\bshift at\b/i.test(e.title || "");
function allTimed() {
  const s = C.state;
  return [
    ...s.existingCalendar, ...(s.timetable || []).filter((e) => !e.allDay),
    ...s.events.filter((e) => live(e)),
  ].filter((e) => e.start && e.end);
}
function shiftList() {
  return allTimed().filter((e) => isShift(e) && daysUntil(e.start) >= 0 && daysUntil(e.start) <= 21).sort((a, b) => a.start.localeCompare(b.start));
}
const hoursOf = (e) => Math.max(0, (parseLocal(e.end) - parseLocal(e.start)) / 3600000);
function clashesOf(sh) {
  return allTimed().filter((o) => o !== sh && !isShift(o) && !/^study:/i.test(o.title) && o.start < sh.end && sh.start < o.end);
}
function jobLeads() {
  const s = C.state;
  const evs = s.events.filter((e) => live(e) && /^(tentative:\s*)?(interview|trial shift|job)\b/i.test(e.title) && daysUntil(e.start) >= 0);
  const tasks = s.tasks.filter((t) => open(t) && /job/i.test(t.category || "") && /interview|offer|trial|apply|application|cover/i.test(t.title));
  return { evs, tasks };
}

function workHTML() {
  const w = C.state.work || {};
  const shifts = shiftList();
  const mon = monday();
  const weeks = [0, 1, 2].map((i) => {
    const a = addDays(mon, i * 7), b = addDays(mon, i * 7 + 7);
    const list = shifts.filter((e) => parseLocal(e.start) >= a && parseLocal(e.start) < b);
    return { a, list, hours: list.reduce((n, e) => n + hoursOf(e), 0) };
  }).filter((x, i) => i < 2 || x.list.length);
  const clashes = shifts.map((sh) => ({ sh, with: clashesOf(sh) })).filter((x) => x.with.length);
  const leads = jobLeads();
  const rate = Number(w.rate) || 0;
  const fmtH = (h) => `${Math.round(h * 10) / 10} h`;
  return `
    ${clashes.length ? `<div class="wk-clashes">${clashes.map(({ sh, with: o }) => {
      const drafted = C.state.drafts.some((d) => !d.sent && d.swap_for === sh.start);
      return `<div class="wk-clash">${icon("alert", 14)} <span><b>${C.esc(nice(sh.start, { weekday: "long", day: "numeric", month: "short" }))} ${sh.start.slice(11, 16)}–${sh.end.slice(11, 16)}</b>: your shift clashes with <b>${C.esc(o.map((x) => x.title).join(", "))}</b>.</span>
        ${drafted ? `<button type="button" class="src" data-goto-replies>swap request drafted</button>` : `<button type="button" class="small" data-swap="${C.esc(sh.start)}">${icon("mail", 12)} Ask to swap</button>`}</div>`;
    }).join("")}</div>` : ""}
    <div class="wk-weeks">${weeks.map((x, i) => {
      const over = w.visa && x.hours > 20;
      return `<div class="wk-week ${over ? "over" : ""}"><div class="wk-week-head"><b>${i === 0 ? "This week" : i === 1 ? "Next week" : `Week of ${nice(dayISO(x.a), { day: "numeric", month: "short" })}`}</b><span>${fmtH(x.hours)}${rate ? ` · about ${gbp(Math.round(x.hours * rate * 100) / 100)}` : ""}</span></div>
        ${x.list.length ? `<ul class="wk-shifts">${x.list.map((e) => `<li class="${clashesOf(e).length ? "clash" : ""}"><span>${C.esc(nice(e.start))}</span><b>${e.start.slice(11, 16)}–${e.end.slice(11, 16)}</b><span class="muted">${C.esc(e.title.replace(/^shift:?\s*/i, "").replace(/^shift at\s*/i, ""))}${e.status === "proposed" ? " · not approved yet" : ""}</span></li>`).join("")}</ul>` : `<p class="muted">No shifts.</p>`}
        ${over ? `<p class="wk-warn">${icon("alert", 13)} Over 20 hours. On a Student visa, term-time work is usually limited to 20 hours a week. Check with your uni's international student team.</p>` : ""}</div>`;
    }).join("")}</div>
    ${!shifts.length ? `<p class="muted">When your manager emails a rota, your shifts appear here and in your calendar, and I'll warn you if one clashes with a lecture or exam.</p>` : ""}
    <div class="wk-workset">
      <label>Hourly pay <span class="wk-inline-pay">£<input type="number" min="0" step="0.01" id="workRate" value="${rate || ""}" placeholder="12.21" /></span></label>
      <label class="switch"><input type="checkbox" id="workVisa" ${w.visa ? "checked" : ""}/> <span>I'm on a Student visa (warn me over 20 hours a week)</span></label>
    </div>
    ${leads.evs.length || leads.tasks.length ? `<h4>${icon("user", 14)} Jobs and interviews</h4><ul class="wk-leads">
      ${leads.evs.map((e) => `<li>${icon("calendar", 13)} <b>${C.esc(e.title.replace(/^tentative:\s*/i, ""))}</b> · ${C.esc(nice(e.start, { weekday: "long", day: "numeric", month: "short" }))} ${e.start.slice(11, 16)}${e.location ? ` · ${C.esc(e.location)}` : ""}${clashesOf(e).length ? ` <span class="wk-quiet">clashes with ${C.esc(clashesOf(e)[0].title)}</span>` : ""}</li>`).join("")}
      ${leads.tasks.map((t) => `<li>${icon("check", 13)} ${C.esc(t.title)} <span class="muted">(${C.esc(C.friendlyDate(t.due))})</span></li>`).join("")}</ul>` : ""}
    <p class="muted small-note">Need to ask for time off for exams, or to swap a shift? <button type="button" class="src" data-writer="time_off">Write it for me</button></p>`;
}

function draftSwap(start) {
  const sh = shiftList().find((e) => e.start === start);
  if (!sh) return;
  const o = clashesOf(sh)[0];
  const src = sh.email_id ? C.emailLookup(sh.email_id) : null;
  const addr = ((src?.from || "").match(/<([^>]+)>/) || [])[1] || "";
  const name = (src?.from || "").replace(/<.*>/, "").replace(/\s+at\s+.*$/i, "").trim().split(/\s+/)[0] || "";
  C.state.drafts.push({
    id: `x${Date.now().toString(36)}s`, email_id: sh.email_id || "", swap_for: sh.start, sent: false, to: addr,
    subject: `Shift swap on ${nice(sh.start, { weekday: "long", day: "numeric", month: "long" })}`,
    body: `Hi ${name || "[manager's name]"},

I'm down for ${sh.start.slice(11, 16)}-${sh.end.slice(11, 16)} on ${nice(sh.start, { weekday: "long", day: "numeric", month: "long" })}, but it clashes with ${o ? `${o.title} (${o.start.slice(11, 16)}-${o.end.slice(11, 16)})` : "a lecture"}. Could I swap it with someone, or start later that day?

I'm happy to pick up another shift that week to make up for it.

Thanks,${C.state.user?.name ? `
${C.state.user.name.split(" ")[0]}` : ""}`,
  });
  C.toast(addr ? "Swap request drafted. It's in Replies." : "Swap request drafted. Add your manager's email in Replies.");
  C.renderAll();
}

export function renderMoney() {
  const el = document.getElementById("tab-money");
  if (!el || !C) return;
  el.innerHTML = `${card("Part-time work", "clock", workHTML(), "wk-work")}
    ${card("Money and scam radar", "wallet", moneyHTML())}
    <details class="wk-card wk-support-mini"><summary>${icon("heart", 14)} Money worries? Who can help</summary>
      <ul class="wk-support"><li>${icon("heart", 13)} Your uni's Student Support or Money Advice team, and the hardship fund</li><li>${icon("heart", 13)} <a href="https://www.citizensadvice.org.uk" target="_blank" rel="noopener"><b>Citizens Advice</b></a>: free help with money, rent and scams</li><li>${icon("heart", 13)} Lost money to a scam? Call your bank straight away. Citizens Advice can tell you how to report it.</li></ul></details>`;
  wire(el);
}

// ------------------------------------------------------------------ home (today)

function todayItems() {
  const s = C.state;
  const today = dayISO(new Date());
  const evs = [
    ...s.existingCalendar.map((e) => ({ ...e, kind: "class" })),
    ...(s.timetable || []).map((e) => ({ ...e, kind: "class" })),
    ...s.events.filter(live).map((e) => ({ ...e, kind: e.study ? "study" : /exam/i.test(e.title) ? "exam" : "event" })),
  ].filter((e) => e.start?.slice(0, 10) === today).sort((a, b) => a.start.localeCompare(b.start));
  const due = s.tasks.filter((t) => open(t) && t.due && t.due.slice(0, 10) === today).sort((a, b) => a.due.localeCompare(b.due));
  return { evs, due };
}

export function renderHome() {
  if (!C) return;
  const s = C.state;
  const hour = new Date().getHours();
  const name = s.user?.name ? `, ${s.user.name.split(" ")[0]}` : "";
  const dateEl = document.getElementById("homeDate");
  if (dateEl) dateEl.textContent = `${hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}${name}. It's ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}.`;
  const el = document.getElementById("home-main");
  if (!el) return;
  const l = load();
  const { evs, due } = todayItems();
  const replies = s.drafts.filter((d) => !d.sent).length;
  const scams = s.flags.filter((f) => f.kind === "suspicious").length;
  const proposed = [...s.tasks, ...s.events].filter((x) => x.status === "proposed").length;
  const empty = !s.tasks.length && !s.events.length && !s.drafts.length;
  const tile = (n, label, page, cls = "") => `<a class="home-tile ${cls}" href="#/${page}" data-go="${page}"><b>${n}</b><span>${label}</span></a>`;
  const time = (e) => (e.allDay ? "All day" : `${e.start.slice(11, 16)}–${(e.end || "").slice(11, 16)}`);
  el.innerHTML = `
    ${examActive() ? `<div class="exam-bar">${icon("mute", 14)} <span><b>Exam season mode is on.</b> Only exams and urgent deadlines are showing.</span><button type="button" class="src" data-go="study">change</button></div>` : ""}
    ${empty ? `<section class="wk-card home-start"><h3>${icon("bolt", 16)} Let's get started</h3><p>Connect Gmail or Outlook on the Inbox page, or try the sample inbox to see what the app does. Then press <b>Process inbox</b>.</p><div class="wk-actions"><button type="button" class="primary small" data-go="inbox">Go to the Inbox</button><button type="button" class="small" data-go="settings">Add my timetable</button></div></section>` : ""}
    <div class="home-tiles">
      ${tile(due.length, "due today", "tasks", due.length ? "warn" : "")}
      ${tile(l.next7.length, "due in the next 7 days", "tasks")}
      ${tile(proposed, "waiting for approval", "tasks", proposed ? "accent" : "")}
      ${tile(replies, `repl${replies === 1 ? "y" : "ies"} to send`, "replies")}
      ${tile(scams, `scam${scams === 1 ? "" : "s"} spotted`, "money", scams ? "danger" : "")}
    </div>
    <div class="home-grid">
      <section class="wk-card"><h3>${icon("calendar", 16)} Today</h3>
        ${evs.length ? `<ul class="home-today">${evs.map((e) => `<li class="k-${e.kind}"><span class="t">${time(e)}</span><span>${C.esc(e.title)}${e.location ? `<span class="muted"> · ${C.esc(e.location)}</span>` : ""}</span></li>`).join("")}</ul>` : `<p class="muted">No classes or events today${s.timetable?.length ? "" : ". Add your timetable in Settings to see your classes here"}.</p>`}
        <h4>${icon("clock", 14)} Due today</h4>
        ${due.length ? `<ul class="home-today">${due.map((t) => `<li class="k-due"><span class="t">${t.due.includes("T") ? t.due.slice(11, 16) : "Today"}</span><span>${C.esc(t.title)}${t.status === "proposed" ? ` <span class="chip">not approved yet</span>` : ""}</span></li>`).join("")}</ul>` : `<p class="muted">Nothing due today.</p>`}
        <button type="button" class="src" data-go="calendar">see the week</button>
      </section>
      <section class="wk-card"><h3>${icon("trend", 16)} Am I falling behind?</h3>${scoreHTML()}</section>
    </div>
    ${wellbeingHTML(l)}`;
  wire(el);
  el.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", (ev) => { ev.preventDefault(); go(b.dataset.go); }));
}

export function moneyAlert() { return C ? (C.state.flags.filter((f) => f.kind === "suspicious").length || "") : ""; }

function wire(el) {
  const s = C.state;
  el.querySelectorAll("[data-hours]").forEach((b) => b.addEventListener("click", () => {
    const t = s.tasks.find((x) => x.id === b.closest("[data-plan]").dataset.plan);
    s.plan = { ...(s.plan || {}), [t.id]: Math.min(Math.max(hoursFor(t) + Number(b.dataset.hours), 1), 40) };
    C.renderAll();
  }));
  el.querySelectorAll("[data-addplan]").forEach((b) => b.addEventListener("click", () => addPlan(s.tasks.find((x) => x.id === b.dataset.addplan))));
  el.querySelectorAll("[data-unplan]").forEach((b) => b.addEventListener("click", () => {
    s.events = s.events.filter((e) => !(e.study && e.plan_for === b.dataset.unplan));
    C.toast("Study sessions removed");
    C.renderAll();
  }));
  el.querySelectorAll("[data-ext]").forEach((b) => b.addEventListener("click", () => draftExtension(s.tasks.find((x) => x.id === b.dataset.ext))));
  el.querySelectorAll("[data-goto-replies]").forEach((b) => b.addEventListener("click", () => C.showTab("replies")));
  const member = (v) => { const [gi, mi] = v.split(":").map(Number); return [s.groups[gi], s.groups[gi]?.members[mi]]; };
  el.querySelectorAll("[data-chase]").forEach((b) => b.addEventListener("click", () => {
    const [g, m] = member(b.dataset.chase);
    s.drafts.push({ id: `q${Date.now().toString(36)}`, email_id: g.email_id, to: m.email, subject: `${g.project}: quick check-in`, body: chaseUpText(m, g), sent: false });
    C.toast(`Check-in for ${m.name} drafted. It's in Replies.`);
    C.renderAll();
  }));
  el.querySelectorAll("[data-copychase]").forEach((b) => b.addEventListener("click", async () => {
    const [g, m] = member(b.dataset.copychase);
    try { await navigator.clipboard.writeText(chaseUpText(m, g)); C.toast("Copied. Paste it into your group chat or an email."); } catch { C.toast("Couldn't copy here"); }
  }));
  el.querySelectorAll("[data-heard]").forEach((b) => b.addEventListener("click", () => { const [, m] = member(b.dataset.heard); m.quiet = false; C.renderAll(); }));
  el.querySelectorAll("[data-swap]").forEach((b) => b.addEventListener("click", () => draftSwap(b.dataset.swap)));
  el.querySelectorAll("[data-writer]").forEach((b) => b.addEventListener("click", () => C.openWriter(b.dataset.writer)));
  el.querySelector("#workRate")?.addEventListener("change", (e) => { s.work = { ...(s.work || {}), rate: Math.max(0, Number(e.target.value) || 0) }; C.renderAll(); });
  el.querySelector("#workVisa")?.addEventListener("change", (e) => { s.work = { ...(s.work || {}), visa: e.target.checked }; C.renderAll(); });
  el.querySelectorAll("[data-exam]").forEach((b) => b.addEventListener("click", () => setExam(b.dataset.exam === "on", b.dataset.until || "")));
  el.querySelectorAll("[data-src]").forEach((b) => b.addEventListener("click", () => C.openEmail(b.dataset.src)));
  el.querySelector("[data-save-support]")?.addEventListener("click", async () => {
    const v = el.querySelector("#supportUrl").value.trim();
    if (!/^https:\/\//i.test(v)) return C.toast("Paste the full link, starting with https://");
    try {
      const res = await fetch("/api/me/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ supportUrl: v }) });
      if (res.ok) { C.state.user = await res.json(); C.toast("Saved"); C.renderAll(); } else C.toast("Couldn't save that link");
    } catch { C.toast("Couldn't save that link"); }
  });
}
