// Front end for the Inbox Zero Agent. Plain JS, no build step.
import { buildICS, downloadFile } from "/ics.js";
import { parseEml } from "/eml.js";
import { icon, gmailMark, outlookMark, waMark } from "/icons.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = {
  config: null,
  emails: [],
  selected: new Set(),
  existingCalendar: [],
  tasks: [],
  events: [],
  flags: [],
  noAction: [],
  drafts: [],
  briefing: "",
  sources: { gmail: null, outlook: null },
  running: false,
  toolCalls: 0,
};

// ------------------------------------------------------------------ setup

async function init() {
  const [config, inbox] = await Promise.all([
    fetch("/api/config").then((r) => r.json()),
    fetch("/api/inbox").then((r) => r.json()),
  ]);
  state.config = config;
  state.emails = inbox.emails;
  state.existingCalendar = inbox.existingCalendar;
  state.emails.forEach((e) => state.selected.add(e.id));

  const sel = $("#modelSelect");
  sel.innerHTML = config.models.map((m) => `<option ${m === config.defaultModel ? "selected" : ""}>${m}</option>`).join("");
  updateModeBadge();
  $("#forceMock").addEventListener("change", updateModeBadge);
  if (!config.live) { $("#mockToggleWrap").classList.add("hidden"); $("#modelWrap").classList.add("hidden"); }

  $("#processBtn").addEventListener("click", processInbox);
  $("#selectAllBtn").addEventListener("click", toggleSelectAll);
  $("#addEmailBtn").addEventListener("click", () => $("#pasteDialog").showModal());
  $("#pasteCancel").addEventListener("click", () => $("#pasteDialog").close());
  $("#pasteForm").addEventListener("submit", addPastedEmail);
  $("#icsAllBtn").addEventListener("click", exportICS);
  $("#copyMdBtn").addEventListener("click", copyMarkdown);
  $(".logo").innerHTML = `<span class="logo-badge">${icon("inbox", 20)}</span>${icon("arrow", 16, "logo-arrow")}<span class="logo-badge ok">${icon("check", 20)}</span>`;
  $("#processBtn").innerHTML = `${icon("play", 14)} Process inbox`;
  $("#uploadBtn").innerHTML = `${icon("upload", 14)} .eml files`;
  setupA11y();
  $("#outlookBtn").addEventListener("click", outlookClick);
  $("#gmailBtn").addEventListener("click", gmailClick);
  $("#gmailCancel").addEventListener("click", () => $("#gmailDialog").close());
  $("#gmailForm").addEventListener("submit", gmailSubmit);
  if (config.googleSignIn) {
    $("#googleSignIn").classList.remove("hidden");
    $("#googleBtn").innerHTML = `${gmailMark(16)} Sign in with Google`;
    $("#googleBtn").addEventListener("click", () => { location.href = "/api/google/start"; });
  }
  const back = new URLSearchParams(location.search);
  if (back.get("gmail")) {
    history.replaceState(null, "", location.pathname);
    if (back.get("gmail") === "google") connectGmail({});
    else openGmailForm(back.get("msg") || "Google sign-in failed. Please try again.");
  }
  $("#sampleBtn").addEventListener("click", loadSample);
  $("#uploadBtn").addEventListener("click", () => $("#fileInput").click());
  $("#fileInput").addEventListener("change", (ev) => { addFiles(ev.target.files); ev.target.value = ""; });
  const inboxEl = $(".inbox");
  inboxEl.addEventListener("dragover", (ev) => { ev.preventDefault(); inboxEl.classList.add("dragging"); });
  inboxEl.addEventListener("dragleave", (ev) => { if (!inboxEl.contains(ev.relatedTarget)) inboxEl.classList.remove("dragging"); });
  inboxEl.addEventListener("drop", (ev) => { ev.preventDefault(); inboxEl.classList.remove("dragging"); addFiles(ev.dataTransfer.files); });
  refreshOutlookButton();
  refreshGmailButton();
  $("#approveAllBtn").addEventListener("click", () => {
    [...state.tasks, ...state.events].forEach((x) => { if (x.status === "proposed") x.status = "approved"; });
    renderAll();
    toast("Everything approved");
  });
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => showTab(t.dataset.tab)));

  renderInbox();
  renderResults();
}

function updateModeBadge() {
  const live = state.config.live && !$("#forceMock").checked;
  const b = $("#modeBadge");
  b.textContent = live ? "● Live: Claude" : "● Mock mode";
  b.className = `badge ${live ? "" : "mock"}`;
  b.title = live ? "Calls the Claude API" : "Scripted agent, no API key needed. Set ANTHROPIC_API_KEY for live mode.";
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2200);
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  ["board", "calendar", "replies", "briefing"].forEach((n) => $(`#tab-${n}`).classList.toggle("hidden", n !== name));
}

// ------------------------------------------------------------------ dates

const pad = (n) => String(n).padStart(2, "0");
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseLocal = (s) => { const [d, t = "00:00"] = s.split("T"); const [y, m, dd] = d.split("-").map(Number); const [h, mi] = t.split(":").map(Number); return new Date(y, m - 1, dd, h, mi); };
const daysFromToday = (iso) => Math.round((parseLocal(iso.slice(0, 10)) - parseLocal(todayISO())) / 86400000);

function friendlyDate(iso) {
  if (!iso) return "No deadline";
  const diff = daysFromToday(iso);
  const time = iso.includes("T") ? ` ${iso.slice(11, 16)}` : "";
  if (diff === 0) return `Today${time}`;
  if (diff === 1) return `Tomorrow${time}`;
  if (diff < 0) return `Overdue (${-diff}d)`;
  const d = parseLocal(iso);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) + time;
}

function sentLabel(iso) {
  if (!iso) return "";
  const diff = daysFromToday(iso);
  if (diff === 0) return iso.slice(11, 16);
  if (diff === -1) return "Yesterday";
  return parseLocal(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// ------------------------------------------------------------------ inbox

function renderInbox() {
  $("#inboxCount").textContent = `(${state.selected.size}/${state.emails.length})`;
  $("#emailList").innerHTML = state.emails.map((e) => {
    const tasks = state.tasks.filter((t) => t.email_id === e.id).length;
    const events = state.events.filter((t) => t.email_id === e.id).length;
    const flags = state.flags.filter((f) => f.email_id === e.id);
    const none = state.noAction.some((n) => n.email_id === e.id);
    const drafted = state.drafts.some((d) => d.email_id === e.id);
    const chips = [
      e.source === "gmail" ? `<span class="chip c-gmail">${gmailMark(11)} Gmail</span>` : e.source === "outlook" ? `<span class="chip c-outlook">${outlookMark(11)} Outlook</span>` : "",
      tasks ? `<span class="chip c-task">${icon("check", 11)} ${tasks} task${tasks > 1 ? "s" : ""}</span>` : "",
      events ? `<span class="chip c-event">${icon("calendar", 11)} ${events}</span>` : "",
      drafted ? `<span class="chip c-draft">${icon("mail", 11)} reply drafted</span>` : "",
      ...flags.map((f) => `<span class="chip c-${f.kind}">${f.kind === "suspicious" ? `${icon("alert", 11)} suspicious` : f.kind === "fyi" ? `${icon("info", 11)} fyi` : `${icon("help", 11)} unclear`}</span>`),
      none ? `<span class="chip">no action</span>` : "",
    ].join("");
    return `<li class="email" data-id="${e.id}">
      <input type="checkbox" ${state.selected.has(e.id) ? "checked" : ""} aria-label="Include email" />
      <div>
        <div class="from"><span>${esc(e.from.replace(/<.*>/, "").trim())}</span><time>${esc(sentLabel(e.date))}</time></div>
        <div class="subject">${esc(e.subject)}</div>
        <div class="snippet">${esc(e.body.slice(0, 90))}</div>
        ${chips ? `<div class="chips">${chips}</div>` : ""}
      </div>
    </li>`;
  }).join("");

  document.querySelectorAll(".email").forEach((li) => {
    const id = li.dataset.id;
    li.querySelector("input").addEventListener("click", (ev) => {
      ev.stopPropagation();
      ev.target.checked ? state.selected.add(id) : state.selected.delete(id);
      $("#inboxCount").textContent = `(${state.selected.size}/${state.emails.length})`;
    });
    li.addEventListener("click", () => openEmail(id));
  });
}

function toggleSelectAll() {
  if (state.selected.size === state.emails.length) state.selected.clear();
  else state.emails.forEach((e) => state.selected.add(e.id));
  renderInbox();
}

function openEmail(id) {
  const e = state.emails.find((x) => x.id === id);
  if (!e) return;
  $("#dialogView").innerHTML = `<div class="mail-head"><b>${esc(e.subject)}</b><br/>From: ${esc(e.from)}<br/>${e.date ? `Sent: ${esc(e.date.replace("T", " "))}` : ""}</div><div class="mail-body">${esc(e.body)}</div>`;
  $("#emailDialog").showModal();
}

function highlightEmail(id) {
  const li = document.querySelector(`.email[data-id="${id}"]`);
  if (!li) return;
  li.scrollIntoView({ behavior: "smooth", block: "center" });
  li.classList.remove("highlight");
  void li.offsetWidth;
  li.classList.add("highlight");
}

function addPastedEmail(ev) {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const d = new Date();
  const id = `p${Date.now().toString(36)}`;
  state.emails.unshift({
    id,
    from: f.get("from"),
    subject: f.get("subject"),
    body: f.get("body"),
    date: `${todayISO()}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
  });
  state.selected.add(id);
  ev.target.reset();
  $("#pasteDialog").close();
  renderInbox();
  toast("Email added to the inbox");
}

// ------------------------------------------------------------------ agent run

const ICONS = { create_task: ["checkSquare", "i-green"], create_calendar_event: ["calendar", "i-blue"], check_calendar: ["search", "i-purple"], flag_email: ["flag", "i-red"], mark_no_action: ["trash", "i-grey"], draft_reply: ["mail", "i-sky"] };
const logIcon = (name) => { const [n, c] = ICONS[name] || ["tool", "i-grey"]; return icon(n, 16, c); };

function logItem(icon, html, cls = "", worker = "") {
  if (worker) html = `<span class="wk wk-${worker}" title="Parallel agent ${worker}">${worker}</span>` + html;
  const log = $("#log");
  log.querySelector(".log-empty")?.remove();
  const li = document.createElement("li");
  li.innerHTML = `<span class="ico">${icon}</span><div class="${cls}">${html}</div>`;
  log.appendChild(li);
  log.scrollTop = log.scrollHeight;
  return li;
}

function summarizeArgs(name, input) {
  switch (name) {
    case "create_task": return `${esc(input.title)} · ${esc(input.priority)} · ${esc(friendlyDate(input.due))}`;
    case "create_calendar_event": return `${esc(input.title)} · ${esc(input.start?.replace("T", " "))}–${esc(input.end?.slice(11))}`;
    case "check_calendar": return `${esc(input.start?.replace("T", " "))} → ${esc(input.end?.slice(11))}`;
    case "flag_email": return `${esc(input.kind)}: ${esc(input.note)}`;
    case "mark_no_action": return esc(input.reason);
    case "draft_reply": return `to ${esc(input.to)}: “${esc((input.body || "").replace(/\s+/g, " ").slice(0, 90))}…”`;
    default: return esc(JSON.stringify(input));
  }
}

let lastEmailMarked = null;
function markProcessing(emailId) {
  if (!emailId || emailId === lastEmailMarked) return;
  document.querySelectorAll(".email.processing").forEach((el) => el.classList.remove("processing"));
  document.querySelector(`.email[data-id="${emailId}"]`)?.classList.add("processing");
  lastEmailMarked = emailId;
}

function handleEvent(ev) {
  switch (ev.type) {
    case "status": $("#statusText").textContent = ev.text; break;
    case "thinking": logItem(icon("thought", 15, "i-grey"), esc(ev.text.length > 400 ? ev.text.slice(0, 400) + "…" : ev.text), "thinking", ev.worker); break;
    case "note": logItem(icon("note", 15, "i-grey"), esc(ev.text)); break;
    case "tool_call":
      state.toolCalls++;
      $("#statTools").textContent = state.toolCalls;
      markProcessing(ev.input?.email_id);
      logItem(logIcon(ev.name), `<code>${esc(ev.name)}</code><div class="args">${summarizeArgs(ev.name, ev.input || {})}</div>`, "tool", ev.worker);
      break;
    case "tool_result": {
      if (!ev.ok) logItem("", `↳ error: ${esc(ev.text)}`, "result-err", ev.worker);
      else if (ev.text.startsWith("CONFLICT")) logItem("", `↳ ${esc(ev.text)}`, "result-warn", ev.worker);
      else if (ev.name === "check_calendar") logItem("", `↳ ${esc(ev.text)}`, "result-ok", ev.worker);
      break;
    }
    case "task": state.tasks.push({ ...ev.task, status: "proposed", at: Date.now() }); renderAll(); break;
    case "event": state.events.push({ ...ev.event, status: "proposed" }); renderAll(); break;
    case "draft": state.drafts.push({ ...ev.draft, sent: false }); renderAll(); break;
    case "flag": state.flags.push(ev.flag); renderAll(); break;
    case "no_action": state.noAction.push(ev.item); renderInbox(); break;
    case "briefing": state.briefing = ev.text; renderResults(); showTab("briefing"); break;
    case "error": logItem(icon("xCircle", 16, "i-red"), esc(ev.text), "error", ev.worker); break;
    case "done":
      logItem(icon("done", 16, "i-green"), `Done in ${(ev.ms / 1000).toFixed(1)}s (${ev.mode} mode). ${state.tasks.length} tasks, ${state.events.length} events, ${state.drafts.length} replies, ${state.flags.length} flags. Review and approve them on the right.`, "done");
      $("#statTime").textContent = (ev.ms / 1000).toFixed(1);
      break;
  }
}

async function processInbox() {
  if (state.running) return;
  const emails = state.emails.filter((e) => state.selected.has(e.id));
  if (!emails.length) return toast("Select at least one email");

  Object.assign(state, { tasks: [], events: [], flags: [], noAction: [], drafts: [], briefing: "", toolCalls: 0, running: true });
  lastEmailMarked = null;
  $("#log").innerHTML = "";
  ["#statTasks", "#statEvents", "#statDrafts", "#statFlags", "#statTools"].forEach((s) => ($(s).textContent = "0"));
  $("#statTime").textContent = "…";
  renderAll();
  showTab("board");

  const btn = $("#processBtn");
  btn.disabled = true;
  btn.textContent = "Working…";
  $("#statusText").classList.add("running");
  const t0 = performance.now();
  const timer = setInterval(() => ($("#statTime").textContent = ((performance.now() - t0) / 1000).toFixed(0)), 500);

  try {
    const res = await fetch("/api/process", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ emails, model: $("#modelSelect").value, mode: $("#forceMock").checked ? "mock" : "auto" }),
    });
    if (!res.ok) throw new Error((await res.json()).error || res.statusText);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (chunk.startsWith("data: ")) handleEvent(JSON.parse(chunk.slice(6)));
      }
    }
  } catch (err) {
    handleEvent({ type: "error", text: err.message });
  } finally {
    clearInterval(timer);
    state.running = false;
    btn.disabled = false;
    btn.textContent = "▶ Process inbox";
    $("#statusText").classList.remove("running");
    $("#statusText").textContent = "Idle";
    document.querySelectorAll(".email.processing").forEach((el) => el.classList.remove("processing"));
    renderAll();
  }
}

// ------------------------------------------------------------------ results

function renderAll() {
  $("#statTasks").textContent = state.tasks.length;
  $("#statEvents").textContent = state.events.length;
  $("#statFlags").textContent = state.flags.length;
  $("#statDrafts").textContent = state.drafts.length;
  $("#repliesCount").textContent = state.drafts.filter((d) => !d.sent).length || "";
  renderInbox();
  renderResults();
}

const PRIO_ORDER = { high: 0, medium: 1, low: 2 };

function bucketOf(task) {
  if (!task.due) return "Someday";
  const d = daysFromToday(task.due);
  if (d <= 0) return "Today";
  if (d <= 2) return "Next 48 hours";
  if (d <= 7) return "This week";
  return "Later";
}

function renderResults() {
  const approved = (x) => x.status === "approved";
  const nApproved = state.events.filter(approved).length + state.tasks.filter((t) => approved(t) && t.due).length;
  const nProposed = [...state.tasks, ...state.events].filter((x) => x.status === "proposed").length;
  $("#icsAllBtn").disabled = !nApproved;
  $("#icsAllBtn").innerHTML = `${icon("download", 13)} .ics (${nApproved})`;
  $("#icsAllBtn").title = nApproved ? "Download approved events and deadlines" : "Approve items first";
  $("#copyMdBtn").disabled = !state.tasks.some(approved);
  $("#approveAllBtn").disabled = !nProposed;
  $("#approveAllBtn").innerHTML = `${icon("check", 13)} Approve all${nProposed ? ` (${nProposed})` : ""}`;
  renderBoard();
  renderCalendar();
  renderReplies();
  renderBriefing();
}

function renderBoard() {
  const el = $("#tab-board");
  if (!state.tasks.length && !state.flags.length) {
    el.innerHTML = `<div class="empty">No tasks yet.<br/>Press <b>Process inbox</b> and watch them appear here.</div>`;
    return;
  }
  const buckets = ["Today", "Next 48 hours", "This week", "Later", "Someday"];
  const sorted = [...state.tasks].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority]);
  let html = document.body.classList.contains("simple")
    ? `<div class="simple-head"><h2>Here's what you need to do today</h2><button type="button" class="a11y-btn" data-speak-all>${icon("speaker", 16)} Read my day</button></div>`
    : "";
  const proposed = [...state.tasks, ...state.events].filter((x) => x.status === "proposed").length;
  if (proposed && !state.running) html += `<div class="review-bar"><span>${icon("eye", 14)} <b>${proposed}</b> items proposed. Approve what you want to keep. Only approved items are exported.</span></div>`;
  if (state.flags.length) {
    html += `<div class="group flags"><h3>Needs your eyes <span>${state.flags.length}</span></h3>${state.flags.map((f) =>
      `<div class="flag ${f.kind}">${f.kind === "suspicious" ? icon("alert", 14, "i-red") : f.kind === "fyi" ? icon("info", 14, "i-amber") : icon("help", 14, "i-amber")} <b>${esc(emailSubject(f.email_id))}</b>: ${esc(f.note)} <button class="src" data-src="${f.email_id}">view email</button></div>`).join("")}</div>`;
  }
  for (const b of buckets) {
    const items = sorted.filter((t) => t.status !== "rejected" && bucketOf(t) === b);
    if (!items.length) continue;
    html += `<div class="group"><h3>${b} <span>${items.length}</span></h3>${items.map(taskCard).join("")}</div>`;
  }
  html += rejectedHTML(state.tasks);
  el.innerHTML = html;
  el.querySelector("[data-speak-all]")?.addEventListener("click", speakDay);
  wireDecisions(el);
  el.querySelectorAll("[data-src]").forEach((b) => b.addEventListener("click", () => { highlightEmail(b.dataset.src); openEmail(b.dataset.src); }));
  el.querySelectorAll("[data-done]").forEach((cb) => cb.addEventListener("change", () => {
    const t = state.tasks.find((x) => x.id === cb.dataset.done);
    t.done = cb.checked;
    renderBoard();
  }));
  el.querySelectorAll("[data-speak-task]").forEach((b) => b.addEventListener("click", () => {
    const t = state.tasks.find((x) => x.id === b.dataset.speakTask);
    if (t) speak(taskSentence(t));
  }));
  el.querySelectorAll("[data-ics]").forEach((b) => b.addEventListener("click", () => {
    const t = state.tasks.find((x) => x.id === b.dataset.ics);
    downloadFile(`${slug(t.title)}.ics`, buildICS({ tasks: [t], events: [] }, emailLookup), "text/calendar");
  }));
}

function findItem(id) {
  return state.tasks.find((x) => x.id === id) || state.events.find((x) => x.id === id);
}

function decideHTML(x) {
  if (x.status === "proposed") return `<div class="decide"><button type="button" class="yes" data-decide="${x.id}" data-to="approved">${icon("check", 12)} Approve</button><button type="button" class="no" data-decide="${x.id}" data-to="rejected">${icon("x", 12)} Reject</button></div>`;
  if (x.status === "approved") return `<span class="approved-badge">${icon("check", 12)} approved</span>`;
  return "";
}

function rejectedHTML(items) {
  const rej = items.filter((x) => x.status === "rejected");
  if (!rej.length) return "";
  return `<details class="rejected-list"><summary>Rejected (${rej.length})</summary>${rej.map((x) =>
    `<div class="rejected-item"><span>${esc(x.title)}</span><button type="button" class="src" data-decide="${x.id}" data-to="proposed">undo</button></div>`).join("")}</details>`;
}

function wireDecisions(el) {
  el.querySelectorAll("[data-decide]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const x = findItem(b.dataset.decide);
    if (x) x.status = b.dataset.to;
    renderAll();
  }));
}

function taskCard(t) {
  const soon = t.due && daysFromToday(t.due) <= 1;
  const fresh = t.at && Date.now() - t.at < 400 ? "fresh" : "";
  return `<div class="task ${t.priority} ${t.status} ${fresh} ${t.done ? "done" : ""}">
    <input type="checkbox" data-done="${t.id}" ${t.done ? "checked" : ""} aria-label="Mark done" />
    <div>
      <div class="title">${esc(t.title)}</div>
      ${t.details ? `<div class="details">${esc(t.details)}</div>` : ""}
      <div class="meta">
        <span class="due ${soon ? "soon" : ""}">${icon("clock", 11)} ${esc(friendlyDate(t.due))}</span>
        <span class="prio ${t.priority}">${t.priority}</span>
        ${t.category ? `<span class="chip">${esc(t.category)}</span>` : ""}
        <button class="src" data-src="${t.email_id}">from: ${esc(emailSender(t.email_id))}</button>
      </div>
      ${decideHTML(t)}
    </div>
    <button type="button" class="icon-btn speak" data-speak-task="${t.id}" aria-label="Read this task aloud" title="Read aloud">${icon("speaker", 16)}</button>
    ${t.due && t.status === "approved" ? `<button class="icon-btn" data-ics="${t.id}" title="Add deadline to calendar (.ics)">${icon("calendar", 16)}</button>` : ""}
  </div>`;
}

function renderCalendar() {
  const el = $("#tab-calendar");
  const items = [
    ...state.existingCalendar.map((e) => ({ ...e, kind: "existing" })),
    ...state.events.filter((e) => e.status !== "rejected").map((e) => ({ ...e, ref: e, kind: e.title.toUpperCase().startsWith("TENTATIVE") ? "tentative" : "new" })),
    ...state.tasks.filter((t) => t.due && t.status !== "rejected").map((t) => ({ title: `Due: ${t.title}`, start: t.due, kind: "deadline", email_id: t.email_id, status: t.status })),
  ].filter((e) => daysFromToday(e.start) >= 0);
  if (!state.events.length && !state.tasks.length) {
    el.innerHTML = `<div class="empty">Your calendar (grey) is shown below. New events and deadlines from email will appear in colour.</div>` + calendarHTML(items);
  } else el.innerHTML = calendarHTML(items) + rejectedHTML(state.events);
  wireDecisions(el);
  el.querySelectorAll("[data-src]").forEach((b) => b.addEventListener("click", () => { highlightEmail(b.dataset.src); openEmail(b.dataset.src); }));
}

function calendarHTML(items) {
  items.sort((a, b) => a.start.localeCompare(b.start));
  const days = new Map();
  for (const it of items) {
    const k = it.start.slice(0, 10);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(it);
  }
  const all = [...state.existingCalendar, ...state.events.filter((e) => e.status !== "rejected")];
  let html = "";
  for (const [day, evs] of days) {
    const label = parseLocal(day).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    const rel = daysFromToday(day) === 0 ? " · Today" : daysFromToday(day) === 1 ? " · Tomorrow" : "";
    html += `<div class="day"><h3>${label}${rel}</h3>${evs.map((e) => {
      const time = e.kind === "deadline" ? (e.start.includes("T") ? e.start.slice(11, 16) : "All day") : `${e.start.slice(11, 16)}–${e.end.slice(11, 16)}`;
      const clashes = e.end && e.kind !== "existing" ? all.filter((o) => o !== e.ref && o.title !== e.title && o.start < e.end && e.start < o.end).map((o) => o.title) : [];
      return `<div class="ev ${e.kind} ${e.status === "proposed" ? "proposed" : ""}">
        <span class="time">${time}</span>
        <div>${esc(e.title)}${e.location ? `<div class="sub">${icon("pin", 11)} ${esc(e.location)}</div>` : ""}${e.notes ? `<div class="sub">${esc(e.notes)}</div>` : ""}${clashes.length ? `<div class="clash">Clashes with ${esc(clashes.join(", "))}</div>` : ""}${e.ref ? decideHTML(e.ref) : ""}</div>
        ${e.email_id ? `<button class="src" data-src="${e.email_id}">email</button>` : `<span class="sub">${e.kind === "existing" ? "existing" : ""}</span>`}
      </div>`;
    }).join("")}</div>`;
  }
  return html;
}

function renderReplies() {
  const el = $("#tab-replies");
  if (!state.drafts.length) {
    el.innerHTML = `<div class="empty">When an email needs an answer, the agent drafts a reply here for you to check, edit and send yourself. Nothing is ever sent automatically.</div>`;
    return;
  }
  // Keep edits the user is typing: only re-render cards that aren't on screen yet.
  const shown = new Set([...el.querySelectorAll(".draft")].map((d) => d.dataset.id));
  if (!el.querySelector(".draft")) el.innerHTML = "";
  for (const d of state.drafts) {
    if (shown.has(d.id)) {
      const c = el.querySelector(`.draft[data-id="${d.id}"]`);
      c.classList.toggle("sent", d.sent);
      updateSendButton(c.querySelector("[data-send]"), d);
      continue;
    }
    const card = document.createElement("div");
    card.className = `draft fresh ${d.sent ? "sent" : ""}`;
    card.dataset.id = d.id;
    card.innerHTML = `<div class="to">To <b>${esc(d.to)}</b> · ${esc(d.subject)}</div>
      <textarea aria-label="Reply text">${esc(d.body)}</textarea>
      <div class="row">
        <button type="button" class="small send-gmail" data-send></button>
        <button type="button" class="small primary" data-copy>${icon("copy", 13)} Copy</button>
        <a class="btn-link" data-mailto>${icon("mail", 13)} Open in email app</a>
        <button type="button" class="small ghost" data-sent>Mark as sent</button>
        <button type="button" class="src" data-src="${d.email_id}">original email</button>
        <span class="note">Not sent. You send it.</span>
      </div>`;
    const ta = card.querySelector("textarea");
    const setMailto = () => { card.querySelector("[data-mailto]").href = `mailto:${encodeURIComponent(d.to)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(ta.value)}`; };
    setMailto();
    ta.addEventListener("input", () => { d.body = ta.value; setMailto(); });
    card.querySelector("[data-copy]").addEventListener("click", async () => { await navigator.clipboard.writeText(ta.value); toast("Reply copied to clipboard"); });
    card.querySelector("[data-sent]").addEventListener("click", () => { d.sent = !d.sent; renderAll(); });
    updateSendButton(card.querySelector("[data-send]"), d);
    card.querySelector("[data-send]").addEventListener("click", () => confirmSend(d));
    card.querySelector("[data-src]").addEventListener("click", () => { highlightEmail(d.email_id); openEmail(d.email_id); });
    el.appendChild(card);
  }
}

const gmailSendMode = () => state.sources.gmail?.sendMode || state.config.gmailSendMode;
const sendLabel = () => (gmailSendMode() === "drafts" ? "Save to Gmail Drafts" : "Send via Gmail");

function updateSendButton(btn, d) {
  const ok = Boolean(state.sources.gmail) && !d.sent;
  btn.innerHTML = `${gmailMark(14)} ${d.sent ? (d.sentMode === "draft" ? "Saved to Drafts" : "Sent") : sendLabel()}`;
  btn.disabled = !ok;
  btn.title = state.sources.gmail ? "" : "Connect Gmail to send from your account";
}

function confirmSend(d) {
  const drafts = gmailSendMode() === "drafts";
  const from = state.sources.gmail?.account?.email || "your Gmail";
  const view = $("#sendView");
  view.innerHTML = `<h3>${drafts ? "Save this reply to your Gmail Drafts?" : "Send this reply from your Gmail?"}</h3>
    <div class="mail-head">From: <b>${esc(from)}</b><br/>To: <b>${esc(d.to)}</b><br/>Subject: <b>${esc(d.subject)}</b></div>
    <div class="mail-body">${esc(d.body)}</div>
    ${drafts ? `<p class="muted">The online version can't send email directly, so this puts the reply in your Gmail <b>Drafts</b>. Open Gmail and click Send.</p>` : `<p class="muted">This sends a real email right away. Check the text first.</p>`}
    <p id="sendErr" class="err hidden"></p>
    <div class="dialog-actions">
      <button type="button" class="ghost" data-cancel>Cancel</button>
      <button type="button" class="approve" data-go>${gmailMark(14)} ${drafts ? "Save to Drafts" : "Send now"}</button>
    </div>`;
  view.querySelector("[data-cancel]").onclick = () => $("#sendDialog").close();
  const go = view.querySelector("[data-go]");
  go.onclick = async () => {
    go.disabled = true;
    go.textContent = drafts ? "Saving…" : "Sending…";
    const res = await fetch("/api/gmail/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: d.to, subject: d.subject, body: d.body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      $("#sendErr").textContent = data.error || "Something went wrong.";
      $("#sendErr").classList.remove("hidden");
      go.disabled = false;
      go.innerHTML = `${gmailMark(14)} Try again`;
      return;
    }
    d.sent = true;
    d.sentMode = data.mode;
    $("#sendDialog").close();
    renderAll();
    toast(data.mode === "draft" ? "Saved to your Gmail Drafts. Open Gmail to send it." : `Sent to ${d.to}`);
  };
  $("#sendDialog").showModal();
}

// ------------------------------------------------------------------ accessibility

const canSpeak = "speechSynthesis" in window;

function speak(text) {
  if (!canSpeak) return toast("Read aloud isn't supported in this browser");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/\*\*/g, "").replace(/[•#]/g, ""));
  u.lang = "en-GB";
  u.rate = 0.95;
  u.onend = u.onerror = () => { if (!speechSynthesis.speaking) stopSpeaking(); };
  setPressed($("#speakBtn"), true);
  $("#speakBtn").innerHTML = `${icon("stop", 14)} Stop reading`;
  speechSynthesis.speak(u);
}

function stopSpeaking() {
  if (canSpeak) speechSynthesis.cancel();
  setPressed($("#speakBtn"), false);
  $("#speakBtn").innerHTML = `${icon("speaker", 15)} Read aloud`;
}

function taskSentence(t) {
  const due = t.due ? `, due ${friendlyDate(t.due).replace(/(\d{2}):(\d{2})/, "at $1:$2")}` : "";
  return `${t.title}${due}. ${t.priority} priority.`;
}

function speakDay() {
  const open = state.tasks.filter((t) => t.status !== "rejected" && !t.done)
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  if (!open.length && !state.briefing) return speak("You have nothing to do yet. Press Process inbox first.");
  const top = open.slice(0, 5).map((t, i) => `${i + 1}. ${taskSentence(t)}`).join(" ");
  const flags = state.flags.filter((f) => f.kind === "suspicious").length;
  speak(`You have ${open.length} task${open.length === 1 ? "" : "s"}. ${top}${flags ? ` Warning: ${flags} suspicious email${flags > 1 ? "s were" : " was"} flagged. Don't click links in ${flags > 1 ? "them" : "it"}.` : ""}`);
}

function setPressed(btn, on) {
  btn.setAttribute("aria-pressed", String(on));
  btn.classList.toggle("on", on);
}

function setupA11y() {
  $("#speakBtn").innerHTML = `${icon("speaker", 15)} Read aloud`;
  $("#largeBtn").innerHTML = `${icon("textSize", 15)} Large text`;
  $("#simpleBtn").innerHTML = `${icon("simple", 15)} Simple mode`;
  $("#speakBtn").addEventListener("click", () => {
    if (canSpeak && speechSynthesis.speaking) return stopSpeaking();
    state.briefing ? speak(state.briefing) : speakDay();
  });
  const toggles = { large: $("#largeBtn"), simple: $("#simpleBtn") };
  for (const [cls, btn] of Object.entries(toggles)) {
    const on = localStorage.getItem(`a11y-${cls}`) === "1";
    document.body.classList.toggle(cls, on);
    setPressed(btn, on);
    btn.addEventListener("click", () => {
      const now = !document.body.classList.contains(cls);
      document.body.classList.toggle(cls, now);
      setPressed(btn, now);
      localStorage.setItem(`a11y-${cls}`, now ? "1" : "0");
      if (cls === "simple") { showTab("board"); renderBoard(); }
      toast(`${cls === "large" ? "Large text" : "Simple mode"} ${now ? "on" : "off"}`);
    });
  }
}

function renderBriefing() {
  const el = $("#tab-briefing");
  if (!state.briefing) {
    el.innerHTML = `<div class="empty">When the agent finishes, it writes you a short briefing here.</div>`;
    return;
  }
  const md = esc(state.briefing).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^[-*] (.*)$/gm, "• $1");
  setTimeout(() => el.querySelector("[data-speak-brief]")?.addEventListener("click", () => speak(state.briefing)));
  const waText = `My inbox briefing (Inbox Zero Agent)\n\n${state.briefing.replace(/\*\*/g, "*")}`.slice(0, 1800);
  el.innerHTML = `<div class="brief-actions"><button type="button" class="a11y-btn speak-brief" data-speak-brief aria-label="Read the briefing aloud">${icon("speaker", 16)} Read briefing aloud</button><a class="a11y-btn wa-btn" href="https://wa.me/?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener" aria-label="Send the briefing to WhatsApp">${waMark(16)} Send to WhatsApp</a></div><div class="briefing">${md.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`).join("")}</div>`;
}

// ------------------------------------------------------------------ export

const emailLookup = (id) => state.emails.find((e) => e.id === id);
const emailSubject = (id) => emailLookup(id)?.subject || id;
const emailSender = (id) => (emailLookup(id)?.from || id).replace(/<.*>/, "").trim();
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "event";

function exportICS() {
  const includeTasks = $("#icsIncludeTasks").checked;
  const ok = (x) => x.status === "approved";
  const ics = buildICS({ events: state.events.filter(ok), tasks: includeTasks ? state.tasks.filter((t) => ok(t) && t.due && !t.done) : [] }, emailLookup);
  downloadFile("inbox-agent.ics", ics, "text/calendar");
  toast("Calendar file downloaded. Open it to import into Calendar.");
}

async function copyMarkdown() {
  const lines = ["# To-do from inbox", ""];
  for (const t of state.tasks.filter((x) => x.status === "approved").sort((a, b) => PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority])) {
    lines.push(`- [${t.done ? "x" : " "}] **${t.title}** (${t.priority}${t.due ? `, due ${t.due.replace("T", " ")}` : ""})${t.details ? ` - ${t.details}` : ""}`);
  }
  await navigator.clipboard.writeText(lines.join("\n"));
  toast("Tasks copied as Markdown");
}

// ------------------------------------------------------------------ email sources

function resetResults() {
  Object.assign(state, { tasks: [], events: [], flags: [], noAction: [], drafts: [], briefing: "", toolCalls: 0 });
  $("#log").innerHTML = `<li class="log-empty">Select emails and press <b>Process inbox</b>.</li>`;
  renderAll();
}

const isExtra = (e) => /^[pf]/.test(e.id); // pasted or uploaded emails

// Rebuild the inbox from connected accounts plus any pasted/uploaded emails.
function composeInbox() {
  const extras = state.emails.filter(isExtra);
  const fromSources = [state.sources.gmail, state.sources.outlook].filter(Boolean).flatMap((s) => s.emails);
  fromSources.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  state.emails = [...extras, ...fromSources];
  state.selected = new Set(state.emails.map((e) => e.id));
  const el = $("#sourceInfo");
  const rows = Object.entries(state.sources).filter(([, v]) => v).map(([k, v]) =>
    `<div class="row"><span>${k === "gmail" ? `${gmailMark(12)} Gmail` : `${outlookMark(12)} Outlook`} · <b>${esc(v.account?.email || "")}</b> · ${v.emails.length} emails (read-only)</span><button class="src" data-disconnect="${k}">disconnect</button></div>`);
  el.innerHTML = rows.join("");
  el.classList.toggle("hidden", !rows.length);
  el.querySelectorAll("[data-disconnect]").forEach((b) => b.addEventListener("click", () => disconnectSource(b.dataset.disconnect)));
  resetResults();
}

async function loadSample() {
  const inbox = await fetch("/api/inbox").then((r) => r.json());
  state.sources = { gmail: null, outlook: null };
  state.emails = inbox.emails;
  state.selected = new Set(inbox.emails.map((e) => e.id));
  $("#sourceInfo").classList.add("hidden");
  resetResults();
  toast("Sample inbox loaded");
}

async function disconnectSource(kind) {
  await fetch(`/api/${kind}/disconnect`, { method: "POST" });
  state.sources[kind] = null;
  kind === "gmail" ? refreshGmailButton() : refreshOutlookButton();
  if (!state.sources.gmail && !state.sources.outlook && !state.emails.some(isExtra)) return loadSample();
  composeInbox();
}

// Gmail (read-only, IMAP with an app password, via the local server)
async function refreshGmailButton() {
  const st = await fetch("/api/gmail/status").then((r) => r.json()).catch(() => null);
  $("#gmailBtn").innerHTML = `${state.sources.gmail ? icon("refresh", 13) : gmailMark(15)} ${state.sources.gmail ? "Reload Gmail" : "Connect Gmail"}`;
  return st;
}

async function gmailClick() {
  const st = await fetch("/api/gmail/status").then((r) => r.json()).catch(() => null);
  if (st?.configured) return connectGmail({});
  openGmailForm();
}

function openGmailForm(error) {
  $("#gmailErr").textContent = error || "";
  $("#gmailErr").classList.toggle("hidden", !error);
  $("#gmailDialog").showModal();
}

async function gmailSubmit(ev) {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const btn = $("#gmailSubmit");
  btn.disabled = true;
  btn.textContent = "Connecting…";
  const ok = await connectGmail({ user: f.get("user"), pass: f.get("pass") });
  btn.disabled = false;
  btn.textContent = "Connect & load 20 emails";
  if (ok) { ev.target.reset(); $("#gmailDialog").close(); }
}

async function connectGmail(body) {
  toast("Loading your latest Gmail emails…");
  const res = await fetch("/api/gmail/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) { openGmailForm(data.error); return false; }
  state.sources.gmail = { account: data.account, emails: data.emails, sendMode: data.sendMode };
  composeInbox();
  refreshGmailButton();
  toast(`Loaded ${data.emails.length} emails from Gmail`);
  return true;
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => /\.(eml|txt)$/i.test(f.name) || f.type === "message/rfc822");
  if (!files.length) return toast("Drop .eml files (in Outlook.com: open the email, ⋯ > Download)");
  let added = 0;
  for (const f of files) {
    const e = parseEml(await f.text(), f.name);
    const id = `f${Date.now().toString(36)}${added}`;
    state.emails.unshift({ id, ...e, date: e.date || new Date().toISOString().slice(0, 16) });
    state.selected.add(id);
    added++;
  }
  renderInbox();
  toast(`Added ${added} email${added > 1 ? "s" : ""}. Untick any you don't want, then Process inbox.`);
}

// Outlook (read-only, via the local server and Microsoft Graph)
let outlookPoll = null;

async function refreshOutlookButton() {
  const st = await fetch("/api/outlook/status").then((r) => r.json()).catch(() => null);
  $("#outlookBtn").innerHTML = `${st?.state === "connected" ? icon("refresh", 13) : outlookMark(15)} ${st?.state === "connected" ? "Reload Outlook" : "Connect Outlook"}`;
  return st;
}

async function outlookClick() {
  const st = await refreshOutlookButton();
  if (st?.state === "connected") return loadOutlook(st.account);
  const view = $("#outlookView");
  $("#outlookDialog").showModal();
  if (!st?.configured) {
    view.innerHTML = `<h3>${outlookMark(20)} Outlook support is built in</h3>
      <p class="muted">The Outlook connector (Microsoft Graph, read-only) is part of the app. This deployment just hasn't been given a Microsoft sign-in ID yet. Once an admin adds one, you sign in with a short code and your latest 20 emails load next to Gmail.</p>
      <p class="muted">Setup: register a free app in Microsoft Entra and set <code>MS_CLIENT_ID</code> (see the README). Meanwhile, use Gmail or <b>.eml files</b>.</p>
      <div class="dialog-actions"><button class="ghost" data-close>Close</button></div>`;
    view.querySelector("[data-close]").onclick = () => $("#outlookDialog").close();
    return;
  }
  view.innerHTML = `<h3>Connect Outlook</h3><p class="muted"><span class="spinner"></span>Getting a sign-in code from Microsoft…</p>`;
  const res = await fetch("/api/outlook/connect", { method: "POST" });
  const data = await res.json();
  if (!res.ok) return showOutlookError(data.error);
  showDeviceCode(data.device);
  clearInterval(outlookPoll);
  outlookPoll = setInterval(async () => {
    if (!$("#outlookDialog").open) return clearInterval(outlookPoll);
    const s2 = await fetch("/api/outlook/status").then((r) => r.json());
    if (s2.state === "connected") {
      clearInterval(outlookPoll);
      $("#outlookDialog").close();
      refreshOutlookButton();
      loadOutlook(s2.account);
    } else if (s2.state === "error") {
      clearInterval(outlookPoll);
      showOutlookError(s2.error);
    }
  }, 2500);
}

function showDeviceCode(device) {
  const view = $("#outlookView");
  view.innerHTML = `<h3>Sign in to Outlook</h3>
    <ol class="steps">
      <li>Click <b>Copy code & open Microsoft</b>.</li>
      <li>Paste the code, sign in with your Outlook account (personal, student or work), and click <b>Accept</b>. The app can only <b>read</b> your mail.</li>
      <li>Come back here. Your latest 20 emails load automatically.</li>
    </ol>
    <div class="code-box">${esc(device.user_code)}</div>
    <p class="muted"><span class="spinner"></span>Waiting for you to sign in…</p>
    <div class="dialog-actions">
      <button class="ghost" data-close>Cancel</button>
      <button class="primary" data-open>Copy code & open Microsoft</button>
    </div>`;
  view.querySelector("[data-close]").onclick = () => { clearInterval(outlookPoll); $("#outlookDialog").close(); };
  view.querySelector("[data-open]").onclick = async () => {
    try { await navigator.clipboard.writeText(device.user_code); } catch {}
    window.open(device.verification_uri, "_blank", "noopener");
  };
}

function showOutlookError(msg) {
  const view = $("#outlookView");
  view.innerHTML = `<h3>Couldn't connect Outlook</h3><p class="err">${esc(msg)}</p>
    <p class="muted">You can still add real emails with <b>.eml files</b>.</p>
    <div class="dialog-actions"><button class="ghost" data-close>Close</button><button class="primary" data-retry>Try again</button></div>`;
  view.querySelector("[data-close]").onclick = () => $("#outlookDialog").close();
  view.querySelector("[data-retry]").onclick = outlookClick;
}

async function loadOutlook(account) {
  toast("Loading your latest Outlook emails…");
  const res = await fetch("/api/outlook/messages?top=20");
  const data = await res.json();
  if (!res.ok) { $("#outlookDialog").showModal(); return showOutlookError(data.error); }
  state.sources.outlook = { account, emails: data.emails };
  composeInbox();
  toast(`Loaded ${data.emails.length} emails from Outlook`);
}

init().catch((err) => {
  console.error(err);
  toast(`Failed to load: ${err.message}`);
});
