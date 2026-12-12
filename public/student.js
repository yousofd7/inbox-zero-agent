// Student features in the browser: saved board, phone navigation, settings
// (timetable, calendars, morning summary, account) and calendar buttons.
import { icon, gmailMark, outlookMark, waMark, googleMark } from "/icons.js";
import { go, onPage, currentPage } from "/nav.js";

let C = null; // shared helpers from app.js
const PHONE = window.matchMedia("(max-width: 760px)");
export const isPhone = () => PHONE.matches;

const api = async (path, opts = {}) => {
  const res = await fetch(path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  if (res.status === 401) { location.href = "/login"; throw new Error("Please sign in again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
  return data;
};

// ------------------------------------------------------------------ saved board

let saveTimer = null;
let saving = Promise.resolve();

function boardPayload() {
  const s = C.state;
  const ids = new Set([...s.tasks, ...s.events, ...s.flags, ...s.drafts, ...s.noAction, ...(s.groups || []), ...(s.payments || [])].map((x) => x.email_id));
  const emails = [...ids].map((id) => C.emailLookup(id)).filter(Boolean).map(({ id, from, subject, date, source }) => ({ id, from, subject, date, source }));
  return { tasks: s.tasks.map(({ at, ...t }) => t), events: s.events, flags: s.flags, noAction: s.noAction, drafts: s.drafts, briefing: s.briefing, groups: s.groups, payments: s.payments, plan: s.plan, weeks: s.weeks, work: s.work, emails };
}

export function scheduleSave() {
  if (!C) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 800);
}

export function flushSave() {
  clearTimeout(saveTimer);
  saving = saving.then(() => api("/api/me/board", { method: "PUT", body: boardPayload() })).catch((err) => console.warn("Save failed:", err.message));
  return saving;
}

// When the inbox changes or is processed again: keep what the student already
// approved or ticked off (and morning-run proposals not yet reviewed), drop the rest.
export function keepFromBoard(s, replacingIds = new Set()) {
  const keepItem = (x) => x.status === "approved" || x.done || (x.fromMorning && x.status === "proposed" && !replacingIds.has(x.email_id));
  const tasks = s.tasks.filter(keepItem);
  const events = s.events.filter(keepItem);
  const drafts = s.drafts.filter((d) => !d.sent && ((/^m/.test(d.email_id) && !replacingIds.has(d.email_id)) || /^[xqw]/.test(d.id)));
  const groups = (s.groups || []).filter((g) => !replacingIds.has(g.email_id));
  const payments = (s.payments || []).filter((p) => !replacingIds.has(p.email_id));
  const flags = s.flags.filter((f) => f.fresh && !replacingIds.has(f.email_id));
  // Email ids like g01 are reused for different emails next time, so give kept
  // items their own copy of the email details.
  const remap = new Map();
  const fix = (x) => {
    if (!x.email_id || /^(b|m)/.test(x.email_id)) return x;
    if (!remap.has(x.email_id)) {
      const e = C.emailLookup(x.email_id);
      const nid = `b${Date.now().toString(36)}${remap.size}`;
      remap.set(x.email_id, nid);
      if (e) s.boardEmails.set(nid, { id: nid, from: e.from, subject: e.subject, date: e.date, source: e.source, body: e.body });
    }
    return { ...x, email_id: remap.get(x.email_id) };
  };
  return { tasks: tasks.map(fix), events: events.map(fix), drafts: drafts.map(fix), flags: flags.map(fix), noAction: [], groups: groups.map(fix), payments: payments.map(fix) };
}

// ------------------------------------------------------------------ calendar buttons

const pad = (n) => String(n).padStart(2, "0");
const parseLocal = (s) => { const [d, t = "00:00"] = s.split("T"); const [y, m, dd] = d.split("-").map(Number); const [h, mi] = t.split(":").map(Number); return new Date(y, m - 1, dd, h, mi); };
const fmtLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function entryOf(x) {
  const notes = [x.notes, x.details, "Added by Inbox Zero Agent"].filter(Boolean).join("\n");
  if (x.start && x.end) return { title: x.title, start: x.start, end: x.end, location: x.location || "", notes };
  if (x.due?.includes("T")) return { title: `Due: ${x.title}`, start: fmtLocal(new Date(parseLocal(x.due) - 30 * 60000)), end: x.due, location: "", notes };
  if (x.due) { const n = parseLocal(x.due); n.setDate(n.getDate() + 1); return { title: `Due: ${x.title}`, allDay: true, date: x.due, next: fmtLocal(n).slice(0, 10), notes, location: "" }; }
  return null;
}

function googleLink(e) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";
  const z = (iso) => iso.replace(/[-:]/g, "") + "00";
  const dates = e.allDay ? `${e.date.replace(/-/g, "")}/${e.next.replace(/-/g, "")}` : `${z(e.start)}/${z(e.end)}`;
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates, details: e.notes, location: e.location, ctz: tz });
  return `https://calendar.google.com/calendar/render?${q}`;
}

function outlookLink(e) {
  const acct = C.state.sources.outlook?.account?.email || "";
  const personal = /@(outlook|hotmail|live|msn)\./i.test(acct);
  const base = personal ? "https://outlook.live.com" : "https://outlook.office.com";
  const q = new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: e.title, body: e.notes, location: e.location,
    startdt: e.allDay ? e.date : `${e.start}:00`, enddt: e.allDay ? e.next : `${e.end}:00`, allday: e.allDay ? "true" : "false" });
  return `${base}/calendar/0/deeplink/compose?${q}`;
}

// Small "Google" / "Outlook" links on an approved item: opens the calendar with
// the event filled in. Works with no setup at all.
export function calendarLinks(x) {
  const e = entryOf(x);
  if (!e) return "";
  const done = x.synced || {};
  return `<a class="cal-link" href="${C.esc(googleLink(e))}" target="_blank" rel="noopener" title="Open Google Calendar with this filled in">${googleMark(12)} ${done.google ? "In Google" : "Google"}</a>` +
    `<a class="cal-link" href="${C.esc(outlookLink(e))}" target="_blank" rel="noopener" title="Open Outlook Calendar with this filled in">${outlookMark(12)} ${done.outlook ? "In Outlook" : "Outlook"}</a>`;
}

function approvedForCalendar(target) {
  const s = C.state;
  return [...s.events.filter((e) => e.status === "approved"), ...s.tasks.filter((t) => t.status === "approved" && t.due && !t.done)].filter((x) => !x.synced?.[target]);
}

export function renderCalendarButtons() {
  if (!C) return;
  const cfg = C.state.config;
  const g = document.getElementById("gcalAllBtn");
  const o = document.getElementById("ocalAllBtn");
  const ng = approvedForCalendar("google").length;
  const no = approvedForCalendar("outlook").length;
  g.classList.toggle("hidden", !cfg.googleCalendar);
  if (cfg.googleCalendar) {
    const connected = C.state.user?.googleCalendar;
    g.innerHTML = `${googleMark(13)} ${connected ? `Add to Google (${ng})` : "Connect Google Calendar"}`;
    g.disabled = connected ? !ng : false;
    g.title = connected ? "Add approved events and deadlines to your Google Calendar" : "Connect once, then approved items go into your Google Calendar in one tap";
  }
  const outlookOn = cfg.outlookCalendar && Boolean(C.state.sources.outlook);
  o.classList.toggle("hidden", !outlookOn);
  if (outlookOn) {
    o.innerHTML = `${outlookMark(13)} Add to Outlook (${no})`;
    o.disabled = !no;
  }
}

async function addAll(target) {
  const items = approvedForCalendar(target);
  if (target === "google" && !C.state.user?.googleCalendar) {
    await flushSave();
    location.href = "/api/calendar/google/start";
    return;
  }
  if (!items.length) return C.toast("Approve some items first");
  const btn = document.getElementById(target === "google" ? "gcalAllBtn" : "ocalAllBtn");
  btn.disabled = true;
  btn.textContent = "Adding…";
  try {
    const { results } = await api(`/api/calendar/${target}`, { method: "POST", body: { items } });
    let ok = 0;
    const errs = [];
    for (const r of results) {
      const x = items.find((i) => String(i.id) === String(r.id));
      if (r.ok && x) { x.synced = { ...(x.synced || {}), [target]: true }; ok++; } else if (!r.ok) errs.push(r.error);
    }
    C.toast(ok ? `Added ${ok} item${ok === 1 ? "" : "s"} to ${target === "google" ? "Google" : "Outlook"} Calendar${errs.length ? `. ${errs.length} failed: ${errs[0]}` : ""}` : `Couldn't add: ${errs[0] || "unknown error"}`);
  } catch (err) {
    C.toast(err.message);
    if (/connect/i.test(err.message) && target === "google") { C.state.user.googleCalendar = false; }
  }
  C.renderAll();
}

// ------------------------------------------------------------------ timetable

export function timetableUpcoming(list, days = 14) {
  const now = new Date();
  const today = fmtLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate())).slice(0, 10);
  const until = fmtLocal(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)).slice(0, 10);
  return (list || []).filter((e) => e.start.slice(0, 10) >= today && e.start.slice(0, 10) < until);
}

// ------------------------------------------------------------------ phone navigation

export function setView(v) { go(v); }

// ------------------------------------------------------------------ settings

function hourOptions(sel) {
  let h = "";
  for (let i = 5; i <= 11; i++) h += `<option value="${i}" ${i === sel ? "selected" : ""}>${pad(i)}:00</option>`;
  return h;
}

function since(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function renderSettings() {
  const s = C.state;
  const u = s.user || {};
  const cfg = s.config;
  const m = u.settings?.morning || {};
  const wa = u.settings?.whatsapp || {};
  const tt = u.timetable;
  const connectedMail = s.sources.gmail ? "gmail" : s.sources.outlook ? "outlook" : null;
  const emailRoute = u.mailboxSaved === "gmail" ? "straight into your Gmail inbox" : cfg.emailProvider ? `to ${C.esc(u.email)}` : null;
  const view = document.getElementById("settingsView");
  view.innerHTML = `

    <section class="set">
      <h4>${icon("user", 15)} Your account</h4>
      <p>Signed in as <b>${C.esc(u.email || "")}</b>. Your board, timetable and settings are private to you and saved on the server${cfg.storage === "postgres" ? "" : cfg.storageTemporary ? " <span class=\"warn\">(but this server has no database yet, so they can be wiped when it restarts)</span>" : " (in a file on this computer)"}.</p>
      <label class="row-label">Your first name <input id="setName" value="${C.esc(u.name || "")}" maxlength="80" autocomplete="given-name" /></label>
      <div class="set-actions">
        <button type="button" class="small" data-save-name>Save name</button>
        <form method="post" action="/auth/logout" class="inline"><button class="small ghost">${icon("logout", 13)} Sign out</button></form>
        <button type="button" class="small ghost" data-toggle="pwBox">Change password</button>
        <button type="button" class="small ghost danger" data-toggle="delBox">Delete account</button>
      </div>
      <div id="pwBox" class="subbox hidden">
        <label>Current password <input type="password" id="pwOld" autocomplete="current-password" /></label>
        <label>New password (8+ characters) <input type="password" id="pwNew" autocomplete="new-password" /></label>
        <button type="button" class="small primary" data-change-pw>Change password</button>
      </div>
      <div id="delBox" class="subbox hidden">
        <p class="warn">This deletes your account, board, timetable and saved logins for good. It can't be undone.</p>
        <label>Type your email to confirm <input id="delConfirm" autocomplete="off" /></label>
        <button type="button" class="small danger-solid" data-delete>Delete my account</button>
      </div>
    </section>

    <section class="set">
      <h4>${icon("calendar", 15)} Your timetable</h4>
      ${tt ? `<p class="ok-line">${icon("check", 13)} ${tt.count} upcoming classes and deadlines${tt.name ? ` from <b>${C.esc(tt.name)}</b>` : ""}. Updated ${since(tt.updated)}${tt.url ? ", and refreshed every morning" : ""}.</p>` : `<p>Add your university timetable so the app can spot clashes and put today's classes in your morning summary.</p>`}
      <label class="row-label">Calendar link (https:// or webcal://)
        <input id="ttUrl" type="url" inputmode="url" placeholder="Paste your timetable or Moodle calendar link" autocomplete="off" />
      </label>
      <div class="set-actions">
        <button type="button" class="small primary" data-tt-url>${icon("link", 13)} Add link</button>
        <button type="button" class="small" data-tt-file>${icon("upload", 13)} Upload .ics file</button>
        ${tt ? `<button type="button" class="small ghost" data-tt-remove>Remove</button>` : ""}
        <input type="file" id="ttFile" accept=".ics,text/calendar" hidden />
      </div>
      <details class="help"><summary>Where do I find my timetable link?</summary>
        <ul>
          <li><b>University timetable:</b> on your uni's timetable page or app, look for <i>Subscribe</i>, <i>Sync</i>, <i>Calendar feed</i>, <i>iCal</i> or <i>Export</i>, and copy the link.</li>
          <li><b>Moodle deadlines:</b> Calendar → <i>Import or export calendars</i> → <i>Export calendar</i> → choose <i>All events</i> and <i>Recent and next 60 days</i> → <i>Get calendar URL</i>.</li>
          <li><b>Blackboard:</b> Calendar → settings (gear) → <i>Share calendar</i> → copy the iCal link.</li>
          <li><b>Canvas:</b> Calendar → <i>Calendar Feed</i> (bottom right).</li>
        </ul>
        <p class="muted">The link is private to you, like a password. It's only used to read your timetable.</p>
      </details>
      ${tt?.error ? `<p class="err">Last refresh failed: ${C.esc(tt.error)}</p>` : ""}
      <p id="ttMsg" class="muted" role="status"></p>
    </section>

    <section class="set">
      <h4>${icon("checkSquare", 15)} Add to your calendar</h4>
      ${cfg.googleCalendar
        ? u.googleCalendar
          ? `<p class="ok-line">${googleMark(14)} Google Calendar is connected. Use <b>Add to Google</b> above your to-do list.</p><button type="button" class="small ghost" data-gcal-off>Disconnect Google Calendar</button>`
          : `<p>Connect once, then approved items go into your Google Calendar with one tap.</p><button type="button" class="small google-cal" data-gcal-on>${googleMark(15)} Connect Google Calendar</button>`
        : `<p>Every approved item has <b>Google</b> and <b>Outlook</b> buttons that open your calendar with the event filled in. You just press Save.</p>`}
      ${cfg.outlookCalendar ? `<p class="muted">${outlookMark(13)} Outlook: ${s.sources.outlook ? "connected, so <b>Add to Outlook</b> adds everything at once." : "connect Outlook in the Inbox to add everything at once."}</p>` : ""}
    </section>

    <section class="set">
      <h4>${icon("sun", 15)} Morning summary</h4>
      <p>Each morning the app checks your new email, updates your board, and sends you a short summary of today's classes, deadlines and anything new.</p>
      <label class="switch"><input type="checkbox" id="mOn" ${m.enabled ? "checked" : ""} /> <span>Send me a morning summary</span></label>
      <div class="grid2">
        <label>Time <select id="mHour">${hourOptions(Number(m.hour) || 7)}</select></label>
        <div class="checks">
          <label class="switch"><input type="checkbox" id="mEmail" ${m.email !== false ? "checked" : ""} /> <span>By email</span></label>
          <label class="switch"><input type="checkbox" id="mWa" ${m.whatsapp ? "checked" : ""} /> <span>By WhatsApp</span></label>
        </div>
      </div>
      <p class="muted">${emailRoute ? `Email goes ${emailRoute}.` : "Email: save your Gmail connection below (it puts the summary straight into your inbox), or use WhatsApp."}</p>

      <div class="subbox">
        <b>Which inbox to check</b>
        ${u.mailboxSaved
          ? `<p class="ok-line">${icon("check", 13)} Your ${u.mailboxSaved === "gmail" ? "Gmail" : "Outlook"} is saved for the morning run (encrypted). <button type="button" class="src" data-forget-mail>Forget it</button></p>`
          : `<p class="muted">Nothing saved, so the summary only uses your board and timetable.</p>`}
        ${connectedMail ? `<button type="button" class="small" data-save-mail>${connectedMail === "gmail" ? gmailMark(13) : outlookMark(13)} Use my connected ${connectedMail === "gmail" ? "Gmail" : "Outlook"}</button>
          <p class="muted">This saves your ${connectedMail === "gmail" ? "Gmail app password" : "Outlook sign-in"} on the server, encrypted, so the app can read new email while you're away. You can forget it any time${connectedMail === "gmail" ? ", or revoke the app password in your Google account" : ""}.</p>` : `<p class="muted">Connect Gmail (app password) or Outlook on the Inbox page first, then come back here.</p>`}
      </div>

      <div class="subbox wa-box">
        <b>${waMark(14)} WhatsApp</b>
        <p class="wa-off-note" ${m.whatsapp ? "hidden" : ""}>WhatsApp is off. Tick <b>By WhatsApp</b> above to get your summary there.</p>
        <label>Your WhatsApp number, with country code <input id="waPhone" type="tel" inputmode="tel" placeholder="+44 7700 900123" value="${C.esc(wa.phone || "")}" autocomplete="tel" /></label>
        <label>Your CallMeBot key <input id="waKey" inputmode="numeric" autocomplete="off" placeholder="${wa.hasKey ? "Saved. Type a new one to change it" : "e.g. 123456"}" /></label>
        <details class="help"><summary>How do I get a key? (1 minute, free)</summary>
          <ol>
            <li>Open <a href="https://www.callmebot.com/blog/free-api-whatsapp-messages/" target="_blank" rel="noopener">CallMeBot's WhatsApp page</a> and add the phone number it shows to your contacts.</li>
            <li>Send it this WhatsApp message: <code>I allow callmebot to send me messages</code></li>
            <li>It replies with your key. Paste it above.</li>
          </ol>
          <p class="muted">CallMeBot is a free service run by someone else. It's fine for trying this out, but it can be slow now and then.</p>
        </details>
      </div>

      <div class="set-actions">
        <button type="button" class="small primary" data-save-morning>Save morning settings</button>
        <button type="button" class="small" data-test-morning>Send me one now</button>
      </div>
      ${u.lastMorning ? `<p class="muted">Last summary: ${since(u.lastMorning.at)}${u.lastMorning.sent?.length ? `, sent by ${C.esc(u.lastMorning.sent.join(" and "))}` : ""}.${u.lastMorning.errors?.length ? ` <span class="err">${C.esc(u.lastMorning.errors.join(" "))}</span>` : ""}</p>` : ""}
      ${!cfg.morningPinger && m.enabled ? `<p class="muted">Note for the app owner: the daily wake-up isn't set up yet (CRON_SECRET), so summaries only go out while the app is awake. See the README.</p>` : ""}
      <pre id="morningPreview" class="preview hidden"></pre>
    </section>

    <section class="set">
      <h4>${icon("eye", 15)} Display and reading</h4>
      ${displayHTML()}
      <p class="muted">On your phone, use your browser's <b>Share → Add to Home Screen</b> (iPhone) or <b>⋮ → Add to Home screen</b> (Android) to open it like an app.</p>
    </section>
    <section class="set">
      <h4>${icon("heart", 15)} Support</h4>
      <p>When your week gets heavy, the app points you to support. Add your uni's Student Support or Wellbeing page so it's one tap away.</p>
      <label class="row-label">Your uni's support page <input id="setSupport" type="url" placeholder="https://www.youruni.ac.uk/wellbeing" value="${C.esc(u.settings?.supportUrl || "")}" /></label>
      <div class="set-actions"><button type="button" class="small" data-save-support>Save link</button></div>
      <p class="muted">Also free in the UK: <a href="https://studentspace.org.uk" target="_blank" rel="noopener">Student Space</a>, <a href="https://www.samaritans.org" target="_blank" rel="noopener">Samaritans</a> (call 116 123) and <a href="https://giveusashout.org" target="_blank" rel="noopener">Shout</a> (text SHOUT to 85258).</p>
    </section>
    <p class="muted foot-links"><a href="/welcome">About this app</a> · <a href="/privacy.html">Privacy</a> · <a href="/terms.html">Terms</a></p>`;
  wireSettings(view);
}

function displayHTML() {
  const A = C.a11y;
  const p = A.get();
  const { RATES, LAYOUTS, TEXT_STEPS, THEMES } = A.choices;
  const opt = (list, cur) => list.map((x) => `<option value="${x.id}" ${String(x.id) === String(cur) ? "selected" : ""}>${C.esc(x.name)}</option>`).join("");
  return `
      <div class="disp-grid">
        <label>Theme <select id="dTheme">${opt(THEMES, p.theme)}</select></label>
        <div class="disp-text"><span class="lbl">Text size</span>
          <div class="a11y-stepper big">
            <button type="button" class="a11y-btn" data-text="-1" aria-label="Make text smaller">${icon("down", 16)} A</button>
            <span class="text-size-label" aria-live="polite">${Math.round(TEXT_STEPS[p.text] * 100)}%</span>
            <button type="button" class="a11y-btn" data-text="1" aria-label="Make text bigger"><span class="a-big">A</span> ${icon("up", 16)}</button>
          </div>
        </div>
        <label>Read-aloud voice <select id="dVoice">${A.voiceRows().map((r) => `<option value="${r.id}" ${p.voice === r.id ? "selected" : ""}>${C.esc(r.name)} (${C.esc(r.detail)})</option>`).join("")}</select></label>
        <label>Reading speed <select id="dRate">${opt(RATES, p.rate)}</select></label>
        <label>Simple mode <select id="dLayout"><option value="off" ${!p.simple ? "selected" : ""}>Off (full app)</option>${LAYOUTS.map((l) => `<option value="${l.id}" ${p.simple && p.layout === l.id ? "selected" : ""}>${C.esc(l.name)}</option>`).join("")}</select></label>
      </div>
      <div class="set-actions">
        <button type="button" class="a11y-btn" data-try-voice>${icon("speaker", 14)} Read my briefing</button>
      </div>
      <p class="muted">Changing the voice or speed starts reading your briefing. Voices come from your device, so they differ between phones and computers.</p>`;
}

function wireDisplay(view) {
  const A = C.a11y;
  const redo = () => { const sec = view.querySelector("#dTheme").closest(".set"); sec.querySelector(".disp-grid").parentElement.innerHTML = `<h4>${icon("eye", 15)} Display and reading</h4>${displayHTML()}<p class="muted">On your phone, use your browser's <b>Share → Add to Home Screen</b> (iPhone) or <b>⋮ → Add to Home screen</b> (Android) to open it like an app.</p>`; wireDisplay(view); };
  view.querySelector("#dTheme").addEventListener("change", (e) => A.set({ theme: e.target.value }));
  view.querySelector("#dVoice").addEventListener("change", (e) => { A.set({ voice: e.target.value }); A.readOut(); });
  view.querySelector("#dRate").addEventListener("change", (e) => { A.set({ rate: Number(e.target.value) }); A.readOut(); });
  view.querySelector("#dLayout").addEventListener("change", (e) => A.set(e.target.value === "off" ? { simple: false } : { simple: true, layout: e.target.value }));
  view.querySelectorAll("[data-text]").forEach((b) => b.addEventListener("click", () => { A.textStep(Number(b.dataset.text)); redo(); }));
  view.querySelector("[data-try-voice]").addEventListener("click", () => A.readOut());
}

function wireSettings(view) {
  wireDisplay(view);
  const s = C.state;
  const on = (sel, fn) => view.querySelector(sel)?.addEventListener("click", fn);
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (err) { C.toast(err.message); } finally { btn.disabled = false; } };
  on("[data-save-support]", async () => {
    const v = view.querySelector("#setSupport").value.trim();
    if (v && !/^https:\/\//i.test(v)) return C.toast("Paste the full link, starting with https://");
    try { s.user = await api("/api/me/settings", { method: "POST", body: { supportUrl: v } }); C.toast(v ? "Saved" : "Removed"); C.renderAll(); renderSettings(); } catch (err) { C.toast(err.message); }
  });
  view.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => view.querySelector(`#${b.dataset.toggle}`).classList.toggle("hidden")));

  on("[data-save-name]", (ev) => busy(ev.currentTarget, async () => { s.user = await api("/api/me/settings", { method: "POST", body: { name: view.querySelector("#setName").value } }); C.toast("Saved"); renderAccountButton(); }));
  on("[data-change-pw]", (ev) => busy(ev.currentTarget, async () => {
    await api("/api/me/password", { method: "POST", body: { current: view.querySelector("#pwOld").value, next: view.querySelector("#pwNew").value } });
    C.toast("Password changed");
    view.querySelector("#pwBox").classList.add("hidden");
  }));
  on("[data-delete]", (ev) => busy(ev.currentTarget, async () => {
    await api("/api/me/delete", { method: "POST", body: { confirm: view.querySelector("#delConfirm").value } });
    location.href = "/signup";
  }));

  const ttDone = (data, msg) => {
    s.user = data;
    s.timetable = data.events || s.timetable;
    C.toast(msg);
    C.renderAll();
    renderSettings();
  };
  on("[data-tt-url]", (ev) => busy(ev.currentTarget, async () => {
    const url = view.querySelector("#ttUrl").value.trim();
    if (!url) throw new Error("Paste your calendar link first.");
    view.querySelector("#ttMsg").textContent = "Reading your timetable…";
    const data = await api("/api/me/timetable", { method: "POST", body: { url } });
    ttDone(data, `Timetable added: ${data.events.length} upcoming items`);
  }));
  on("[data-tt-file]", () => view.querySelector("#ttFile").click());
  view.querySelector("#ttFile").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      const data = await api("/api/me/timetable", { method: "POST", body: { ics: await f.text(), filename: f.name } });
      ttDone(data, `Timetable added: ${data.events.length} upcoming items`);
    } catch (err) { C.toast(err.message); }
  });
  on("[data-tt-remove]", (ev) => busy(ev.currentTarget, async () => { s.user = await api("/api/me/timetable", { method: "DELETE" }); s.timetable = []; C.renderAll(); renderSettings(); }));

  on("[data-gcal-on]", async () => { await flushSave(); location.href = "/api/calendar/google/start"; });
  on("[data-gcal-off]", (ev) => busy(ev.currentTarget, async () => { s.user = await api("/api/calendar/google/disconnect", { method: "POST" }); C.renderAll(); renderSettings(); }));

  on("[data-save-mail]", (ev) => busy(ev.currentTarget, async () => {
    s.user = await api("/api/me/mailbox", { method: "POST", body: { kind: s.sources.gmail ? "gmail" : "outlook" } });
    C.toast("Saved for the morning run");
    renderSettings();
  }));
  on("[data-forget-mail]", (ev) => busy(ev.currentTarget, async () => { s.user = await api("/api/me/mailbox", { method: "DELETE" }); C.toast("Forgotten"); renderSettings(); }));

  const morningBody = () => {
    const key = view.querySelector("#waKey").value.trim();
    return {
      morning: { enabled: view.querySelector("#mOn").checked, hour: Number(view.querySelector("#mHour").value), email: view.querySelector("#mEmail").checked, whatsapp: view.querySelector("#mWa").checked },
      whatsapp: { phone: view.querySelector("#waPhone").value, ...(key ? { key } : {}) },
    };
  };
  view.querySelector("#mWa").addEventListener("change", (ev) => { const note = view.querySelector(".wa-off-note"); if (note) note.hidden = ev.target.checked; });
  on("[data-save-morning]", (ev) => busy(ev.currentTarget, async () => {
    const body = morningBody();
    if (body.morning.whatsapp && (!body.whatsapp.phone || (!body.whatsapp.key && !s.user.settings.whatsapp.hasKey))) throw new Error("For WhatsApp, add your number and your CallMeBot key.");
    s.user = await api("/api/me/settings", { method: "POST", body });
    C.toast(body.morning.enabled ? `Morning summary on, at ${pad(body.morning.hour)}:00` : "Morning summary off");
    renderSettings();
  }));
  on("[data-test-morning]", (ev) => busy(ev.currentTarget, async () => {
    s.user = await api("/api/me/settings", { method: "POST", body: morningBody() });
    await flushSave();
    ev.currentTarget.textContent = "Sending…";
    const r = await api("/api/me/morning/test", { method: "POST", body: {} });
    s.user = r.user;
    const b = await api("/api/me/board");
    if (b?.tasks) { C.state.tasks = b.tasks; C.state.events = b.events || []; C.state.flags = b.flags || []; C.state.drafts = b.drafts || []; for (const e of b.emails || []) C.state.boardEmails.set(e.id, e); C.renderAll(); }
    renderSettings();
    const pre = document.getElementById("morningPreview");
    pre.textContent = r.text;
    pre.classList.remove("hidden");
    pre.scrollIntoView({ behavior: "smooth", block: "nearest" });
    C.toast(r.sent.length ? `Sent by ${r.sent.join(" and ")}` : r.errors[0] || "Here's your summary (not sent: turn on email or WhatsApp)");
  }));
}

function openSettings() { go("settings"); }

function renderAccountButton() {
  const u = C.state.user || {};
  const letter = (u.name || u.email || "?").trim()[0]?.toUpperCase() || "?";
  const b = document.getElementById("accountBtn");
  b.innerHTML = `<span class="avatar">${C.esc(letter)}</span><span class="acct-label">${icon("settings", 14)} Settings</span>`;
}

// ------------------------------------------------------------------ setup

export function setupStudent(ctx) {
  C = ctx;
  renderAccountButton();
  document.getElementById("accountBtn").addEventListener("click", openSettings);
  document.getElementById("gcalAllBtn").addEventListener("click", () => addAll("google"));
  document.getElementById("ocalAllBtn").addEventListener("click", () => addAll("outlook"));
  onPage((p) => { if (p === "settings") renderSettings(); });

  // Messages after coming back from Google, or after signing up
  const q = new URLSearchParams(location.search);
  if (q.get("calendar") || q.get("welcome")) history.replaceState(null, "", location.pathname);
  if (q.get("calendar") === "google") { C.state.user.googleCalendar = true; C.toast("Google Calendar connected. Tap Add to Google to add your approved items."); go("tasks"); }
  if (q.get("calendar") === "error") C.toast(q.get("msg") || "Couldn't connect Google Calendar.");
  if (q.get("welcome")) {
    document.getElementById("welcomeDialog").showModal();
    document.getElementById("welcomeOk").addEventListener("click", () => document.getElementById("welcomeDialog").close());
  }

  const banner = document.getElementById("banner");
  if (C.state.config.storageTemporary) {
    banner.innerHTML = `${icon("alert", 14)} Test server: there's no database yet, so accounts and boards are wiped when the server restarts.`;
    banner.classList.remove("hidden");
  }
  if (C.state.tasks.some((t) => t.fromMorning && t.status === "proposed")) {
    const n = [...C.state.tasks, ...C.state.events].filter((x) => x.fromMorning && x.status === "proposed").length;
    setTimeout(() => C.toast(`${n} new item${n === 1 ? "" : "s"} from this morning's check are waiting for you`), 600);
  }
  window.addEventListener("pagehide", () => { if (saveTimer) { clearTimeout(saveTimer); navigator.sendBeacon?.("/api/me/board-beacon", new Blob([JSON.stringify(boardPayload())], { type: "application/json" })); } });
}
