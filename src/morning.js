// The morning run: for each student who turned it on, check their inbox for
// new email, sort it (Claude if ANTHROPIC_API_KEY is set, otherwise the rules),
// add the results to their board, and send a short summary by email and/or
// WhatsApp.
//
// Render's free plan puts the app to sleep after 15 minutes without visitors,
// so a timer inside the app can't be relied on. Instead a free outside
// "pinger" (cron-job.org) calls /api/cron/morning?key=CRON_SECRET every 15
// minutes. That wakes the app and sends any summaries that are due.
import { listUsers, getUser, saveUser, getBoard, saveBoard, unseal, seal } from "./accounts.js";
import { fetchGmailWith, deliverToOwnInbox } from "./gmail.js";
import { fetchInboxWithRefreshToken } from "./outlook.js";
import { runMock, runLive } from "./agent.js";
import { fetchICS, parseICS } from "./timetable.js";
import { sendWhatsApp, sendEmail, emailProvider } from "./notify.js";
import { isoDate, addDays, startOfToday } from "./dates.js";

const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const MODEL = () => process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const pad = (n) => String(n).padStart(2, "0");
const nowIso = (d) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export async function refreshTimetable(user, { maxAgeHours = 12 } = {}) {
  const t = user.timetable;
  if (!t?.url) return false;
  if (t.updated && Date.now() - Date.parse(t.updated) < maxAgeHours * 3600_000) return false;
  try {
    const parsed = parseICS(await fetchICS(t.url));
    user.timetable = { ...t, name: parsed.name || t.name, events: parsed.events, updated: new Date().toISOString(), error: null };
  } catch (err) {
    user.timetable = { ...t, error: err.message.slice(0, 200) };
  }
  await saveUser(user);
  return true;
}

// Re-number new results so they never collide with what's already on the board.
function prefixIds(state, emails, tag) {
  const map = (id) => `${tag}${id}`;
  return {
    emails: emails.map((e) => ({ ...e, id: map(e.id) })),
    tasks: state.tasks.map((t) => ({ ...t, id: map(t.id), email_id: map(t.email_id), status: "proposed", fromMorning: true })),
    events: state.events.map((e) => ({ ...e, id: map(e.id), email_id: map(e.email_id), status: "proposed", fromMorning: true })),
    flags: state.flags.map((f) => ({ ...f, email_id: map(f.email_id) })),
    noAction: state.noAction.map((n) => ({ ...n, email_id: map(n.email_id) })),
    drafts: state.drafts.map((d) => ({ ...d, id: map(d.id), email_id: map(d.email_id), sent: false })),
    groups: (state.groups || []).map((g) => ({ ...g, id: map(g.id), email_id: map(g.email_id) })),
    payments: (state.payments || []).map((p) => ({ ...p, id: map(p.id), email_id: map(p.email_id) })),
  };
}

async function newEmailsFor(user) {
  const box = unseal(user.mailbox);
  if (!box) return { emails: [], note: "No inbox saved for the morning run, so only your board and timetable are in the summary." };
  let emails = [];
  if (box.kind === "gmail") emails = await fetchGmailWith({ user: box.user, pass: box.pass }, 30);
  else if (box.kind === "outlook") {
    const r = await fetchInboxWithRefreshToken(box.refresh, 30);
    emails = r.emails;
    if (r.refreshToken && r.refreshToken !== box.refresh) { user.mailbox = seal({ ...box, refresh: r.refreshToken }); await saveUser(user); }
  }
  // Only emails that arrived since the last check (first time: last 24 hours).
  const since = user.lastMailCheck || nowIso(new Date(Date.now() - 24 * 3600_000));
  const fresh = emails.filter((e) => (e.date || "") > since);
  return { emails: fresh, checkedAt: nowIso(new Date()) };
}

export function buildSummary(user, board, timetable, { newCount = 0, newTasks = 0, newEvents = 0, note = "" } = {}, now = new Date()) {
  const today = isoDate(startOfToday(now));
  const in2 = isoDate(addDays(startOfToday(now), 2));
  const open = (board?.tasks || []).filter((t) => t.status !== "rejected" && !t.done && t.due);
  const overdue = open.filter((t) => t.due.slice(0, 10) < today);
  const dueToday = open.filter((t) => t.due.slice(0, 10) === today);
  const soon = open.filter((t) => t.due.slice(0, 10) > today && t.due.slice(0, 10) <= in2);
  const classes = [
    ...(timetable || []).filter((e) => e.start.slice(0, 10) === today),
    ...(board?.events || []).filter((e) => e.status === "approved" && e.start.slice(0, 10) === today),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const suspicious = (board?.flags || []).filter((f) => f.kind === "suspicious" && f.fresh);
  const time = (iso) => (iso.includes("T") && iso.slice(11, 16) !== "23:59" ? iso.slice(11, 16) : iso.includes("T") ? "23:59" : "");
  const line = (t) => `• ${t.title}${time(t.due) ? ` (${time(t.due)})` : ""}`;
  const name = user.name ? ` ${user.name.split(" ")[0]}` : "";
  const day = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  // Exam season mode: only what's urgent, and one line for everything else.
  const ex = user.settings?.exam || {};
  const examMode = Boolean(ex.on) && (!ex.until || today <= ex.until);
  const urgent = (t) => t.priority === "high" || /exam/i.test(t.category || "") || t.due.slice(0, 10) <= in2;
  let muted = 0;
  if (examMode) {
    const keep = (list, f = urgent) => { const k = list.filter(f); muted += list.length - k.length; return k; };
    overdue.splice(0, overdue.length, ...keep(overdue, (t) => t.priority === "high" || /exam/i.test(t.category || "")));
    soon.splice(0, soon.length, ...keep(soon));
  }
  const in3 = isoDate(addDays(startOfToday(now), 3));
  const money = (board?.payments || []).filter((p) => p.date >= today && p.date <= in3).sort((a, b) => a.date.localeCompare(b.date));
  const quiet = (board?.groups || []).flatMap((g) => g.members.filter((m) => m.quiet).map((m) => `${m.name} (${g.project})`));
  const gbp = (n) => `£${Number(n).toFixed(2).replace(/\.00$/, "")}`;

  const parts = [`Good morning${name}! Here's ${day}.${examMode ? " Exam season mode is on, so this is just the essentials. Good luck!" : ""}`];
  if (classes.length) parts.push(`*Today's timetable*\n${classes.slice(0, 8).map((e) => `• ${e.allDay ? "All day" : `${e.start.slice(11, 16)}-${e.end.slice(11, 16)}`} ${e.title}${e.location ? ` (${e.location})` : ""}`).join("\n")}`);
  if (overdue.length) parts.push(`*Overdue*\n${overdue.slice(0, 5).map(line).join("\n")}`);
  if (dueToday.length) parts.push(`*Due today*\n${dueToday.slice(0, 8).map(line).join("\n")}`);
  if (soon.length) parts.push(`*Next 48 hours*\n${soon.slice(0, 6).map((t) => `• ${t.title} (${new Date(`${t.due.slice(0, 10)}T00:00`).toLocaleDateString("en-GB", { weekday: "short" })}${time(t.due) ? ` ${time(t.due)}` : ""})`).join("\n")}`);
  if (money.length) parts.push(`*Money*\n${money.slice(0, 4).map((p) => `• ${p.direction === "in" ? "Coming in" : "To pay"}: ${p.title} ${gbp(p.amount)} (${new Date(`${p.date}T00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })})`).join("\n")}`);
  if (quiet.length && !examMode) parts.push(`*Group work*\nStill waiting to hear from ${quiet.slice(0, 3).join(", ")}. A friendly check-in is drafted in the app.`);
  if (examMode && (muted || newCount)) parts.push(`${muted ? `${muted} non-urgent thing${muted === 1 ? " is" : "s are"} waiting until after your exams.` : ""}${newCount ? ` ${newCount} new email${newCount === 1 ? "" : "s"} sorted quietly into the app.` : ""}`.trim());
  if (newCount && !examMode) parts.push(`*New since yesterday*\n${newCount} new email${newCount === 1 ? "" : "s"}: ${newTasks} task${newTasks === 1 ? "" : "s"} and ${newEvents} event${newEvents === 1 ? "" : "s"} are waiting for you to approve.`);
  if (suspicious.length) parts.push(`⚠️ ${suspicious.length} email${suspicious.length === 1 ? " looks" : "s look"} like a scam. Don't click links in ${suspicious.length === 1 ? "it" : "them"}.`);
  if (parts.length === 1) parts.push("Nothing due today and no classes on your timetable. Enjoy the day!");
  if (note) parts.push(note);
  const site = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
  if (site) parts.push(`Open your board: ${site}`);
  const text = parts.join("\n\n");
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.55;color:#1e1b4b;max-width:560px">${parts.map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\*(.+?)\*/g, "<b>$1</b>").replace(/\n/g, "<br>")}</p>`).join("")}<p style="color:#64748b;font-size:12px">You get this because you turned on the morning summary in Inbox Zero Agent. Turn it off in Settings.</p></div>`;
  return { subject: `Your day: ${dueToday.length} due today${classes.length ? `, ${classes.length} class${classes.length === 1 ? "" : "es"}` : ""}`, text, html };
}

// Run the morning job for one student. `force` ignores the "already sent today" check.
export async function runMorningFor(uid, { now = new Date(), deliver = true } = {}) {
  const user = await getUser(uid);
  if (!user) throw new Error("Account not found.");
  await refreshTimetable(user);
  const timetable = user.timetable?.events || [];
  let board = (await getBoard(uid)) || { tasks: [], events: [], flags: [], noAction: [], drafts: [], briefing: "", emails: [] };
  const stats = { newCount: 0, newTasks: 0, newEvents: 0, note: "" };

  try {
    const { emails, note, checkedAt } = await newEmailsFor(user);
    if (note) stats.note = note;
    if (emails.length) {
      const args = { emails, existingCalendar: timetable, emit: () => {}, now };
      const state = hasKey() ? await runLive({ ...args, model: MODEL() }) : await runMock({ ...args, speed: 1000 });
      const tag = `m${Date.now().toString(36)}-`;
      const add = prefixIds(state, emails, tag);
      const seen = new Set((board.tasks || []).map((t) => `${t.title}|${t.due || ""}`));
      add.tasks = add.tasks.filter((t) => !seen.has(`${t.title}|${t.due || ""}`));
      board = {
        ...board,
        emails: [...add.emails.map(({ id, from, subject, date, source }) => ({ id, from, subject, date, source })), ...(board.emails || [])].slice(0, 100),
        tasks: [...(board.tasks || []), ...add.tasks],
        events: [...(board.events || []), ...add.events],
        flags: [...(board.flags || []).map((f) => ({ ...f, fresh: false })), ...add.flags.map((f) => ({ ...f, fresh: true }))],
        noAction: [...(board.noAction || []), ...add.noAction],
        drafts: [...(board.drafts || []), ...add.drafts],
        groups: [...(board.groups || []), ...add.groups],
        payments: [...(board.payments || []), ...add.payments],
      };
      Object.assign(stats, { newCount: emails.length, newTasks: add.tasks.length, newEvents: add.events.length });
    }
    if (checkedAt) user.lastMailCheck = checkedAt;
  } catch (err) {
    stats.note = `I couldn't check your inbox this morning: ${err.message}`;
  }
  board = await saveBoard(uid, board);

  const summary = buildSummary(user, board, timetable, stats, now);
  const s = user.settings?.morning || {};
  const sent = [];
  const errors = [];
  if (deliver) {
    if (s.email !== false) {
      try {
        const box = unseal(user.mailbox);
        if (box?.kind === "gmail") { await deliverToOwnInbox({ user: box.user, pass: box.pass }, summary); sent.push("Gmail inbox"); }
        else if (emailProvider()) { await sendEmail({ to: user.email, ...summary }); sent.push("email"); }
        else if (!s.whatsapp) errors.push("Email isn't available: save your Gmail connection in Settings, or use WhatsApp.");
      } catch (err) { errors.push(`Email: ${err.message}`); }
    }
    if (s.whatsapp) {
      try { await sendWhatsApp(user.settings.whatsapp || {}, summary.text); sent.push("WhatsApp"); }
      catch (err) { errors.push(`WhatsApp: ${err.message}`); }
    }
  }
  user.lastMorning = { at: new Date().toISOString(), day: isoDate(now), sent, errors, newEmails: stats.newCount };
  await saveUser(user);
  return { summary, sent, errors, stats };
}

// Send every summary that's due. Safe to call often (every few minutes).
let running = false;
export async function runDueMornings(now = new Date()) {
  if (running) return { skipped: "already running" };
  running = true;
  const done = [];
  try {
    const today = isoDate(now);
    for (const u of await listUsers()) {
      const m = u.settings?.morning;
      if (!m?.enabled) continue;
      const hour = Number(m.hour ?? 7);
      if (now.getHours() < hour || now.getHours() > hour + 5) continue; // too early, or too late to be a "morning" summary
      if (u.lastMorning?.day === today) continue;
      try {
        const r = await runMorningFor(u.id, { now });
        done.push({ sent: r.sent, errors: r.errors.length });
      } catch (err) {
        console.error("Morning run failed for a user:", err.message);
      }
    }
  } finally {
    running = false;
  }
  return { ran: done.length };
}

export function startMorningTimer() {
  // Works while the app is awake (always on your own computer or a paid plan).
  // On Render's free plan the outside pinger wakes it up.
  setInterval(() => runDueMornings().catch((e) => console.error(e)), 5 * 60_000).unref();
}
