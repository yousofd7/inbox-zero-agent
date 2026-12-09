// Smoke test: runs the agent in mock mode over the sample inbox and checks the
// output, then validates the .ics writer. No API key needed.
import assert from "node:assert/strict";
process.env.TZ ||= "Europe/London";
const { buildSampleInbox } = await import("../src/sample-emails.js");
const { runMock } = await import("../src/agent.js");
const { buildICS } = await import("../public/ics.js");

const { emails, existingCalendar, briefing } = buildSampleInbox();
const events = [];
const state = await runMock({ emails, existingCalendar, briefing, emit: (e) => events.push(e), speed: 1000 });

const errors = events.filter((e) => e.type === "tool_result" && !e.ok);
assert.equal(errors.length, 0, `tool errors: ${JSON.stringify(errors)}`);
const handled = new Set([...state.tasks, ...state.events, ...state.flags, ...state.noAction].map((x) => x.email_id));
for (const e of emails) assert.ok(handled.has(e.id), `email ${e.id} not handled`);
assert.ok(events.some((e) => e.type === "calendar_check" && e.conflicts.includes("1:1 with Priya")), "Acme call clash not detected");
assert.ok(state.drafts.some((d) => d.email_id === "e03" && /3pm/.test(d.body)), "no draft proposing 3pm to Daniel");
assert.ok(!state.drafts.some((d) => d.email_id === "e12"), "drafted a reply to phishing");
assert.ok(state.flags.some((f) => f.email_id === "e12" && f.kind === "suspicious"), "phishing not flagged");

// Pasted email goes through the rule-based extractor.
const pasted = [{ id: "p1", from: "Kim <kim@x.com>", subject: "Budget", date: "2026-01-01T09:00", body: "Could you send me the budget spreadsheet by tomorrow? Thanks" }];
const s2 = await runMock({ emails: pasted, existingCalendar: [], emit: () => {}, speed: 1000 });
assert.equal(s2.tasks.length, 1);
assert.equal(s2.drafts.length, 1);
assert.match(s2.drafts[0].body, /I'll send you the budget/);

const ics = buildICS({ events: state.events, tasks: state.tasks }, (id) => emails.find((e) => e.id === id));
assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n") && ics.trimEnd().endsWith("END:VCALENDAR"));
assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, state.events.length + state.tasks.filter((t) => t.due).length);
for (const line of ics.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75, `long line: ${line}`);

console.log(`OK: ${state.tasks.length} tasks, ${state.events.length} events, ${state.drafts.length} drafts, ${state.flags.length} flags, ${state.noAction.length} no-action, ics ${ics.length} bytes`);
