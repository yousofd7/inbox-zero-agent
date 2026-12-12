// Accessibility settings: read-aloud voice and speed, text size, dark mode
// and the simple-mode layout. Saved in this browser (localStorage).
//
// Voices come from the browser and the device (Windows, macOS, Android, iOS),
// so the exact voices differ from one computer to another. Browsers don't say
// whether a voice is male or female, so we recognise the common ones by name.
// There are two choices, female and male. If a device has no voice of one
// kind, that choice reuses another voice with a higher or lower pitch.

const KEY = "a11y-prefs-v2";
export const TEXT_STEPS = [0.85, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const LAYOUTS = [
  { id: "list", name: "Today list", desc: "One calm list of what to do today, with big buttons." },
  { id: "focus", name: "One at a time", desc: "Just one task on screen. Do it, then move to the next." },
  { id: "timeline", name: "My day timeline", desc: "Classes, events and deadlines in time order, with a line for now." },
  { id: "tiles", name: "Big tiles", desc: "Large coloured cards: red is urgent, amber is soon, green is later." },
  { id: "easy", name: "Easy read", desc: "Plain numbered sentences, big friendly font, cream background, no colours." },
];
export const RATES = [
  { id: 0.75, name: "Slow" },
  { id: 0.95, name: "Normal" },
  { id: 1.15, name: "Fast" },
];

const DEFAULTS = { voice: "f", rate: 0.95, text: 1, contrast: false, simple: false, layout: "list", theme: "auto" };
export const THEMES = [
  { id: "auto", name: "Match my device" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
export const isDark = (p) => p.theme === "dark" || (p.theme === "auto" && darkQuery.matches);
export function onSystemTheme(fn) { darkQuery.addEventListener?.("change", fn); }

export function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch {}
  // Carry over the older on/off settings.
  try {
    if (!localStorage.getItem(KEY)) {
      if (localStorage.getItem("a11y-large") === "1") Object.assign(p, { text: 3 });
      if (localStorage.getItem("a11y-simple") === "1") Object.assign(p, { simple: true, layout: "list" });
    }
  } catch {}
  const out = { ...DEFAULTS, ...p };
  out.text = Math.min(Math.max(Number(out.text) || 1, 0), TEXT_STEPS.length - 1);
  if (!LAYOUTS.some((l) => l.id === out.layout)) out.layout = "list";
  if (!THEMES.some((t) => t.id === out.theme)) out.theme = "auto";
  // v15 had four voices (f1, f2, m1, m2) and "auto"; now there are two.
  out.voice = /^m/.test(out.voice) ? "m" : "f";
  out.contrast = false; // high contrast was removed in v16
  return out;
}

export function savePrefs(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {}
}

export function applyPrefs(p) {
  const scale = TEXT_STEPS[p.text];
  document.documentElement.style.setProperty("--fs", String(scale));
  document.body.classList.toggle("big-text", scale >= 1.3);
  document.body.classList.toggle("large", Boolean(p.contrast)); // "large" = high contrast styles
  document.body.classList.toggle("simple", Boolean(p.simple));
  document.body.dataset.layout = p.layout;
  const dark = isDark(p);
  document.body.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#151729" : "#6366f1");
}

// ------------------------------------------------------------------ voices

const FEMALE = /female|woman|zira|hazel|susan|libby|sonia|maisie|aria|jenny|emma|ava|michelle|natasha|clara|catherine|heera|neerja|samantha|karen|moira|tessa|serena|kate|fiona|victoria|allison|susan|veena|martha|ellie|amy|joanna|salli|kimberly|kendra|ivy|olivia|nicole|zoe|sara|anna|alice|elsa|paulina|monica|helena|laura|linda|eva|ellen|joana|luciana|amelie|audrey|marie|yuna|ting|mei|kyoko|google uk english female|google us english/i;
const MALE = /\bmale\b|\bman\b|david|george|mark|ryan|guy|thomas|alfie|elliot|oliver|ethan|noah|william|james|liam|connor|prabhat|daniel|alex|fred|arthur|rishi|aaron|tom|gordon|lee|reed|eddy|grandpa|rocko|ralph|albert|bruce|junior|matthew|joey|justin|brian|russell|geraint|jorge|diego|juan|luca|xander|yuri|google uk english male/i;

let voices = [];
const listeners = new Set();
export function onVoicesChanged(fn) { listeners.add(fn); }

function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  voices = speechSynthesis.getVoices();
  listeners.forEach((fn) => fn());
}
if ("speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
  setTimeout(loadVoices, 600);
}

function englishFirst(list) {
  const score = (v) => (/^en-GB/i.test(v.lang) ? 0 : /^en/i.test(v.lang) ? 1 : 2) + (v.localService ? 0 : 0.5) - (/natural|neural|online/i.test(v.name) ? 0.3 : 0);
  return [...list].sort((a, b) => score(a) - score(b));
}

// The two voice choices for this device: { f, m } each { voice, pitch, label, note }.
export function voiceSlots() {
  const en = englishFirst(voices.filter((v) => /^en/i.test(v.lang)));
  const pool = en.length ? en : englishFirst(voices);
  const isF = (v) => FEMALE.test(v.name) && !/\bmale\b/i.test(v.name.replace(/female/i, ""));
  const isM = (v) => MALE.test(v.name) && !isF(v);
  const fem = pool.filter(isF);
  const mal = pool.filter(isM);
  const other = pool.filter((v) => !fem.includes(v) && !mal.includes(v));
  const short = (v) => v.name.replace(/^(Microsoft|Google|Apple)\s+/i, "").replace(/\s*-\s*English.*$/i, "").replace(/\s+Online \(Natural\)/i, " (natural)");
  const make = (list, kind) => {
    const v = list[0];
    if (v) return { voice: v, pitch: 1, label: short(v), note: "" };
    // No voice of this kind on the device: reuse another one with a changed pitch.
    const base = other[0] || pool[0] || null;
    return { voice: base, pitch: kind === "f" ? 1.25 : 0.75, label: base ? `${short(base)}, ${kind === "f" ? "higher" : "lower"} pitch` : "Device voice", note: "stand-in" };
  };
  return { f: make(fem, "f"), m: make(mal, "m"), count: { female: fem.length, male: mal.length, all: pool.length } };
}

export const VOICE_CHOICES = [
  { id: "f", name: "Female voice" },
  { id: "m", name: "Male voice" },
];

// Apply the chosen voice to an utterance.
export function tuneUtterance(u, prefs) {
  u.lang = "en-GB";
  u.rate = Number(prefs.rate) || 0.95;
  const slot = voiceSlots()[prefs.voice];
  if (slot) {
    if (slot?.voice) { u.voice = slot.voice; u.lang = slot.voice.lang; }
    u.pitch = slot?.pitch ?? 1;
  }
  return u;
}
