// Calendar page: a week view (Monday to Sunday) with classes, events,
// deadlines and study sessions. Use the arrows to move between weeks.

const pad = (n) => String(n).padStart(2, "0");
const parseLocal = (s) => { const [d, t = "00:00"] = s.split("T"); const [y, m, dd] = d.split("-").map(Number); const [h, mi] = t.split(":").map(Number); return new Date(y, m - 1, dd, h || 0, mi || 0); };
const dayISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

let offset = 0; // weeks from this week
const START = 8; // first hour shown
const END = 22; // last hour shown

function itemsFor(C, from, to) {
  const s = C.state;
  const inRange = (iso) => iso && iso.slice(0, 10) >= dayISO(from) && iso.slice(0, 10) < dayISO(to);
  const timed = [
    ...s.existingCalendar.map((e) => ({ ...e, kind: "class" })),
    ...(s.timetable || []).map((e) => ({ ...e, kind: "class", timetable: true })),
    ...s.events.filter((e) => e.status !== "rejected").map((e) => ({
      ...e,
      kind: e.study ? "study" : /^exam\b|exam:/i.test(e.title) ? "exam" : /^tentative/i.test(e.title) ? "tentative" : "event",
      proposed: e.status === "proposed",
    })),
  ].filter((e) => inRange(e.start));
  const allDay = timed.filter((e) => e.allDay || !e.end || !e.start.includes("T"));
  const blocks = timed.filter((e) => !allDay.includes(e));
  const deadlines = s.tasks.filter((t) => t.due && t.status !== "rejected" && !t.done && inRange(t.due))
    .map((t) => ({ title: t.title, start: t.due, email_id: t.email_id, kind: "deadline", proposed: t.status === "proposed" }));
  return { blocks, top: [...allDay, ...deadlines] };
}

// Side-by-side columns for overlapping blocks in one day.
function lanes(list) {
  const sorted = [...list].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const ends = [];
  for (const e of sorted) {
    let lane = ends.findIndex((end) => end <= e.start);
    if (lane === -1) { lane = ends.length; ends.push(e.end); } else ends[lane] = e.end;
    e._lane = lane;
  }
  for (const e of sorted) e._lanes = Math.max(1, ...sorted.filter((o) => o.start < e.end && e.start < o.end).map((o) => o._lane + 1));
  return sorted;
}

export function renderWeekView(C) {
  const el = document.getElementById("weekView");
  if (!el) return;
  const mon = addDays(mondayOf(new Date()), offset * 7);
  const sun = addDays(mon, 7);
  const { blocks, top } = itemsFor(C, mon, sun);
  const today = dayISO(new Date());
  const days = [...Array(7)].map((_, i) => addDays(mon, i));
  const label = `${mon.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${addDays(mon, 6).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  const hours = [...Array(END - START)].map((_, i) => START + i);
  const pos = (iso) => { const d = parseLocal(iso); return Math.min(Math.max((d.getHours() + d.getMinutes() / 60 - START) / (END - START), 0), 1); };
  const nowLine = (() => { const n = new Date(); const h = n.getHours() + n.getMinutes() / 60; return h >= START && h <= END ? ((h - START) / (END - START)) * 100 : null; })();

  el.innerHTML = `
    <div class="wv-head">
      <div class="wv-nav">
        <button type="button" class="small" data-wv="-1" aria-label="Previous week">${C.icon("arrow", 14, "flip")}</button>
        <button type="button" class="small" data-wv="0">This week</button>
        <button type="button" class="small" data-wv="1" aria-label="Next week">${C.icon("arrow", 14)}</button>
      </div>
      <b class="wv-label">${label}</b>
      <div class="wv-key"><span class="k-class">Class</span><span class="k-event">New</span><span class="k-tentative">Tentative</span><span class="k-study">Study</span><span class="k-exam">Exam</span><span class="k-deadline">Deadline</span></div>
    </div>
    <div class="wv-scroll"><div class="wv-grid">
      <div class="wv-corner"></div>
      ${days.map((d) => `<div class="wv-day-head ${dayISO(d) === today ? "today" : ""}"><span>${d.toLocaleDateString("en-GB", { weekday: "short" })}</span><b>${d.getDate()}</b></div>`).join("")}
      <div class="wv-allday-label">All day</div>
      ${days.map((d) => `<div class="wv-allday">${top.filter((e) => e.start.slice(0, 10) === dayISO(d)).map((e) =>
        `<button type="button" class="wv-chip k-${e.kind} ${e.proposed ? "proposed" : ""}" ${e.email_id ? `data-email="${C.esc(e.email_id)}"` : ""} title="${C.esc(e.title)}">${e.kind === "deadline" ? `Due${e.start.includes("T") ? ` ${e.start.slice(11, 16)}` : ""}: ` : ""}${C.esc(e.title)}</button>`).join("")}</div>`).join("")}
      <div class="wv-hours">${hours.map((h) => `<div class="wv-hour"><span>${pad(h)}:00</span></div>`).join("")}</div>
      ${days.map((d) => {
        const list = lanes(blocks.filter((e) => e.start.slice(0, 10) === dayISO(d)));
        return `<div class="wv-col ${dayISO(d) === today ? "today" : ""}">
          ${hours.map(() => `<div class="wv-slot"></div>`).join("")}
          ${dayISO(d) === today && nowLine !== null ? `<div class="wv-now" style="top:${nowLine}%"></div>` : ""}
          ${list.map((e) => {
            const t = pos(e.start) * 100;
            const h = Math.max((pos(e.end) - pos(e.start)) * 100, 2.2);
            const w = 100 / e._lanes;
            return `<button type="button" class="wv-ev k-${e.kind} ${e.proposed ? "proposed" : ""}" style="top:${t}%;height:${h}%;left:calc(${e._lane * w}% + 2px);width:calc(${w}% - 4px)" ${e.email_id ? `data-email="${C.esc(e.email_id)}"` : ""} title="${C.esc(`${e.start.slice(11, 16)}–${e.end.slice(11, 16)} ${e.title}${e.location ? ` (${e.location})` : ""}`)}">
              <b>${e.start.slice(11, 16)}</b> ${C.esc(e.title.replace(/^(TENTATIVE|Study):\s*/i, ""))}${e.location ? `<small>${C.esc(e.location)}</small>` : ""}</button>`;
          }).join("")}
        </div>`;
      }).join("")}
    </div></div>
    ${!blocks.length && !top.length ? `<p class="muted wv-empty">Nothing this week yet. Process your inbox, add your timetable in Settings, or plan study sessions on the Study page.</p>` : ""}`;
  el.querySelectorAll("[data-wv]").forEach((b) => b.addEventListener("click", () => { const v = Number(b.dataset.wv); offset = v === 0 ? 0 : offset + v; renderWeekView(C); }));
  el.querySelectorAll("[data-email]").forEach((b) => b.addEventListener("click", () => C.openEmail(b.dataset.email)));
}
