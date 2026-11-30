// Speak to Bobo instead of typing. Uses the browser's own speech recognition (Web Speech API), so it costs
// nothing per use. Chrome, Edge and Safari support it, Firefox does not: then the mic button is not shown and
// typing works as before. Audio is handled by the browser's speech service; Ajarin Aku only receives the text.
import { useEffect, useRef, useState } from "react";

const Recognition = typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
// Android Chrome repeats earlier words in continuous mode, so there one utterance is recognised at a time and
// recognition restarts by itself until the student stops it.
const ANDROID = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export const voiceSupported = () => Boolean(Recognition);

const ERRORS = {
  "not-allowed": "Izin mikrofon ditolak. Izinkan mikrofon untuk situs ini di pengaturan browser, atau ketik saja.",
  "service-not-allowed": "Browser ini tidak mengizinkan pengenal suara. Ketik saja dulu, ya.",
  "audio-capture": "Mikrofon tidak ditemukan. Cek mikrofon HP atau laptopmu.",
  network: "Pengenal suara butuh internet. Coba lagi saat sinyal stabil, atau ketik saja.",
  "language-not-supported": "Browser ini belum bisa mengenali Bahasa Indonesia. Ketik saja dulu, ya.",
};

/** Spoken words arrive without capitals or full stops; each finished phrase gets both, so the text reads well. */
export function tidy(phrase) {
  const t = phrase.trim().replace(/\s+/g, " ");
  if (!t) return "";
  const cap = t[0].toLocaleUpperCase("id-ID") + t.slice(1);
  return /[.!?…]$/.test(cap) ? cap : `${cap}.`;
}

/** Joins what was already in the box with newly spoken text. */
export function join(before, spoken) {
  const a = before.trimEnd();
  const b = spoken.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/**
 * useVoice({ value, onChange }) -> { supported, listening, start, stop, toggle, error, clearError }
 * While listening, the box shows what was there before, the finished phrases and the phrase being spoken.
 */
export function useVoice({ value, onChange, lang = "id-ID" }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const rec = useRef(null);
  const want = useRef(false); // the student wants to keep talking (restart after pauses)
  const base = useRef("");    // text in the box when the mic was turned on
  const finals = useRef("");  // finished phrases since then
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => () => { want.current = false; rec.current?.abort(); }, []);

  function build() {
    const r = new Recognition();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = !ANDROID;
    r.maxAlternatives = 1;
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finals.current = join(finals.current, tidy(res[0].transcript));
        else interim += res[0].transcript;
      }
      onChange(join(join(base.current, finals.current), interim.trim()));
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return; // silence: keep listening, or the student stopped
      want.current = false;
      setError(ERRORS[e.error] || "Pengenal suara sedang bermasalah. Ketik saja dulu, ya.");
    };
    r.onend = () => {
      if (want.current) {
        try { r.start(); return; } catch { /* fall through and stop */ }
      }
      want.current = false;
      setListening(false);
      onChange(join(base.current, finals.current)); // drop a half-heard phrase that never became final
    };
    return r;
  }

  function start() {
    if (!Recognition || listening) return;
    setError("");
    base.current = valueRef.current;
    finals.current = "";
    want.current = true;
    rec.current = build();
    try {
      rec.current.start();
      setListening(true);
    } catch {
      want.current = false;
      setError("Mikrofon belum bisa dipakai. Coba sekali lagi.");
    }
  }

  function stop() {
    want.current = false;
    rec.current?.stop(); // onend runs after the last phrase is final
  }

  return {
    supported: Boolean(Recognition),
    listening,
    start,
    stop,
    toggle: () => (listening ? stop() : start()),
    error,
    clearError: () => setError(""),
  };
}
