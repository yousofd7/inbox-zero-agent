// Pages: one page at a time, chosen by the address (#/home, #/tasks, ...).
// Side menu on a laptop, bottom menu (with "More") on a phone.
import { icon } from "/icons.js";

export const PAGES = ["home", "inbox", "tasks", "calendar", "study", "money", "replies", "settings"];
const TITLES = { home: "Today", inbox: "Inbox", tasks: "Tasks", calendar: "Calendar", study: "Study", money: "Work and money", replies: "Replies", settings: "Settings" };
// Old tab and phone-view names still used around the app.
const ALIASES = { board: "tasks", plan: "tasks", agent: "inbox", week: "study", briefing: "home" };

const hooks = [];
export const onPage = (fn) => hooks.push(fn);
export const currentPage = () => document.body.dataset.page || "home";

function fromHash() {
  const p = (location.hash.match(/^#\/?([a-z]+)/) || [])[1];
  return PAGES.includes(p) ? p : null;
}

function show(page) {
  document.body.dataset.page = page;
  document.querySelectorAll(".page").forEach((el) => { el.hidden = el.dataset.page !== page; });
  document.querySelectorAll("[data-page]").forEach((a) => {
    if (a.classList.contains("page")) return;
    const on = a.dataset.page === page;
    a.classList.toggle("on", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  const more = document.getElementById("moreBtn");
  more?.classList.toggle("on", ["study", "money", "replies", "settings"].includes(page));
  document.title = `${TITLES[page]} · Inbox Zero Agent`;
  closeMore();
  window.scrollTo({ top: 0 });
  document.getElementById("pages")?.scrollTo?.({ top: 0 });
  for (const fn of hooks) fn(page);
}

export function go(page) {
  page = ALIASES[page] || page;
  if (!PAGES.includes(page)) page = "home";
  if (fromHash() !== page) history.pushState(null, "", `#/${page}`);
  show(page);
}

function closeMore() {
  const m = document.getElementById("moreMenu");
  if (!m || m.hidden) return;
  m.hidden = true;
  document.getElementById("moreBtn")?.setAttribute("aria-expanded", "false");
}

export function setupNav(startPage) {
  document.querySelectorAll(".nv-ic, .bn-ic").forEach((el) => { el.innerHTML = icon(el.dataset.ic, el.classList.contains("bn-ic") ? 22 : 18); });
  document.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener("click", (ev) => { ev.preventDefault(); go(a.dataset.page); }));
  window.addEventListener("popstate", () => show(fromHash() || "home"));
  const more = document.getElementById("moreBtn");
  const menu = document.getElementById("moreMenu");
  more?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    menu.hidden = !menu.hidden;
    more.setAttribute("aria-expanded", String(!menu.hidden));
    if (!menu.hidden) menu.querySelector("a")?.focus();
  });
  document.addEventListener("click", (ev) => { if (!menu?.hidden && !menu.contains(ev.target)) closeMore(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMore(); });
  const first = fromHash() || startPage || "home";
  history.replaceState(null, "", `${location.pathname}${location.search}#/${first}`);
  show(first);
}
