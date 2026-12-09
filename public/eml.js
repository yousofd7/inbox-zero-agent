// Small .eml parser (RFC 822 / MIME) for emails saved from Outlook.com,
// Gmail or any mail app. Extracts From, Subject, Date and a plain-text body.

function decodeWords(s) {
  // =?charset?B|Q?text?= encoded header words
  return s.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, text) => {
    try {
      const bytes = enc.toUpperCase() === "B"
        ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
        : qpBytes(text.replace(/_/g, " "));
      return new TextDecoder(cs).decode(bytes);
    } catch {
      return text;
    }
  });
}

function qpBytes(s) {
  const out = [];
  const t = s.replace(/=\r?\n/g, "");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) {
      out.push(parseInt(t.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(t.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

function splitHeadersBody(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  if (!m) return { headers: {}, body: raw };
  const head = raw.slice(0, m.index).replace(/\r?\n[ \t]+/g, " ");
  const headers = {};
  for (const line of head.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return { headers, body: raw.slice(m.index + m[0].length) };
}

function param(header = "", name) {
  const m = header.match(new RegExp(`${name}="?([^";]+)"?`, "i"));
  return m ? m[1] : null;
}

function decodeBody(body, headers) {
  const enc = (headers["content-transfer-encoding"] || "").toLowerCase();
  const charset = param(headers["content-type"], "charset") || "utf-8";
  let bytes;
  if (enc === "base64") {
    try { bytes = Uint8Array.from(atob(body.replace(/\s+/g, "")), (c) => c.charCodeAt(0)); } catch { return body; }
  } else if (enc === "quoted-printable") bytes = qpBytes(body);
  else return body;
  try { return new TextDecoder(charset).decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style").forEach((n) => n.remove());
  doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  doc.querySelectorAll("p,div,tr,li,h1,h2,h3").forEach((n) => n.append("\n"));
  return doc.body.textContent || "";
}

// Depth-first search for the best text part.
function findText(headers, body) {
  const type = (headers["content-type"] || "text/plain").toLowerCase();
  if (type.startsWith("multipart/")) {
    const boundary = param(headers["content-type"], "boundary");
    if (!boundary) return null;
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith("--"));
    let html = null;
    for (const p of parts) {
      const { headers: h, body: b } = splitHeadersBody(p.replace(/^\r?\n/, ""));
      const found = findText(h, b);
      if (found?.kind === "plain") return found;
      if (found?.kind === "html" && !html) html = found;
    }
    return html;
  }
  if (type.startsWith("text/plain")) return { kind: "plain", text: decodeBody(body, headers) };
  if (type.startsWith("text/html")) return { kind: "html", text: htmlToText(decodeBody(body, headers)) };
  return null;
}

const pad = (n) => String(n).padStart(2, "0");

export function parseEml(raw, fallbackName = "email") {
  const { headers, body } = splitHeadersBody(raw);
  if (!headers.from && !headers.subject) {
    // Not an .eml: treat as a plain text email.
    return { from: "Unknown sender", subject: fallbackName.replace(/\.[^.]+$/, ""), date: null, body: raw.trim() };
  }
  const found = findText(headers, body);
  const d = headers.date ? new Date(headers.date) : null;
  const date = d && !isNaN(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : null;
  return {
    from: decodeWords(headers.from || "Unknown sender"),
    subject: decodeWords(headers.subject || "(no subject)"),
    date,
    body: (found?.text ?? body).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000),
  };
}
