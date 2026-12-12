// Smart email writer: ready-made emails students often need to send.
// Pick a template, fill in a few boxes, and the email is written for you.
// Works with no AI at all; with Claude on there's also "Polish with Claude".
import { icon } from "/icons.js";

let C = null;
let current = "tutor_help";
let tone = "polite";
let values = {};
let lastPolished = null;

const longDate = (iso) => (iso ? new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "");
const or = (v, ph) => (v && String(v).trim() ? String(v).trim() : `[${ph}]`);
const sign = (f) => (C.state.user?.name ? C.state.user.name.split(" ")[0] : "[your name]");
const greet = (f, formal) => {
  const n = (f.toName || "").trim();
  if (!n) return formal ? "Dear [name]," : "Hi [name],";
  return formal ? `Dear ${n},` : `Hi ${n.replace(/^(dr|prof|professor)\.?\s+/i, "") === n ? n.split(" ")[0] : n},`;
};
const close = (formal) => (formal ? "Kind regards," : "Thanks,");

export const TEMPLATES = {
  tutor_help: {
    name: "Ask a tutor for help",
    hint: "Stuck on a topic or assignment? Ask your tutor or module leader.",
    fields: ["toName", "toEmail", "module", "topic", "when"],
    labels: { topic: "What you're stuck on", when: "When you're free (optional)" },
    subject: (f) => `Question about ${or(f.module, "module")}${f.topic ? `: ${f.topic}` : ""}`,
    body: (f, formal) => `${greet(f, formal)}\n\nI'm a student on ${or(f.module, "module")}. I'm finding ${or(f.topic, "the topic")} difficult and I'd really appreciate some help.\n\nCould you recommend something I could read, or would it be possible to come to your office hours?${f.when ? ` I'm free ${f.when}.` : ""}\n\n${close(formal)}\n${sign(f)}`,
  },
  extension: {
    name: "Ask for an extension",
    hint: "If you're ill or something's going on. Many unis also have an extenuating circumstances form.",
    fields: ["toName", "toEmail", "module", "item", "date", "reason", "days"],
    labels: { item: "Assignment", date: "Current deadline", reason: "Why (short)", days: "Extra days needed" },
    subject: (f) => `Extension request: ${or(f.item, "assignment")}`,
    body: (f, formal) => `${greet(f, true)}\n\nI'm writing to ask whether I could have a short extension for ${or(f.item, "the assignment")} on ${or(f.module, "module")}, which is due ${f.date ? longDate(f.date) : "[deadline]"}.\n\n${or(f.reason, "Say briefly why, for example illness or a family situation")}.\n\nWould an extra ${or(f.days, "number of")} days be possible? I'm happy to fill in an extenuating circumstances form or send evidence if needed.\n\nThank you for your understanding.\n\nBest wishes,\n${sign(f)}`,
  },
  absence: {
    name: "Absence note",
    hint: "Tell your lecturer or school you'll miss a class.",
    fields: ["toName", "toEmail", "module", "date", "reason"],
    labels: { date: "Date you'll miss", reason: "Why (short)" },
    subject: (f) => `Absence on ${f.date ? longDate(f.date) : "[date]"}: ${or(f.module, "module")}`,
    body: (f, formal) => `${greet(f, formal)}\n\nI'm sorry, but I won't be able to attend ${or(f.module, "the class")} on ${f.date ? longDate(f.date) : "[date]"} because ${or(f.reason, "reason")}.\n\nI'll catch up on the materials on Moodle. Please let me know if there's anything I should do before the next session.\n\n${close(formal)}\n${sign(f)}`,
  },
  meeting: {
    name: "Book a meeting",
    hint: "With your personal tutor, supervisor or careers adviser.",
    fields: ["toName", "toEmail", "topic", "when"],
    labels: { topic: "What it's about", when: "Times that suit you" },
    subject: (f) => `Meeting request${f.topic ? `: ${f.topic}` : ""}`,
    body: (f, formal) => `${greet(f, formal)}\n\nCould we meet to talk about ${or(f.topic, "topic")}? It should only take 20 to 30 minutes.\n\nI'm free ${or(f.when, "times that suit you")}, but I'm happy to fit around you, in person or online.\n\n${close(formal)}\n${sign(f)}`,
  },
  feedback: {
    name: "Ask about feedback or a mark",
    hint: "Understand a mark and how to do better next time.",
    fields: ["toName", "toEmail", "module", "item"],
    labels: { item: "Assignment or exam" },
    subject: (f) => `Feedback on ${or(f.item, "assignment")}`,
    body: (f, formal) => `${greet(f, formal)}\n\nThank you for marking ${or(f.item, "my assignment")} for ${or(f.module, "module")}. I've read the feedback and I'd like to understand how I could improve next time.\n\nCould you tell me the one or two things that would make the biggest difference, or would it be possible to talk it through briefly?\n\n${close(formal)}\n${sign(f)}`,
  },
  reference: {
    name: "Ask for a reference",
    hint: "For a job, internship or placement.",
    fields: ["toName", "toEmail", "item", "date"],
    labels: { item: "Job or course you're applying for", date: "Reference needed by" },
    subject: (f) => `Reference request: ${or(f.item, "application")}`,
    body: (f, formal) => `${greet(f, true)}\n\nI'm applying for ${or(f.item, "the role")} and I'd be very grateful if you could act as one of my referees. The reference would be needed by ${f.date ? longDate(f.date) : "[date]"}.\n\nI can send you my CV and the job description to make it easier. Please don't worry if you're not able to.\n\nKind regards,\n${sign(f)}`,
  },
  shift_swap: {
    name: "Swap a work shift",
    hint: "When a shift clashes with a lecture, exam or deadline.",
    fields: ["toName", "toEmail", "date", "time", "reason"],
    labels: { toName: "Manager's name", date: "Shift date", time: "Shift time", reason: "What it clashes with" },
    subject: (f) => `Shift swap on ${f.date ? longDate(f.date) : "[date]"}`,
    body: (f, formal) => `${greet(f, formal)}\n\nI'm down for ${or(f.time, "the shift")} on ${f.date ? longDate(f.date) : "[date]"}, but it clashes with ${or(f.reason, "a lecture")}. Could I swap it with someone, or start later that day?\n\nI'm happy to pick up another shift that week to make up for it.\n\n${close(formal)}\n${sign(f)}`,
  },
  time_off: {
    name: "Ask work for time off",
    hint: "For exams or a heavy deadline week.",
    fields: ["toName", "toEmail", "date", "dateTo", "reason"],
    labels: { toName: "Manager's name", date: "From", dateTo: "Until", reason: "Why (short)" },
    subject: () => "Time off request",
    body: (f, formal) => `${greet(f, formal)}\n\nCould I have some time off from ${f.date ? longDate(f.date) : "[date]"} to ${f.dateTo ? longDate(f.dateTo) : "[date]"}? ${or(f.reason, "I have exams that week")}.\n\nI'm telling you early so there's time to cover my shifts, and I'm happy to work extra before or after.\n\n${close(formal)}\n${sign(f)}`,
  },
};

const FIELD = {
  toName: { label: "Their name", type: "text", ph: "e.g. Dr Carter" },
  toEmail: { label: "Their email", type: "email", ph: "name@uni.ac.uk" },
  module: { label: "Module", type: "text", ph: "e.g. Software Engineering" },
  topic: { label: "Topic", type: "text", ph: "e.g. normalisation in databases" },
  item: { label: "Assignment", type: "text", ph: "e.g. Essay 2" },
  date: { label: "Date", type: "date" },
  dateTo: { label: "Until", type: "date" },
  time: { label: "Time", type: "text", ph: "e.g. 10:00-14:00" },
  reason: { label: "Reason", type: "text", ph: "Keep it short" },
  days: { label: "Extra days", type: "number", ph: "e.g. 5" },
  when: { label: "When you're free", type: "text", ph: "e.g. Tuesday after 2pm" },
};

function contacts() {
  const seen = new Map();
  for (const e of [...C.state.emails, ...C.state.boardEmails.values()]) {
    const m = (e.from || "").match(/^(.*?)\s*<([^>]+)>/);
    if (!m || /no-?reply|do-?not-?reply|moodle|blackboard|promo|deals/i.test(m[2])) continue;
    if (C.state.flags.some((f) => f.email_id === e.id && f.kind === "suspicious")) continue;
    seen.set(m[2].toLowerCase(), m[1].trim());
  }
  return [...seen].map(([email, name]) => ({ email, name }));
}

function build() {
  const t = TEMPLATES[current];
  const formal = tone === "formal";
  return { subject: t.subject(values), body: t.body(values, formal), to: (values.toEmail || "").trim() };
}

export function openWriter(template, preset = {}) {
  current = TEMPLATES[template] ? template : current;
  values = { ...preset };
  lastPolished = null;
  C.go("replies");
  renderWriter(true);
  document.getElementById("writer")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function renderWriter(open = false) {
  const el = document.getElementById("writer");
  if (!el || !C) return;
  const t = TEMPLATES[current];
  const ppl = contacts();
  const out = lastPolished || build();
  const wasOpen = el.querySelector("details")?.open;
  el.innerHTML = `<details class="wk-card writer" ${open || wasOpen ? "open" : ""}>
    <summary><h3>${icon("note", 16)} Write an email</h3><span class="muted">Templates for tutors, extensions, absence notes, work and more</span></summary>
    <div class="wr-templates" role="radiogroup" aria-label="Email type">${Object.entries(TEMPLATES).map(([k, v]) => `<button type="button" class="chip-btn ${k === current ? "on" : ""}" data-tpl="${k}" aria-pressed="${k === current}">${C.esc(v.name)}</button>`).join("")}</div>
    <p class="muted small-note">${C.esc(t.hint)}</p>
    <div class="wr-grid">
      <div class="wr-form">
        ${t.fields.map((k) => {
          const f = FIELD[k];
          const label = t.labels?.[k] || f.label;
          return `<label>${C.esc(label)}<input data-f="${k}" type="${f.type}" ${f.ph ? `placeholder="${C.esc(f.ph)}"` : ""} value="${C.esc(values[k] || "")}" ${k === "toEmail" ? `list="wrContacts" autocomplete="off"` : ""} /></label>`;
        }).join("")}
        <datalist id="wrContacts">${ppl.map((p) => `<option value="${C.esc(p.email)}">${C.esc(p.name)}</option>`).join("")}</datalist>
        <div class="seg wr-tone" role="radiogroup" aria-label="Tone">${[["polite", "Friendly"], ["formal", "Formal"]].map(([k, n]) => `<label><input type="radio" name="wrTone" value="${k}" ${tone === k ? "checked" : ""}/><span>${n}</span></label>`).join("")}</div>
      </div>
      <div class="wr-preview">
        <label>Subject<input id="wrSubject" value="${C.esc(out.subject)}" /></label>
        <label>Email<textarea id="wrBody" rows="12">${C.esc(out.body)}</textarea></label>
        <p class="muted small-note">Words in [square brackets] are for you to fill in.</p>
        <div class="wk-actions">
          <button type="button" class="small primary" data-wr="add">${icon("plus", 13)} Add to Replies</button>
          <button type="button" class="small" data-wr="copy">${icon("copy", 13)} Copy</button>
          <a class="btn-link" data-wr="mailto">${icon("mail", 13)} Open in email app</a>
          ${C.state.config?.live ? `<button type="button" class="small" data-wr="polish">${icon("bolt", 13)} Polish with Claude</button>` : ""}
        </div>
      </div>
    </div>
  </details>`;
  wireWriter(el);
}

function wireWriter(el) {
  const subj = el.querySelector("#wrSubject");
  const body = el.querySelector("#wrBody");
  const mail = el.querySelector('[data-wr="mailto"]');
  const setMail = () => { mail.href = `mailto:${encodeURIComponent((values.toEmail || "").trim())}?subject=${encodeURIComponent(subj.value)}&body=${encodeURIComponent(body.value)}`; };
  setMail();
  const refresh = () => { lastPolished = null; const o = build(); subj.value = o.subject; body.value = o.body; setMail(); };
  el.querySelectorAll("[data-tpl]").forEach((b) => b.addEventListener("click", () => { current = b.dataset.tpl; lastPolished = null; renderWriter(true); }));
  el.querySelectorAll("[data-f]").forEach((i) => i.addEventListener("input", () => {
    values[i.dataset.f] = i.value;
    if (i.dataset.f === "toEmail") { const p = contacts().find((c) => c.email === i.value.toLowerCase()); if (p && !values.toName) { values.toName = p.name; const n = el.querySelector('[data-f="toName"]'); if (n) n.value = p.name; } }
    refresh();
  }));
  el.querySelectorAll('input[name="wrTone"]').forEach((r) => r.addEventListener("change", () => { tone = r.value; refresh(); }));
  subj.addEventListener("input", setMail);
  body.addEventListener("input", setMail);
  el.querySelector('[data-wr="add"]').addEventListener("click", () => {
    C.state.drafts.unshift({ id: `w${Date.now().toString(36)}`, email_id: "", to: (values.toEmail || "").trim(), subject: subj.value, body: body.value, sent: false, written: true });
    C.toast("Added to your replies below. Check it, then send it yourself.");
    C.renderAll();
  });
  el.querySelector('[data-wr="copy"]').addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(`Subject: ${subj.value}\n\n${body.value}`); C.toast("Email copied"); } catch { C.toast("Couldn't copy here"); }
  });
  el.querySelector('[data-wr="polish"]')?.addEventListener("click", async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true; b.textContent = "Polishing…";
    try {
      const res = await fetch("/api/polish", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject: subj.value, body: body.value, purpose: TEMPLATES[current].name }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't polish it");
      lastPolished = { subject: data.subject || subj.value, body: data.body || body.value };
      renderWriter(true);
      C.toast("Polished. Check it reads like you.");
    } catch (err) { C.toast(err.message); b.disabled = false; b.innerHTML = `${icon("bolt", 13)} Polish with Claude`; }
  });
}

export function setupWriter(ctx) { C = ctx; }
