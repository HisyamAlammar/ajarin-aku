import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { STATUS_TONE } from "../lib.js";

// ---------------------------------------------------------------- icons (24px, stroke)
const PATHS = {
  plus: "M12 5v14M5 12h14",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14",
  chat: "M4 5h16v11H9l-5 4V5z",
  history: "M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2",
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6 6 18",
  right: "M5 12h14M13 6l6 6-6 6",
  left: "M19 12H5M11 6l-6 6 6 6",
  chev: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  up: "M6 15l6-6 6 6",
  edit: "M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeoff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.1 6.1C3.6 7.8 2 12 2 12s4 7 10 7c1.9 0 3.6-.7 5-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  refresh: "M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4",
  book: "M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5zM4 19a2 2 0 0 1 2-2h13",
  file: "M6 3h8l5 5v13H6V3zM14 3v5h5",
  text: "M5 6h14M5 10h14M5 14h10M5 18h7",
  quote: "M7 7h4v4c0 3-2 5-4 6M14 7h4v4c0 3-2 5-4 6",
  alert: "M12 3 2 20h20L12 3zM12 10v4M12 17v.5",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  play: "M7 5v14l11-7L7 5z",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
  dots: "M5 12h.01M12 12h.01M19 12h.01",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5",
  flag: "M5 21V4h11l-2 4 2 4H5",
  send: "M4 12 20 4l-6 16-3-7-7-1z",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7",
  stop: "M7 7h10v10H7z",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
};
export function Icon({ name, size = 18, className = "" }) {
  return (
    <svg className={`ico ${className}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] || ""} />
    </svg>
  );
}

// ---------------------------------------------------------------- basics
export function Win({ title, right, className = "", children, bar = true, ...rest }) {
  return (
    <section className={`win ${className}`} {...rest}>
      {bar && (
        <div className="bar">
          <i /><i /><i />
          <span>{title}</span>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Btn({ kind = "silver", size = "", icon, iconRight, children, className = "", busy = false, ...rest }) {
  return (
    <button type="button" className={`btn ${kind} ${size} ${busy ? "is-busy" : ""} ${className}`} {...rest} disabled={busy || rest.disabled} aria-busy={busy || undefined}>
      {busy ? <span className="spin" aria-hidden="true" /> : icon && <Icon name={icon} />}
      {children && <span>{children}</span>}
      {iconRight && <Icon name={iconRight} />}
    </button>
  );
}

export function Chip({ tone = "idle", children, dot = true, className = "", ...rest }) {
  return <span className={`chip t-${tone} ${dot ? "" : "nodot"} ${className}`} {...rest}>{children}</span>;
}

export function StatusChip({ learning }) {
  if (!learning) return null;
  return <Chip tone={STATUS_TONE[learning.status] || "idle"} className={learning.status === "mapping" ? "pulse" : ""}>{learning.label}</Chip>;
}

export function Spinner({ label = "Memuat…" }) {
  return <div className="loading" role="status"><span className="spin" aria-hidden="true" />{label}</div>;
}

export function Empty({ title, children, action, art }) {
  return (
    <div className="empty">
      {art}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="errbox" role="alert">
      <Icon name="alert" />
      <span>{error.message || String(error)}</span>
      {onRetry && <Btn kind="ghost" size="sm" icon="refresh" onClick={onRetry}>Coba lagi</Btn>}
    </div>
  );
}

// ---------------------------------------------------------------- theme toggle (same as the landing)
export function ThemeToggle({ theme, onToggle }) {
  const dark = theme === "dark";
  return (
    <button type="button" className="themebtn" aria-pressed={dark} aria-label={dark ? "Ganti ke tema terang" : "Ganti ke tema gelap"} onClick={onToggle}>
      <span className="knob">
        <svg className="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
        <svg className="moon" viewBox="0 0 24 24" fill="currentColor"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></svg>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- modal
// titleRef: focus the title (not the first control) when the dialog opens; className is added to the dialog box.
export function Modal({ open, onClose, title, children, footer, wide = false, label, titleRef, className = "" }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    const el = ref.current;
    const first = titleRef?.current || el?.querySelector("input, textarea, select, button:not(.x)");
    (first || el)?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") closeRef.current?.();
      if (e.key === "Tab" && el) {
        const f = [...el.querySelectorAll("button, input, textarea, select, a[href], [tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    addEventListener("keydown", onKey);
    document.body.classList.add("modal-open");
    return () => { removeEventListener("keydown", onKey); document.body.classList.remove("modal-open"); prev?.focus?.(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal win ${wide ? "wide" : ""} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-label={label} ref={ref} tabIndex={-1}>
        <div className="bar">
          <i /><i /><i />
          <span>{label || title}</span>
        </div>
        <div className="modal-body">
          <div className="modal-head">
            <h2 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h2>
            <button type="button" className="x" aria-label="Tutup" onClick={onClose}><Icon name="x" /></button>
          </div>
          {children}
        </div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- confirm dialog
export function useConfirm() {
  const [ask, setAsk] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setAsk({ ...opts, resolve })), []);
  const close = (v) => { ask?.resolve(v); setAsk(null); };
  const dialog = (
    <Modal open={!!ask} onClose={() => close(false)} title={ask?.title} label="Konfirmasi"
      footer={<>
        <Btn kind="ghost" onClick={() => close(false)}>{ask?.cancel || "Batal"}</Btn>
        <Btn kind={ask?.danger ? "danger" : "aqua"} onClick={() => close(true)}>{ask?.ok || "Ya"}</Btn>
      </>}>
      <p className="muted">{ask?.body}</p>
    </Modal>
  );
  return [confirm, dialog];
}

// ---------------------------------------------------------------- toasts
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, tone = "ok") => {
    const id = Math.random().toString(36).slice(2);
    setItems((xs) => [...xs.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), tone === "bad" ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast t-${t.tone}`}>
            <Icon name={t.tone === "bad" ? "alert" : "check"} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------------------------------------------------------------- confidence picker (1–7)
const CONF_HINT = ["", "Belum paham sama sekali", "Baru dengar sekilas", "Paham sedikit", "Lumayan paham", "Cukup paham", "Paham betul", "Bisa mengajarkan tanpa catatan"];
export function ConfidencePicker({ value, onChange }) {
  return (
    <div className="conf">
      <div className="conf-scale" role="radiogroup" aria-label="Seberapa yakin kamu paham, 1 sampai 7">
        {[1, 2, 3, 4, 5, 6, 7].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} className={value === n ? "on" : ""} onClick={() => onChange(n)}>{n}</button>
        ))}
      </div>
      <div className="conf-labels"><span>Belum paham</span><span>Sangat yakin</span></div>
      <p className="conf-hint" aria-live="polite">{value ? `${value} · ${CONF_HINT[value]}` : "Pilih satu angka. Jawab jujur, tidak ada yang menilai angka ini."}</p>
    </div>
  );
}

// ---------------------------------------------------------------- progress
export function Segments({ chapters, className = "" }) {
  if (!chapters?.length) return <div className={`segs empty ${className}`} />;
  return (
    <div className={`segs ${className}`} role="img" aria-label={`${chapters.filter((c) => c.learning.status === "mastered").length} dari ${chapters.length} bab dikuasai`}>
      {chapters.map((c) => <i key={c.id} className={`s-${c.learning.status}`} title={`${c.title}: ${c.learning.label}`} />)}
    </div>
  );
}

export function Meter({ value, max = 100, tone = "accent", label }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className={`meter t-${tone}`} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Logo({ big = false }) {
  return <span className={`logo ${big ? "big" : ""}`} aria-hidden="true"><i /><i /></span>;
}
