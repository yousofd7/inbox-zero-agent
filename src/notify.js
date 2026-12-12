// Delivering the morning summary.
//  WhatsApp: CallMeBot, a free service. Each student gets their own key by
//            sending one WhatsApp message to the CallMeBot number (the app
//            shows how). Fine for a pilot; it's a hobby service, not a
//            business product, so it may be slow or change.
//  Email:    1) if the student saved a Gmail app password, the summary is put
//               straight into their Gmail inbox (no email service needed);
//            2) otherwise through Brevo or Resend, if the app owner set
//               BREVO_API_KEY or RESEND_API_KEY plus MAIL_FROM.
const CALLMEBOT = process.env.CALLMEBOT_URL || "https://api.callmebot.com/whatsapp.php";

export function emailProvider() {
  if (process.env.BREVO_API_KEY && process.env.MAIL_FROM) return "brevo";
  if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) return "resend";
  return null;
}

export async function sendWhatsApp({ phone, key }, text) {
  const num = String(phone || "").replace(/[^\d+]/g, "");
  if (!/^\+?\d{8,15}$/.test(num) || !key) throw new Error("Add your WhatsApp number (with country code) and your CallMeBot key first.");
  const q = new URLSearchParams({ phone: num.startsWith("+") ? num : `+${num}`, text: text.slice(0, 1500), apikey: String(key) });
  const r = await fetch(`${CALLMEBOT}?${q}`, { signal: AbortSignal.timeout(20_000) });
  const body = (await r.text().catch(() => "")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!r.ok || /APIKey is invalid|not valid|error|wrong/i.test(body) && !/queued|sent/i.test(body)) {
    throw new Error(/apikey/i.test(body) ? "CallMeBot says the key isn't right for that number. Check both." : `WhatsApp message failed (${r.status}). ${body.slice(0, 120)}`);
  }
}

export async function sendEmail({ to, subject, text, html }) {
  const from = process.env.MAIL_FROM;
  const provider = emailProvider();
  if (provider === "brevo") {
    const m = from.match(/^(.*)<([^>]+)>$/);
    const sender = m ? { name: m[1].trim().replace(/^"|"$/g, "") || "Inbox Zero Agent", email: m[2].trim() } : { name: "Inbox Zero Agent", email: from.trim() };
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`Brevo couldn't send the email (${r.status}). ${(await r.text().catch(() => "")).slice(0, 150)}`);
    return;
  }
  if (provider === "resend") {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`Resend couldn't send the email (${r.status}). ${(await r.text().catch(() => "")).slice(0, 150)}`);
    return;
  }
  throw new Error("Email delivery isn't set up on this server. Save your Gmail connection for the summary, or use WhatsApp.");
}
