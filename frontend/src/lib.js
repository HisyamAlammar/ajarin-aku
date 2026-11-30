import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------- hash router
// #/            project shelf
// #/p/:id       one project (the syllabus)
// #/b/:id/:tab  one chapter: materi | peta | riwayat
// #/sesi/:id    a teaching session (room, transfer question, report)
function parse(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "p" && parts[1]) return { name: "project", id: parts[1] };
  if (parts[0] === "b" && parts[1]) return { name: "chapter", id: parts[1], tab: parts[2] || "" };
  if (parts[0] === "sesi" && parts[1]) return { name: "session", id: parts[1] };
  return { name: "shelf" };
}

export function useRoute() {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(location.hash));
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function go(path, { replace = false } = {}) {
  const hash = "#" + path;
  if (location.hash === hash) return;
  if (replace) history.replaceState(null, "", hash);
  else history.pushState(null, "", hash);
  dispatchEvent(new HashChangeEvent("hashchange"));
  scrollTo({ top: 0 });
}

export const paths = {
  shelf: () => "/",
  project: (id) => `/p/${id}`,
  chapter: (id, tab) => `/b/${id}${tab ? "/" + tab : ""}`,
  session: (id) => `/sesi/${id}`,
};

// ---------------------------------------------------------------- theme
const THEME_KEY = "ajarin-theme";
export function useTheme() {
  const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const read = () => document.documentElement.dataset.theme || (media?.matches ? "dark" : "light");
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const on = () => setTheme(read());
    media?.addEventListener("change", on);
    return () => media?.removeEventListener("change", on);
  });
  const toggle = useCallback(() => {
    const next = read() === "dark" ? "light" : "dark";
    const root = document.documentElement;
    root.classList.add("theme-anim");
    root.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* not saved */ }
    setTheme(next);
    setTimeout(() => root.classList.remove("theme-anim"), 450);
  }, []);
  return [theme, toggle];
}

// ---------------------------------------------------------------- data loading
// Loads with `fn`, keeps the last good data while reloading, and can poll.
export function useLoad(fn, deps, { poll = 0, when = () => false } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const whenRef = useRef(when);
  whenRef.current = when;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fnRef.current();
      if (n === seq.current) setState({ data, error: null, loading: false });
      return data;
    } catch (error) {
      if (n === seq.current) setState((s) => ({ ...s, error, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    setState({ data: null, error: null, loading: true });
    reload();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!poll || state.loading || !state.data || !whenRef.current(state.data)) return;
    const id = setTimeout(reload, poll);
    return () => clearTimeout(id);
  }, [poll, state.data, state.loading, reload]);

  const set = useCallback((data) => setState({ data, error: null, loading: false }), []);
  return { ...state, reload, set };
}

// ---------------------------------------------------------------- formatting
const rtf = new Intl.RelativeTimeFormat("id", { numeric: "auto" });
const dfmt = new Intl.DateTimeFormat("id", { day: "numeric", month: "short", year: "numeric" });
const dtfmt = new Intl.DateTimeFormat("id", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function ago(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const s = (d.getTime() - Date.now()) / 1000;
  const a = Math.abs(s);
  if (a < 50) return "baru saja";
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 86400 * 6) return rtf.format(Math.round(s / 86400), "day");
  return dfmt.format(d);
}
export const dateTime = (iso) => (iso ? dtfmt.format(new Date(iso)) : "");

export const COLORS = ["teal", "coral", "yellow", "mint", "violet", "sky"];
export const COLOR_NAME = { teal: "Toska", coral: "Koral", yellow: "Kuning", mint: "Mint", violet: "Ungu", sky: "Biru langit" };

// learning status (from the backend) → chip tone
export const STATUS_TONE = {
  empty: "idle", mapping: "run", draft: "warn", failed: "bad", ready: "accent", practice: "warn", mastered: "ok",
  review_due: "violet", remembered: "gold",
};
export const MASTERED = ["mastered", "review_due", "remembered"];

// "Bobo lupa": start a reminder session for a mastered chapter
export async function startReview(api, chapterId) {
  const res = await api.startReview(chapterId);
  go(paths.session(res.state.id));
}

export function inDays(iso) {
  if (!iso) return "";
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s <= 0) return "sekarang";
  if (s < 3600) return rtf.format(Math.max(1, Math.round(s / 60)), "minute");
  if (s < 72000) return rtf.format(Math.round(s / 3600), "hour"); // from 20 h on, "besok" reads better than "dalam 23 jam"
  // Count calendar days, so the word always matches the weekday shown next to it ("lusa (Rabu, …)").
  const d = new Date(iso), n = new Date();
  return rtf.format(Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000), "day");
}

// ---------------------------------------------------------------- exam date (optional, kept in this browser only)
const examKey = (projectId) => `ajarin-exam-${projectId}`;
export function examDate(projectId) {
  try {
    const v = localStorage.getItem(examKey(projectId)) || "";
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  } catch { return ""; }
}
export function setExamDate(projectId, ymd) {
  try {
    if (ymd) localStorage.setItem(examKey(projectId), ymd);
    else localStorage.removeItem(examKey(projectId));
  } catch { /* storage blocked: the date is simply not kept */ }
}
// whole calendar days from `from` (a Date or ISO string, local time) to a YYYY-MM-DD date
export function daysUntil(ymd, from = new Date()) {
  const [y, m, d] = ymd.split("-").map(Number);
  const f = new Date(from);
  return Math.round((new Date(y, m - 1, d) - new Date(f.getFullYear(), f.getMonth(), f.getDate())) / 86400000);
}
export const examIn = (ymd) => rtf.format(daysUntil(ymd), "day"); // "dalam 12 hari", "besok", "hari ini"
export const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function useMedia(query) {
  const [m, setM] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return m;
}

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
