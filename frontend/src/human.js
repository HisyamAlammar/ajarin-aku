// Cloudflare Turnstile: before an expensive request (start a session, upload material, ...) the app runs the
// widget and sends its one-time token in X-Turnstile-Token. Usually nothing is shown; only when Cloudflare
// wants an interaction a small card appears at the bottom of the screen.
// The site key comes from /api/config, so one build serves every environment. No key = check off (development).
const BASE = import.meta.env.VITE_API_BASE || "";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT_MS = 120000;

let keyPromise = null;
let scriptPromise = null;

function siteKey() {
  keyPromise ??= fetch(`${BASE}/api/config`)
    .then((r) => (r.ok ? r.json() : {}))
    .then((c) => c.turnstile_site_key || "")
    .catch(() => { keyPromise = null; return ""; });
  return keyPromise;
}

function loadScript() {
  scriptPromise ??= new Promise((resolve, reject) => {
    if (window.turnstile) { resolve(window.turnstile); return; }
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no turnstile")));
    s.onerror = () => reject(new Error("blocked"));
    document.head.appendChild(s);
  }).catch((e) => { scriptPromise = null; throw e; });
  return scriptPromise;
}

let card = null;
function panel() {
  if (card) return card;
  card = document.createElement("div");
  card.className = "human-check";
  card.hidden = true;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-live", "polite");
  card.setAttribute("aria-label", "Pemeriksaan keamanan");
  card.tabIndex = -1;  // focused when shown, so keyboard users can Tab into the widget even from inside a modal
  card.innerHTML = '<p><b>Cek sebentar, ya.</b> Pastikan kamu bukan robot supaya kuota AI aman untuk semua.</p>'
    + '<div class="hc-slot"></div><button type="button" class="hc-cancel">Batal</button>';
  document.body.appendChild(card);
  return card;
}

function theme() {
  const t = document.documentElement.dataset.theme;
  return t === "dark" || t === "light" ? t : "auto";
}

/** A fresh one-time token for this action, or "" when the check is off. Rejects with a readable Error. */
export async function humanToken(action) {
  const key = await siteKey();
  if (!key) return "";
  let ts;
  try {
    ts = await loadScript();
  } catch {
    throw new Error("Pemeriksaan anti-bot tidak bisa dimuat. Matikan pemblokir iklan untuk situs ini atau cek koneksimu, lalu coba lagi.");
  }
  const box = panel();
  const slot = document.createElement("div");
  box.querySelector(".hc-slot").appendChild(slot);
  return new Promise((resolve, reject) => {
    let id = null;
    let timer = null;
    const cancel = box.querySelector(".hc-cancel");
    const finish = (ok, value) => {
      clearTimeout(timer);
      cancel.onclick = null;
      try { if (id !== null) ts.remove(id); } catch { /* already gone */ }
      slot.remove();
      if (!box.querySelector(".hc-slot").childElementCount) box.hidden = true;
      if (ok) resolve(value); else reject(new Error(value));
    };
    cancel.onclick = () => finish(false, "Pemeriksaan dibatalkan.");
    timer = setTimeout(() => finish(false, "Pemeriksaan anti-bot terlalu lama. Coba lagi."), WAIT_MS);
    try {
      id = ts.render(slot, {
        sitekey: key,
        action,
        appearance: "interaction-only",
        theme: theme(),
        language: "id",
        "refresh-expired": "never",
        callback: (token) => finish(true, token),
        "error-callback": () => { finish(false, "Pemeriksaan anti-bot gagal. Muat ulang halaman, lalu coba lagi."); return true; },
        "expired-callback": () => finish(false, "Pemeriksaan anti-bot kedaluwarsa. Coba lagi."),
        "timeout-callback": () => finish(false, "Pemeriksaan anti-bot tidak dijawab. Coba lagi."),
        "unsupported-callback": () => finish(false, "Browser ini tidak didukung pemeriksaan anti-bot. Coba browser lain."),
        "before-interactive-callback": () => { box.hidden = false; box.focus(); },
      });
    } catch {
      finish(false, "Pemeriksaan anti-bot gagal dijalankan. Muat ulang halaman, lalu coba lagi.");
    }
  });
}
