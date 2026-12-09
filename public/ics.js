// Minimal RFC 5545 (.ics) writer. Times are "floating" local times, so they
// import at the same wall-clock time in whatever time zone the calendar uses.

const escText = (s) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Fold lines longer than 75 octets (continuation lines start with a space).
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = "";
  let curLen = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    if (curLen + len > (out.length ? 74 : 75)) { out.push(cur); cur = ""; curLen = 0; }
    cur += ch;
    curLen += len;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dt = (iso) => iso.replace(/[-:]/g, "") + (iso.length === 16 ? "00" : "");
const dateOnly = (iso) => iso.slice(0, 10).replace(/-/g, "");

function nextDay(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const n = new Date(Date.UTC(y, m - 1, d + 1));
  return n.toISOString().slice(0, 10).replace(/-/g, "");
}

function addMinutes(iso, mins) {
  const [d, t] = iso.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const x = new Date(Date.UTC(y, mo - 1, da, h, mi + mins));
  return x.toISOString().slice(0, 16);
}

function sourceLine(email) {
  return email ? `\n\nFrom email: "${email.subject}" (${email.from})` : "";
}

export function buildICS({ events = [], tasks = [] }, lookupEmail = () => null) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Inbox Zero Agent//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  const now = stamp();

  for (const e of events) {
    const tentative = /^tentative/i.test(e.title);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.id}-${now}@inbox-agent`,
      `DTSTAMP:${now}`,
      `DTSTART:${dt(e.start)}`,
      `DTEND:${dt(e.end)}`,
      `SUMMARY:${escText(e.title)}`,
      `DESCRIPTION:${escText((e.notes || "") + sourceLine(lookupEmail(e.email_id)))}`,
      `STATUS:${tentative ? "TENTATIVE" : "CONFIRMED"}`,
    );
    if (e.location) lines.push(`LOCATION:${escText(e.location)}`);
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escText(e.title)}`, "TRIGGER:-PT15M", "END:VALARM", "END:VEVENT");
  }

  // Deadlines become calendar entries (most calendar apps ignore VTODO).
  for (const t of tasks) {
    if (!t.due) continue;
    const timed = t.due.includes("T");
    lines.push("BEGIN:VEVENT", `UID:${t.id}-${now}@inbox-agent`, `DTSTAMP:${now}`);
    if (timed) lines.push(`DTSTART:${dt(addMinutes(t.due, -30))}`, `DTEND:${dt(t.due)}`);
    else lines.push(`DTSTART;VALUE=DATE:${dateOnly(t.due)}`, `DTEND;VALUE=DATE:${nextDay(t.due)}`, "TRANSP:TRANSPARENT");
    lines.push(
      `SUMMARY:${escText(`✅ Due: ${t.title}`)}`,
      `DESCRIPTION:${escText(`Priority: ${t.priority}${t.details ? `\n${t.details}` : ""}${sourceLine(lookupEmail(t.email_id))}`)}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escText(t.title)}`, `TRIGGER:${timed ? "-PT1H" : "PT9H"}`, "END:VALARM",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function downloadFile(name, content, type) {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
