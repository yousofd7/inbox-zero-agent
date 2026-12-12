// Student accounts: each student signs up with their own email and password
// and gets their own saved board, timetable and settings.
// Passwords are hashed with scrypt (never stored as text). Sign-in sessions
// are random tokens; only a hash of the token is stored.
import crypto from "node:crypto";
import { db } from "./store.js";

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const SESSION_DAYS = 30;

// ---------------------------------------------------------------- secrets
// Saved mailbox logins (only for students who turn on the morning summary)
// and calendar tokens are encrypted with AES-256-GCM. The key comes from
// SECRET_KEY; if that isn't set, a random key is created and kept in the store.
let KEY = null;
export async function initSecrets() {
  let raw = process.env.SECRET_KEY;
  if (!raw) {
    raw = await db.get("_secret_key");
    if (!raw) {
      raw = crypto.randomBytes(32).toString("hex");
      await db.set("_secret_key", raw);
    }
  }
  KEY = crypto.createHash("sha256").update(String(raw)).digest();
}

export function seal(value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${ct.toString("base64url")}`;
}

export function unseal(box) {
  if (!box) return null;
  try {
    const [, iv, tag, ct] = String(box).split(".");
    const d = crypto.createDecipheriv("aes-256-gcm", KEY, Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8"));
  } catch {
    return null; // key changed or data damaged
  }
}

// ---------------------------------------------------------------- passwords
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt.${salt.toString("base64url")}.${hash.toString("base64url")}`;
}

function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored || "").split(".");
  if (kind !== "scrypt") return false;
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64url"), 32, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(hash, "base64url");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString("hex"));

// ---------------------------------------------------------------- users
export const DEFAULT_SETTINGS = {
  morning: { enabled: false, hour: 7, email: true, whatsapp: false },
  whatsapp: { phone: "", key: "" },
  exam: { on: false, until: "" },
  supportUrl: "",
};

export function publicUser(u) {
  if (!u) return null;
  const s = { ...DEFAULT_SETTINGS, ...(u.settings || {}) };
  return {
    email: u.email,
    name: u.name || "",
    created: u.created,
    settings: {
      morning: { ...DEFAULT_SETTINGS.morning, ...s.morning },
      whatsapp: { phone: s.whatsapp?.phone || "", hasKey: Boolean(s.whatsapp?.key) },
      exam: { ...DEFAULT_SETTINGS.exam, ...s.exam },
      supportUrl: s.supportUrl || "",
    },
    mailboxSaved: u.mailbox ? unseal(u.mailbox)?.kind || "saved" : null,
    googleCalendar: Boolean(u.gcal),
    timetable: u.timetable ? { url: u.timetable.url ? u.timetable.url.replace(/(\?|#).*/, "?…") : "", count: u.timetable.events?.length || 0, updated: u.timetable.updated, name: u.timetable.name || "" } : null,
    lastMorning: u.lastMorning || null,
  };
}

export async function getUser(uid) {
  return uid ? db.get(`user:${uid}`) : null;
}

export async function saveUser(u) {
  await db.set(`user:${u.id}`, u);
}

export async function listUsers() {
  return (await db.list("user:")).map((x) => x.value);
}

export async function signUp({ email, password, name }) {
  email = String(email || "").trim().toLowerCase();
  password = String(password || "");
  if (!EMAIL_RE.test(email) || email.length > 200) throw new Error("That email address doesn't look right.");
  if (password.length < 8) throw new Error("Please choose a password with at least 8 characters.");
  if (password.length > 200) throw new Error("That password is too long.");
  if (await db.get(`email:${email}`)) throw new Error("There's already an account with that email. Try signing in.");
  const id = crypto.randomBytes(12).toString("hex");
  const user = { id, email, name: String(name || "").trim().slice(0, 80), pw: hashPassword(password), created: new Date().toISOString(), settings: structuredClone(DEFAULT_SETTINGS) };
  await db.set(`email:${email}`, id);
  await saveUser(user);
  return user;
}

export async function signIn({ email, password }) {
  email = String(email || "").trim().toLowerCase();
  const id = await db.get(`email:${email}`);
  const user = id ? await getUser(id) : null;
  // Always run a hash so a wrong email and a wrong password take the same time.
  const ok = checkPassword(String(password || ""), user?.pw || DUMMY_HASH);
  if (!user || !ok) throw new Error("Wrong email or password.");
  return user;
}

export async function changePassword(user, oldPw, newPw) {
  if (!checkPassword(String(oldPw || ""), user.pw)) throw new Error("Your current password isn't right.");
  if (String(newPw || "").length < 8) throw new Error("Please choose a new password with at least 8 characters.");
  user.pw = hashPassword(String(newPw));
  await saveUser(user);
}

export async function deleteUser(user) {
  await db.del(`email:${user.email}`);
  await db.del(`board:${user.id}`);
  await db.del(`user:${user.id}`);
  for (const s of await db.list("sess:")) if (s.value?.uid === user.id) await db.del(s.key);
}

// ---------------------------------------------------------------- sessions
const tokenKey = (token) => `sess:${crypto.createHash("sha256").update(String(token)).digest("hex")}`;

export async function createSession(uid) {
  const token = crypto.randomBytes(32).toString("base64url");
  await db.set(tokenKey(token), { uid, exp: Date.now() + SESSION_DAYS * 86400_000 });
  return { token, maxAge: SESSION_DAYS * 86400 };
}

const sessionCache = new Map(); // token -> { uid, exp, checked }
export async function userFromSession(token) {
  if (!token || token.length > 100) return null;
  let s = sessionCache.get(token);
  if (!s || Date.now() - s.checked > 60_000) {
    const row = await db.get(tokenKey(token));
    s = row ? { ...row, checked: Date.now() } : null;
    if (s) sessionCache.set(token, s);
    else sessionCache.delete(token);
  }
  if (!s || Date.now() > s.exp) return null;
  return getUser(s.uid);
}

export async function endSession(token) {
  sessionCache.delete(token);
  if (token) await db.del(tokenKey(token));
}

// Remove expired sessions now and then.
export async function sweepSessions() {
  for (const s of await db.list("sess:")) if (!s.value || Date.now() > s.value.exp) await db.del(s.key);
}

// ---------------------------------------------------------------- saved board
// The student's to-do board, calendar items, drafted replies and briefing,
// so they see the same thing on their phone and laptop.
export async function getBoard(uid) {
  return (await db.get(`board:${uid}`)) || null;
}

export async function saveBoard(uid, board) {
  const clean = {
    saved: new Date().toISOString(),
    tasks: Array.isArray(board.tasks) ? board.tasks.slice(0, 300) : [],
    events: Array.isArray(board.events) ? board.events.slice(0, 300) : [],
    flags: Array.isArray(board.flags) ? board.flags.slice(0, 200) : [],
    noAction: Array.isArray(board.noAction) ? board.noAction.slice(0, 300) : [],
    drafts: Array.isArray(board.drafts) ? board.drafts.slice(0, 100) : [],
    briefing: String(board.briefing || "").slice(0, 8000),
    groups: Array.isArray(board.groups) ? board.groups.slice(0, 50) : [],
    payments: Array.isArray(board.payments) ? board.payments.slice(0, 200) : [],
    work: board.work && typeof board.work === "object" ? { rate: Math.min(Math.max(Number(board.work.rate) || 0, 0), 500), visa: Boolean(board.work.visa) } : {},
    plan: board.plan && typeof board.plan === "object" && !Array.isArray(board.plan) ? Object.fromEntries(Object.entries(board.plan).slice(0, 200).map(([k, v]) => [String(k).slice(0, 60), Math.min(Math.max(Number(v) || 0, 0), 60)])) : {},
    weeks: board.weeks && typeof board.weeks === "object" && !Array.isArray(board.weeks) ? Object.fromEntries(Object.entries(board.weeks).slice(-12).map(([k, v]) => [String(k).slice(0, 12), { done: Number(v?.done) || 0, due: Number(v?.due) || 0, late: Number(v?.late) || 0 }])) : {},
    emails: Array.isArray(board.emails) ? board.emails.slice(0, 250).map((e) => ({ id: String(e.id), from: String(e.from || "").slice(0, 200), subject: String(e.subject || "").slice(0, 300), date: e.date ? String(e.date).slice(0, 16) : "", source: e.source ? String(e.source).slice(0, 20) : undefined })) : [],
  };
  if (JSON.stringify(clean).length > 1_000_000) throw new Error("Your board is too big to save. Clear some done items first.");
  await db.set(`board:${uid}`, clean);
  return clean;
}
