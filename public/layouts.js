// The simple-mode layouts. Each one shows the same tasks and events in a
// different, calmer way. The "Today list" layout is drawn by app.js itself.
// Buttons use the same data-* attributes as the normal board (data-decide,
// data-done, data-speak-task), so app.js wires them up the same way.

let focusIndex = 0;
const pad = (n) => String(n).padStart(2, "0");

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function dayDiff(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const t = new Date();
  return Math.round((new Date(y, m - 1, d) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 86400000);
}

export function openTasks(state) {
  return state.tasks
    .filter((t) => t.status !== "rejected" && !t.done)
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || ({ high: 0, medium: 1, low: 2 }[a.priority] - { high: 0, medium: 1, low: 2 }[b.priority]));
}

function urgency(t) {
  if (!t.due) return "later";
  const d = dayDiff(t.due);
  return d <= 0 ? "now" : d <= 2 ? "soon" : "later";
}

function head(C, title, sub = "") {
  return `<div class="simple-head"><div><h2>${title}</h2>${sub ? `<p class="simple-sub">${sub}</p>` : ""}</div>
    <div class="simple-head-actions"><button type="button" class="a11y-btn" data-speak-all>${C.icon("speaker", 16)} Read my day</button>
    <button type="button" class="a11y-btn" data-pick-layout>${C.icon("simple", 16)} Change layout</button></div></div>`;
}

function decideButtons(C, x, big = false) {
  if (x.status !== "proposed") return "";
  return `<div class="decide ${big ? "decide-big" : ""}"><button type="button" class="yes" data-decide="${x.id}" data-to="approved">${C.icon("check", 16)} Keep it</button><button type="button" class="no" data-decide="${x.id}" data-to="rejected">${C.icon("x", 16)} Not needed</button></div>`;
}

const CAT_ICON = { Coursework: "note", Exam: "note", Clash: "alert", Job: "clock", Careers: "user", "Uni admin": "inbox", Deadline: "clock" };

// ---------------------------------------------------------------- one at a time
function focus(C) {
  const list = openTasks(C.state);
  if (!list.length) return head(C, "One at a time") + `<div class="focus-done">${C.icon("done", 56, "i-green")}<h3>All done!</h3><p>Nothing left on your list. Well done.</p></div>`;
  focusIndex = Math.min(Math.max(focusIndex, 0), list.length - 1);
  const t = list[focusIndex];
  const dots = list.length <= 12 ? `<div class="focus-dots" aria-hidden="true">${list.map((_, i) => `<span class="${i === focusIndex ? "on" : ""}"></span>`).join("")}</div>` : "";
  return head(C, "One at a time", `Task ${focusIndex + 1} of ${list.length}`) + `
    ${dots}
    <article class="focus-card u-${urgency(t)}" aria-live="polite">
      <div class="focus-when">${C.icon("clock", 20)} ${C.esc(C.friendlyDate(t.due))}</div>
      <h3>${C.esc(t.title)}</h3>
      ${t.details ? `<p>${C.esc(t.details)}</p>` : ""}
      <p class="focus-from">From ${C.esc(C.emailSender(t.email_id))}</p>
      ${decideButtons(C, t, true)}
      <div class="focus-actions">
        <button type="button" class="big-btn done-btn" data-focus-done="${t.id}">${C.icon("check", 22)} Done</button>
        <button type="button" class="big-btn" data-speak-task="${t.id}">${C.icon("speaker", 22)} Read it</button>
      </div>
    </article>
    <div class="focus-nav">
      <button type="button" class="big-btn ghost" data-focus-move="-1" ${focusIndex === 0 ? "disabled" : ""}>${C.icon("arrow", 20, "flip")} Back</button>
      <button type="button" class="big-btn ghost" data-focus-move="1" ${focusIndex >= list.length - 1 ? "disabled" : ""}>Next ${C.icon("arrow", 20)}</button>
    </div>`;
}

// ---------------------------------------------------------------- timeline
function timeline(C) {
  const s = C.state;
  const today = todayIso();
  const now = new Date();
  const nowHm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const items = [
    ...[...(s.existingCalendar || []), ...(s.timetable || [])].filter((e) => e.start.slice(0, 10) === today).map((e) => ({ time: e.allDay ? "" : e.start.slice(11, 16), end: e.allDay ? "" : e.end?.slice(11, 16), title: e.title, sub: e.location || "", kind: "class" })),
    ...s.events.filter((e) => e.status !== "rejected" && e.start.slice(0, 10) === today).map((e) => ({ time: e.start.slice(11, 16), end: e.end.slice(11, 16), title: e.title, sub: e.location || "", kind: "event", ref: e })),
    ...s.tasks.filter((t) => t.status !== "rejected" && t.due && t.due.slice(0, 10) <= today).map((t) => ({ time: t.due.includes("T") && t.due.slice(0, 10) === today ? t.due.slice(11, 16) : "", title: t.title, sub: t.due.slice(0, 10) < today ? "Overdue" : "Deadline", kind: "task", ref: t })),
  ];
  const timed = items.filter((i) => i.time).sort((a, b) => a.time.localeCompare(b.time));
  const untimed = items.filter((i) => !i.time);
  let html = head(C, "My day", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }));
  if (!items.length) html += `<div class="empty">Nothing on today. Coming up is below.</div>`;
  if (untimed.length) html += `<div class="tl-allday"><h3>Any time today</h3>${untimed.map((i) => row(C, i)).join("")}</div>`;
  if (timed.length) {
    html += `<ol class="timeline">`;
    let nowShown = false;
    for (const i of timed) {
      if (!nowShown && i.time > nowHm) { html += `<li class="tl-now"><span>Now ${nowHm}</span></li>`; nowShown = true; }
      html += `<li class="tl-item k-${i.kind} ${i.time < nowHm && (i.end || i.time) < nowHm ? "past" : ""}"><span class="tl-time">${i.time}${i.end ? `<small>${i.end}</small>` : ""}</span><div class="tl-body">${row(C, i)}</div></li>`;
    }
    if (!nowShown) html += `<li class="tl-now"><span>Now ${nowHm}</span></li>`;
    html += `</ol>`;
  }
  const next = openTasks(s).filter((t) => t.due && dayDiff(t.due) >= 1 && dayDiff(t.due) <= 3);
  if (next.length) html += `<div class="tl-next"><h3>Next few days</h3>${next.map((t) => `<div class="tl-next-item"><b>${C.esc(C.friendlyDate(t.due))}</b> ${C.esc(t.title)}</div>`).join("")}</div>`;
  return html;
}

function row(C, i) {
  const label = { class: "Class", event: "Event", task: i.sub === "Overdue" ? "Overdue" : "Due" }[i.kind];
  const done = i.ref && i.kind === "task" ? `<label class="tl-check"><input type="checkbox" data-done="${i.ref.id}" ${i.ref.done ? "checked" : ""}/> Done</label>` : "";
  return `<div class="tl-row ${i.ref?.done ? "is-done" : ""}"><span class="tl-tag">${label}</span><div><div class="tl-title">${C.esc(i.title)}</div>${i.sub && i.kind !== "task" ? `<div class="tl-sub">${C.esc(i.sub)}</div>` : ""}${i.ref ? decideButtons(C, i.ref) : ""}</div>${done}</div>`;
}

// ---------------------------------------------------------------- big tiles
function tiles(C) {
  const list = openTasks(C.state);
  let html = head(C, "Your tasks", `${list.length} to do`);
  if (!list.length) return html + `<div class="focus-done">${C.icon("done", 56, "i-green")}<h3>All done!</h3></div>`;
  html += `<div class="tile-legend"><span class="u-now">Today</span><span class="u-soon">Next 2 days</span><span class="u-later">Later</span></div><div class="tiles">`;
  for (const t of list) {
    html += `<article class="tile u-${urgency(t)}">
      <div class="tile-ic">${C.icon(CAT_ICON[t.category] || "checkSquare", 30)}</div>
      <h3>${C.esc(t.title)}</h3>
      <div class="tile-when">${C.esc(C.friendlyDate(t.due))}</div>
      ${decideButtons(C, t)}
      <div class="tile-actions">
        <button type="button" class="big-btn done-btn" data-focus-done="${t.id}">${C.icon("check", 18)} Done</button>
        <button type="button" class="big-btn" data-speak-task="${t.id}" aria-label="Read this task aloud">${C.icon("speaker", 18)}</button>
      </div>
    </article>`;
  }
  return html + `</div>`;
}

// ---------------------------------------------------------------- easy read
function easy(C) {
  const list = openTasks(C.state);
  const when = (t) => {
    if (!t.due) return "There is no deadline.";
    const d = dayDiff(t.due);
    const time = t.due.includes("T") ? ` by ${t.due.slice(11, 16)}` : "";
    if (d < 0) return `This was due ${-d} day${d === -1 ? "" : "s"} ago. Do it as soon as you can.`;
    if (d === 0) return `Do this today${time}.`;
    if (d === 1) return `Do this tomorrow${time}.`;
    return `Do this by ${new Date(`${t.due.slice(0, 10)}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}${time}.`;
  };
  let html = head(C, "Things to do", list.length ? `You have ${list.length} thing${list.length === 1 ? "" : "s"} to do.` : "");
  if (!list.length) return html + `<p class="easy-p">You have nothing to do. Well done.</p>`;
  const scams = C.state.flags.filter((f) => f.kind === "suspicious").length;
  if (scams) html += `<p class="easy-warn">${C.icon("alert", 20)} Be careful. ${scams} email${scams === 1 ? " looks" : "s look"} like a trick to get your details. Do not click links in ${scams === 1 ? "it" : "them"}.</p>`;
  html += `<ol class="easy-list">${list.map((t) => `<li>
    <p class="easy-title">${C.esc(t.title)}.</p>
    <p class="easy-p">${when(t)}${t.priority === "high" ? " This is important." : ""}</p>
    ${decideButtons(C, t)}
    <div class="easy-actions"><label class="easy-check"><input type="checkbox" data-done="${t.id}"/> I have done this</label>
    <button type="button" class="a11y-btn" data-speak-task="${t.id}">${C.icon("speaker", 16)} Read</button></div>
  </li>`).join("")}</ol>`;
  return html;
}

const RENDER = { focus, timeline, tiles, easy };

export function renderLayout(layout, C) {
  return RENDER[layout]?.(C) ?? null;
}

// Extra buttons only some layouts have.
export function wireLayout(el, C) {
  el.querySelectorAll("[data-focus-move]").forEach((b) => b.addEventListener("click", () => { focusIndex += Number(b.dataset.focusMove); C.rerender(); }));
  el.querySelectorAll("[data-focus-done]").forEach((b) => b.addEventListener("click", () => {
    const t = C.state.tasks.find((x) => x.id === b.dataset.focusDone);
    if (!t) return;
    t.done = true;
    C.toast(`Done: ${t.title}`);
    C.renderAll();
  }));
  el.querySelector("[data-pick-layout]")?.addEventListener("click", (ev) => C.openLayoutPicker(ev.currentTarget));
}
