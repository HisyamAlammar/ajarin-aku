import "../ux-session.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { useAiMode } from "../aiMode.js";
import Bobo from "../components/Bobo.jsx";
import { PracticeTarget } from "../components/ExamReadiness.jsx";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, ErrorBox, Icon, Spinner, Win, useConfirm, useToast } from "../components/ui.jsx";
import { MASTERED, go, inDays, paths, reducedMotion, useLoad, useMedia } from "../lib.js";
import { buzz, play, setSound, soundOn } from "../sound.js";
import { useVoice } from "../voice.js";
import { CALIBRATION, dateLong, gradingNote, isMastered, practiceTargets, studyActions } from "../readiness.js";
import { MaterialText } from "./Chapter.jsx";

// The teaching session as a small game. Every reward comes from a change in the Evaluator's verdicts, never from
// how much the student types: a concept's gem fills when its status goes up, the "boss" (Bobo's wrong belief) only
// breaks when the Evaluator says it was corrected, and the score shown is the real report score.

const RANK = { unknown: 0, misconception: 0, partial: 1, understood: 2 };
const STATUS_WORD = { empty: "belum dijelaskan", half: "paham sebagian", full: "sudah paham", wrong: "masih keliru" };
const VERDICT = { correct: ["full", "✓", "benar"], partial: ["half", "◐", "sebagian"], incorrect: ["wrong", "✗", "keliru"] };
// backend mood → Bobo expression
const MOOD = { happy: "happy", proud: "proud", confused: "confused", thinking: "curious", neutral: "neutral" };
const HINT_KEY = "ajarin-hint-verdict"; // the one-time "who made these chips" hint was dismissed

function slotOf(status, cid, state, misId) {
  if (status === "understood") return "full";
  if (status === "partial") return "half";
  if (status === "misconception") return cid === misId && !state.misconception_reinforced ? "empty" : "wrong";
  return "empty";
}
const countUnderstood = (status, ids) => ids.filter((cid) => status[cid] === "understood").length;

export default function SessionPage({ id }) {
  const s = useLoad(() => api.session(id), [id]);
  const [phase, setPhase] = useState(null);
  useEffect(() => { if (s.data) setPhase((p) => p || ({ done: "report", transfer: "transfer" }[s.data.state.phase] || "teach")); }, [s.data]);

  if (!s.data || !phase) {
    return <main className="page" id="main" tabIndex={-1}>{s.error ? <><ErrorBox error={s.error} onRetry={s.reload} /><p><a href="#/">Kembali ke rak proyek</a></p></> : <Spinner label="Membuka kelas…" />}</main>;
  }
  const back = s.data.state.chapter_id ? paths.chapter(s.data.state.chapter_id, "riwayat") : paths.shelf();
  return (
    <main className={`page session ph-${phase}`} id="main" tabIndex={-1}>
      <nav className="crumbs" aria-label="Lokasi">
        <a href={`#${back}`}><Icon name="left" size={14} /> {s.data.state.chapter_id ? "Kembali ke bab" : "Rak proyek"}</a>
        <span className="muted">·</span>
        <span aria-current="page">{s.data.topic.course ? `${s.data.topic.course} · ` : ""}{s.data.topic.title}</span>
        {s.data.map_version ? <Chip dot={false} className="mono">peta v{s.data.map_version}</Chip> : <Chip dot={false}>demo</Chip>}
      </nav>
      {phase === "report" ? (s.data.kind === "review" ? <ReviewResult id={id} data={s.data} /> : <Report id={id} data={s.data} />)
        : <Room id={id} data={s.data} phase={phase} setPhase={setPhase} />}
    </main>
  );
}

// ---------------------------------------------------------------- Bobo's notebook: one gem per concept
function Notebook({ concepts, slots, refs, popped, compact = false, stagger = false }) {
  return (
    <div className={`notebook ${compact ? "compact" : ""}`} role="list" aria-label="Catatan Bobo">
      {!compact && <span className="nb-label">catatan bobo</span>}
      <ol>
        {concepts.map((c, i) => {
          const slot = slots[c.id] || "empty";
          return (
            <li key={c.id} ref={refs ? (el) => { refs.current[c.id] = el; } : undefined} role="listitem"
              className={`gem g-${slot} ${popped?.[c.id] ? "pop" : ""}`} style={stagger ? { "--gd": `${i * 140}ms` } : undefined}
              title={`${c.label}: ${STATUS_WORD[slot]}`}>
              <i aria-hidden="true" />
              <span className="gem-t">{c.short}</span>
              <span className="sr-only">: {STATUS_WORD[slot]}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function BossNote({ belief, state, compact = false }) {
  if (!belief) return null;
  return (
    <div className={`boss b-${state} ${compact ? "compact" : ""}`} role="note" aria-label={`Keyakinan Bobo: ${belief}. ${state === "broken" ? "Sudah dipatahkan." : "Masih dipercaya Bobo."}`}>
      <span className="boss-label">{state === "broken" ? "keyakinan bobo · patah!" : state === "reinforced" ? "keyakinan bobo · makin yakin!!" : "keyakinan bobo"}</span>
      <p>“{belief}”</p>
      <span className="strike" aria-hidden="true" />
    </div>
  );
}

// ---------------------------------------------------------------- the classroom
function Room({ id, data, phase, setPhase }) {
  const topic = data.topic;
  const ids = useMemo(() => topic.concepts.map((c) => c.id), [topic]);
  const misId = topic.misconception_concept;
  const maxTurns = data.max_turns || 20;
  const phone = useMedia("(max-width: 860px)");
  const fine = useMedia("(pointer: fine)");

  const [state, setState] = useState(data.state);
  const [msgs, setMsgs] = useState(() => data.history.map((m) => ({ role: m.role, text: m.text })));
  const draftKey = `ajarin-draft-${id}`;
  const [text, setText] = useState(() => {
    try {
      const d = localStorage.getItem(draftKey) || "";
      const last = [...data.history].reverse().find((m) => m.role === "student")?.text;
      return d && d.trim() === last ? "" : d; // already received by the server: do not offer it again
    } catch { return ""; }
  });
  const restored = useRef(text); // draft carried over from before a reload
  const voice = useVoice({ value: text, onChange: setText });
  const [focus, setFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showEval, setShowEval] = useState(() => { try { return localStorage.getItem("ajarin-eval") !== "0"; } catch { return true; } });
  const [sound, setSoundState] = useState(soundOn);
  const [moodLabel, setMoodLabel] = useState("menyimak");
  const [offline, setOffline] = useState(false);
  const mode = useAiMode();
  const [hintSeen, setHintSeen] = useState(() => { try { return localStorage.getItem(HINT_KEY) === "1"; } catch { return false; } });
  const [popped, setPopped] = useState({});
  const [gain, setGain] = useState(null); // {text, key, connect}
  const [banner, setBanner] = useState(null);
  const [boss, setBoss] = useState(() => (data.state.misconception_fixed ? "broken" : data.state.misconception_reinforced ? "reinforced" : "active"));
  const [briefing, setBriefing] = useState(() => {
    try { return data.state.turns === 0 && !sessionStorage.getItem(`ajarin-brief-${id}`); } catch { return data.state.turns === 0; }
  });
  const [openV, setOpenV] = useState(null); // [message index, verdict index]
  const [peekMaterial, setPeekMaterial] = useState(false); // true, or a page number to open at
  const [announce, setAnnounce] = useState("");
  const bobo = useRef(null);
  const gemRefs = useRef({});
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const askRef = useRef(null);
  const [confirm, confirmDialog] = useConfirm();

  const teaching = phase === "teach";
  const review = data.kind === "review";  // "Bobo lupa": re-teach a few concepts from memory, no solo question
  const slots = Object.fromEntries(ids.map((cid) => [cid, slotOf(state.status[cid], cid, state, misId)]));
  const understood = countUnderstood(state.status, ids);
  const half = ids.filter((cid) => state.status[cid] === "partial").length;
  const allDone = understood === ids.length;
  // keyword-rules grading is named before the first turn (server mode) and after any turn the server graded offline
  const rulesNote = offline || mode.offline ? gradingNote({ sawOffline: offline, mode, live: true }) : null;
  const hintAt = showEval && !hintSeen ? msgs.findIndex((m) => m.verdicts?.length > 0) : -1;
  const left = maxTurns - state.turns;
  const lastBobo = [...msgs].reverse().find((m) => m.role === "bobo")?.text || "";
  const notes = useMemo(() => topic.concepts.filter((c) => data.state.status[c.id] === "understood").map((c) => c.short), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { try { localStorage.setItem("ajarin-eval", showEval ? "1" : "0"); } catch { /* ignore */ } }, [showEval]);
  useEffect(() => {
    if (busy) return; // the box is empty while sending; keep the saved copy until the server has it
    const t = setTimeout(() => { try { text.trim() ? localStorage.setItem(draftKey, text) : localStorage.removeItem(draftKey); } catch { /* ignore */ } }, 400);
    return () => clearTimeout(t);
  }, [text, draftKey, busy]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" }); }, [msgs, busy]);
  // phones scroll the page, not the log: after each message keep the newest reply and the input box in view
  useEffect(() => {
    if (!phone || !teaching || briefing) return;
    const col = askRef.current?.closest(".chatcol");
    if (!col) return;
    const vh = window.visualViewport?.height || innerHeight;
    const over = col.getBoundingClientRect().bottom - vh + 8;
    if (over > 0) scrollBy({ top: over, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [msgs, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  function startTeaching() {
    try { sessionStorage.setItem(`ajarin-brief-${id}`, "1"); } catch { /* ignore */ }
    setBriefing(false);
    bobo.current?.flash("excited", 2.2);
    setTimeout(() => { bobo.current?.flash("proud", 2.6); bobo.current?.talk(data.history[0]?.text); }, 900);
    if (fine) setTimeout(() => inputRef.current?.focus(), 50);
  }

  async function send(e) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || busy || left <= 0) return;
    if (voice.listening) voice.stop();
    setErr("");
    setBusy(true);
    try { localStorage.setItem(draftKey, t); } catch { /* ignore */ }
    setText("");
    setOpenV(null);
    setMsgs((m) => [...m, { role: "student", text: t }]);
    const before = state;
    try {
      // A restored draft may have reached the server after this page was loaded: look before sending it again.
      const again = t === restored.current.trim();
      restored.current = "";
      if (again && (await recover(t, before.turns, { status: 0 }))) return;
      const out = await api.sendTurn(id, t);
      setOffline(out.offline);
      if (out.offline) { try { sessionStorage.setItem(`ajarin-offline-${id}`, "1"); } catch { /* the report falls back to the server mode */ } }
      setMsgs((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { ...copy[copy.length - 1], verdicts: out.verdicts };
        return [...copy, { role: "bobo", text: out.bobo }];
      });
      setState(out.state);
      try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
      react(before, out);
    } catch (ex) {
      if (await recover(t, before.turns, ex)) return;
      setErr(ex.message);
      setText(t);
      setMsgs((m) => m.slice(0, -1));
      bobo.current?.flash("confused", 2);
    } finally {
      setBusy(false);
      if (fine) inputRef.current?.focus(); // on phones, keep Bobo in view instead of opening the keyboard again
    }
  }

  // The reply can get lost (mobile network, timeout, reload) although the server processed the turn.
  // Ask the server before offering to send it again, so a turn is never counted twice.
  async function recover(t, turnsBefore, ex) {
    const running = ex.status === 409 && /masih menjawab/.test(ex.message);
    if (!running && ex.status !== 0 && ex.status < 500 && ex.status !== 409) return false;
    for (let i = 0; i < (running ? 25 : 1); i++) {
      if (i) await new Promise((r) => setTimeout(r, 3000));
      const fresh = await api.session(id).catch(() => null);
      if (!fresh) continue;
      const mine = [...fresh.history].reverse().find((m) => m.role === "student");
      const arrived = mine?.text === t && (running || fresh.state.turns > turnsBefore);
      if (arrived) {
        setState(fresh.state);
        setMsgs(fresh.history.map((m) => ({ role: m.role, text: m.text })));
        try { localStorage.removeItem(draftKey); } catch { /* ignore */ }
        return true;
      }
      if (fresh.state.phase !== "teaching") { location.reload(); return true; }
      if (running && fresh.state.turns > turnsBefore) { // the earlier turn finished; show it, keep this text to send
        setState(fresh.state);
        setMsgs([...fresh.history.map((m) => ({ role: m.role, text: m.text })), { role: "student", text: t }]);
        return false;
      }
    }
    return false;
  }

  // one reaction per turn, by priority: the boss, new gems, then Bobo's own mood
  function react(before, out) {
    const after = out.state;
    const ups = topic.concepts.filter((c) => RANK[after.status[c.id]] > RANK[before.status[c.id]]);
    const nowUnderstood = countUnderstood(after.status, ids);
    const gained = nowUnderstood - countUnderstood(before.status, ids);
    const broke = !before.misconception_fixed && after.misconception_fixed;
    const smug = out.mood === "proud";

    if (gained > 0) setGain({ text: `+${gained} paham`, key: Date.now(), connect: ups.length >= 2 });
    else if (ups.length && ups.every((c) => after.status[c.id] === "partial")) setGain({ text: "sebagian", key: Date.now(), connect: ups.length >= 2 });
    if (ups.length) {
      setPopped(Object.fromEntries(ups.map((c) => [c.id, Date.now()])));
      setTimeout(() => setPopped({}), 900);
      ups.forEach((c, i) => {
        if (after.status[c.id] === "understood") setTimeout(() => bobo.current?.learn(c.short, gemRefs.current[c.id]), 500 + i * 160);
      });
    }

    if (broke) {
      setBoss("broken");
      setBanner({ title: "Bos kalah!", sub: "Bobo nggak sok yakin lagi. Kamu berhasil meluruskan keyakinannya.", key: Date.now() });
      setTimeout(() => setBanner(null), 3200);
      bobo.current?.flash("surprised", 0.9);
      setTimeout(() => bobo.current?.flash("aha", 3), 900);
      play("boss");
      buzz(60);
    } else if (smug) {
      setBoss("reinforced");
      bobo.current?.flash("proud", 3);
      play("smug");
    } else if (ups.some((c) => after.status[c.id] === "understood")) {
      bobo.current?.flash("happy", 2.6);
      play("gem");
    } else if (ups.length) {
      bobo.current?.flash("curious", 2.4);
      play("half");
    } else {
      bobo.current?.flash(MOOD[out.mood] || "neutral", 2.4);
    }
    bobo.current?.talk(out.bobo);

    const said = out.verdicts.map((v) => `${topic.concepts.find((c) => c.id === v.concept_id)?.short}: ${VERDICT[v.verdict]?.[2] || v.verdict}`);
    setAnnounce(`${said.join(". ") || "Belum menyentuh konsep mana pun"}. Bobo paham ${nowUnderstood} dari ${ids.length} konsep.${broke ? " Keyakinan keliru Bobo patah." : ""}`);
  }

  async function finishReview() {
    const missing = ids.length - understood;
    if (missing > 0 && left > 0) {
      const ok = await confirm({ title: "Selesai mengingatkan?", ok: "Selesai", cancel: "Ingatkan lagi",
        body: `Masih ada ${missing} konsep yang belum Bobo ingat. Kalau selesai sekarang, pengingatnya dijadwalkan lagi besok.` });
      if (!ok) return;
    }
    try {
      const r = await api.finishReview(id);
      play(r.ok ? "win" : "soft");
      setPhase("report");
    } catch (e) {
      setErr(e.message);
    }
  }

  async function toTransfer() {
    if (review) { finishReview(); return; }
    const missing = ids.length - understood;
    if (missing > 0 && left > 0) {
      const ok = await confirm({ title: "Lanjut ke uji mandiri?", ok: "Lanjut uji mandiri", cancel: "Ajari lagi",
        body: `Masih ada ${missing} konsep yang belum Bobo pahami${boss !== "broken" ? ", dan keyakinan kelirunya belum patah" : ""}. Setelah lanjut, sesi mengajar ini selesai.` });
      if (!ok) return;
    }
    setPhase("transfer");
  }

  // sentence starters: they give the shape of an explanation, never the content
  const starters = useMemo(() => {
    const list = [];
    if (/contoh/i.test(lastBobo)) list.push(["Contohnya: …", "Contohnya: "]);
    if (boss !== "broken" && state.turns >= 1) list.push(["Sebenarnya nggak selalu gitu, karena …", "Sebenarnya nggak selalu gitu, karena "]);
    list.push(["Misalnya …", "Misalnya, "], ["Bedanya … dan … itu …", "Bedanya "], ["Soalnya …", "Soalnya "], ["Kalau … nggak ada, maka …", "Kalau "]);
    return list.slice(0, 4);
  }, [lastBobo, boss, state.turns]);
  const stuck = msgs.filter((m) => m.role === "student").slice(-2);
  const nextGap = topic.concepts.find((c) => state.status[c.id] !== "understood" && c.pages?.length);
  const showPeek = !review && state.chapter_id && nextGap && stuck.length === 2 && stuck.every((m) => m.verdicts && m.verdicts.length === 0);

  function insert(starter) {
    setText((t) => (t.trim() ? `${t.trimEnd()} ${starter}` : starter));
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
  }

  const tools = (
    <div className="bar-tools">
      <button type="button" className="tool" aria-pressed={sound} aria-label={sound ? "Matikan suara" : "Nyalakan suara"} title={sound ? "Suara nyala" : "Suara mati"}
        onClick={() => { setSound(!sound); setSoundState(!sound); }}>{sound ? "♪" : "♪̸"}</button>
      {teaching && (
        <button type="button" className="tool" aria-pressed={showEval} aria-label={showEval ? "Sembunyikan penilaian" : "Tampilkan penilaian"} title="Penilaian"
          onClick={() => setShowEval((v) => !v)}><Icon name={showEval ? "eye" : "eyeoff"} size={16} /></button>
      )}
    </div>
  );

  return (
    <div className={`classroom ${teaching ? "" : "is-transfer"}`}>
      <Win title={review ? `pengingat · ${topic.title}` : teaching ? `kelas · ${topic.title}` : "uji mandiri · tanpa bantuan AI"} className="classwin" right={tools}>
        <div className="cw-body">
          <div className={`panggung ${teaching ? "" : "lamp"}`}>
            {teaching && !briefing && <BossNote belief={topic.belief} state={boss} compact={phone} />}
            <span className="moodchip">bobo · <b>{moodLabel}</b></span>
            <Bobo ref={bobo} className="stage-bobo" mood={teaching ? "neutral" : "sleepy"} busy={busy} typing={voice.listening || (focus && text.trim().length > 0)}
              notes={notes} fill={phone ? 1.32 : 0.62} lift={phone ? -0.36 : 0.06} turn={phone ? 0.18 : 0.3} crop={phone}
              sleepAfter={teaching ? 75 : 0} onMood={(_, l) => setMoodLabel(l)} label="Bobo, murid yang kamu ajari" />
            <div className="podium" aria-hidden="true" />
            {phone && !teaching && <p className="speech">Zzz… (Bobo tidur, kamu sendirian sekarang)</p>}
            {teaching && !briefing && <Notebook concepts={topic.concepts} slots={slots} refs={gemRefs} popped={popped} compact={phone} />}
            {banner && (
              <div className="banner" key={banner.key} role="status">
                <b>{banner.title}</b>
                <span>{banner.sub}</span>
              </div>
            )}
          </div>

          {teaching ? (
            <div className="chatcol">
              <div className="cc-top">
                <span className="turns mono">giliran <b>{state.turns}</b>/{maxTurns}</span>
                {review ? (
                  <span className="scorepill" aria-label={`Bobo ingat lagi ${understood} dari ${ids.length} konsep`}>
                    ingat lagi <b className="mono">{understood}</b><span className="mono muted">/{ids.length}</span>
                  </span>
                ) : (
                  <span className="scorepill" aria-label={`Bobo sudah paham ${understood} dari ${ids.length} konsep${half ? `, ${half} sebagian` : ""}`}>
                    paham <b className="mono">{understood}</b><span className="mono muted">/{ids.length}</span>
                    {gain && <span key={gain.key} className="gain mono" aria-hidden="true">{gain.text}{gain.connect ? " · koneksi!" : ""}</span>}
                  </span>
                )}
              </div>
              {rulesNote && <p className="ux-rules small"><Icon name="info" size={14} /> <span>{rulesNote}</span></p>}
              <div className="sr-only" aria-live="polite">{announce}</div>

              <div className="log" ref={logRef}>
                {msgs.map((m, i) => (
                  <Message key={i} m={m} i={i} concepts={topic.concepts} showEval={showEval} openV={openV} setOpenV={setOpenV}
                    openPage={state.chapter_id ? (p) => setPeekMaterial(p) : null} demo={!state.chapter_id}
                    hint={i === hintAt ? (offline || mode.offline ? "rules" : "ai") : null}
                    onHintDone={() => { setHintSeen(true); try { localStorage.setItem(HINT_KEY, "1"); } catch { /* shown again next time */ } }} />
                ))}
                {busy && <div className="msg bo typing"><p><span className="dots"><i /><i /><i /></span></p><small className="muted">Bobo lagi mikir, penilai lagi mengecek penjelasanmu…</small></div>}
              </div>

              {err && <ErrorBox error={{ message: err }} />}
              {voice.error && <p className="nudge calm small" role="alert">{voice.error} <button type="button" className="linkish" onClick={voice.clearError}>Tutup</button></p>}
              {allDone && !busy && (
                <div className="nudge ok">
                  <span><b>{review ? "Bobo ingat lagi semuanya!" : "Bobo udah paham semua konsep!"}</b> {review ? "Selesaikan pengingatnya." : boss === "broken" ? "Keyakinan kelirunya juga sudah patah." : "Tinggal patahin keyakinan kelirunya, atau langsung uji mandiri."}</span>
                  <Btn kind="aqua" size="sm" iconRight="right" onClick={toTransfer}>{review ? "Selesai" : "Uji mandiri"}</Btn>
                </div>
              )}
              {!allDone && left > 0 && left <= 3 && <p className="nudge calm small">Sisa {left} giliran lagi. Fokus ke konsep yang gemnya masih kosong.</p>}
              {left <= 0 && (
                <div className="nudge">
                  <span>{review ? "Giliran habis. Lihat apa yang Bobo ingat." : "Giliran habis. Saatnya Bobo tidur dan kamu kerjakan uji mandiri."}</span>
                  <Btn kind="aqua" size="sm" iconRight="right" onClick={() => (review ? finishReview() : setPhase("transfer"))}>{review ? "Lihat hasil" : "Uji mandiri"}</Btn>
                </div>
              )}

              {left > 0 && (
                <>
                  <div className="starters" aria-label="Awal kalimat">
                    {showPeek && <button type="button" className="starter peek" onClick={() => setPeekMaterial(true)}><Icon name="book" size={13} /> Intip materi hal. {nextGap.pages[0]}</button>}
                    {starters.map(([label, value]) => <button key={label} type="button" className="starter" onClick={() => insert(value)}>{label}</button>)}
                  </div>
                  <form className="ask" ref={askRef} onSubmit={send}>
                    <textarea ref={inputRef} rows={2} value={text} maxLength={2000} readOnly={voice.listening}
                      placeholder={voice.listening ? "Bobo dengerin… ngomong aja, tulisannya muncul di sini" : state.turns === 0 ? `Mulai jelasin ${topic.title} ke Bobo…` : "Lanjutkan penjelasanmu…"}
                      aria-label="Penjelasanmu untuk Bobo" className={voice.listening ? "is-listening" : ""}
                      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && fine) { e.preventDefault(); send(); } }} />
                    {voice.supported && (
                      <button type="button" className={`mic ${voice.listening ? "on" : ""}`} disabled={busy}
                        aria-pressed={voice.listening} aria-label={voice.listening ? "Selesai bicara" : "Bicara ke Bobo"}
                        title={voice.listening ? "Selesai bicara" : "Bicara ke Bobo (tanpa mengetik)"}
                        onClick={() => { buzz(15); voice.toggle(); }}>
                        <Icon name={voice.listening ? "stop" : "mic"} size={20} />
                      </button>
                    )}
                    <Btn kind="aqua" icon="send" busy={busy} disabled={!text.trim()} onClick={send} aria-label="Kirim">Kirim</Btn>
                  </form>
                </>
              )}
              <div className="cc-foot">
                <span className="muted small" aria-live="polite">{voice.listening ? "Mendengarkan… ketuk ■ kalau sudah selesai, lalu cek tulisannya sebelum kirim." : fine ? `Enter untuk kirim · Shift+Enter baris baru${voice.supported ? " · 🎙 untuk bicara" : ""}` : voice.supported ? "Ketuk 🎙 untuk bicara, tidak perlu mengetik." : ""}</span>
                <Btn kind={allDone ? "aqua" : "ghost"} size="sm" iconRight="right" disabled={state.turns < 1 || busy} onClick={toTransfer}>{review ? "Selesai mengingatkan" : "Selesai, lanjut uji mandiri"}</Btn>
              </div>
            </div>
          ) : (
            <Transfer id={id} onDone={() => setPhase("report")}
              onResult={(ok) => {
                if (ok) { bobo.current?.flash("surprised", 0.8); setTimeout(() => bobo.current?.flash("proud", 3.2), 800); play("right"); }
                else { bobo.current?.flash("thinking", 3); play("soft"); }
              }} />
          )}
        </div>

        {briefing && teaching && (
          <Briefing topic={topic} maxTurns={maxTurns} onStart={startTeaching} review={review} />
        )}
      </Win>
      {peekMaterial && state.chapter_id && <MaterialText chapterId={state.chapter_id} page={typeof peekMaterial === "number" ? peekMaterial : undefined} onClose={() => setPeekMaterial(false)} />}
      {confirmDialog}
    </div>
  );
}

const HINT = {
  ai: "Chip ini dari penilai AI, bukan dari Bobo. Ketuk chip untuk lihat alasannya.",
  rules: "Chip ini dari penilai aturan kata kunci (mode offline), bukan dari Bobo. Ketuk chip untuk lihat alasannya.",
};

function Message({ m, i, concepts, showEval, openV, setOpenV, openPage, demo, hint, onHintDone }) {
  const open = openV && openV[0] === i ? m.verdicts?.[openV[1]] : null;
  const label = (cid) => concepts.find((c) => c.id === cid)?.short || cid;
  const fullLabel = (cid) => concepts.find((c) => c.id === cid)?.label || cid;
  return (
    <div className={`msg ${m.role === "bobo" ? "bo" : "me"}`}>
      <p>{open?.evidence_quote ? highlight(m.text, open.evidence_quote) : m.text}</p>
      {showEval && m.verdicts && (
        <div className="verdicts" aria-label="Penilaian untuk pesan ini">
          {m.verdicts.length === 0 && <span className="vchip v-empty">belum menyentuh konsep mana pun</span>}
          {m.verdicts.map((v, j) => {
            const [cls, , word] = VERDICT[v.verdict] || ["empty", "", v.verdict];
            const isOpen = openV && openV[0] === i && openV[1] === j;
            return (
              <button key={j} type="button" className={`vchip v-${cls}`} aria-expanded={!!isOpen} onClick={() => setOpenV(isOpen ? null : [i, j])}>
                <span className={`gem g-${cls} mini`} aria-hidden="true"><i /></span>{label(v.concept_id)} · {word}
              </button>
            );
          })}
          {open && (
            <div className="vnote">
              <p><Icon name="info" size={13} /> {open.note}</p>
              <Basis basis={open.basis} correct={open.verdict === "correct"} openPage={openPage} demo={demo} label={fullLabel(open.concept_id)} />
            </div>
          )}
          {hint && (
            <div className="ux-hint" role="note">
              <p>{HINT[hint]}</p>
              <button type="button" className="ux-hint-ok" onClick={onHintDone}>Oke</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// What the verdict was checked against: always the pages of the student's own material; the quote itself only
// once the concept is correct, so the student keeps explaining in their own words instead of copying it.
// The built-in demo topic has no pages and its "quote" is the English rubric criterion: name the concept instead.
function Basis({ basis, correct, openPage, demo, label }) {
  if (!basis || (!basis.pages?.length && !basis.quote)) return null;
  const pages = basis.pages || [];
  const rubric = demo && !pages.length && !basis.verified;
  return (
    <div className="basis">
      <span className="basis-h">dasar penilaian</span>
      {rubric && <span className="basis-pages">Dicek terhadap kriteria konsep “{label}” di topik demo.</span>}
      {!rubric && basis.quote && (
        <blockquote>“{basis.quote}”{basis.verified && <span className="basis-ok" title="Kalimat ini ditemukan persis di materimu"><Icon name="check" size={12} /> ada di materimu</span>}</blockquote>
      )}
      {pages.length > 0 && (
        <span className="basis-pages">
          {correct || basis.quote ? "Dari materimu" : "Dicek terhadap materimu"} hal.{" "}
          {pages.slice(0, 4).map((p, k) => (
            <span key={p}>{k > 0 && ", "}{openPage ? <button type="button" className="linkish" onClick={() => openPage(p)}>{p}</button> : p}</span>
          ))}
          {!correct && " · kutipannya muncul setelah konsep ini benar, biar kamu tetap pakai kata-katamu sendiri."}
        </span>
      )}
    </div>
  );
}

function highlight(text, quote) {
  const q = quote.replace(/\.\.\.$/, "");
  const at = text.indexOf(q);
  if (at < 0) return text;
  return [text.slice(0, at), <mark key="m">{text.slice(at, at + q.length)}</mark>, text.slice(at + q.length)];
}

// ---------------------------------------------------------------- mission briefing before the first message
function Briefing({ topic, maxTurns, onStart, review }) {
  if (review) {
    return (
      <div className="briefing" role="dialog" aria-modal="false" aria-labelledby="brief-h">
        <div className="brief-card">
          <span className="label">bobo lupa!</span>
          <h2 id="brief-h">Ingatkan Bobo <span>{topic.title}</span></h2>
          <p>Udah beberapa hari sejak kamu ngajarin dia. Sekarang dia lupa-lupa ingat, dan keyakinan lamanya muncul lagi:</p>
          <BossNote belief={topic.belief} state="active" />
          <div className="brief-goal">
            <b>Bobo perlu ingat lagi {topic.concepts.length} konsep</b>
            <Notebook concepts={topic.concepts} slots={{}} />
          </div>
          <ul className="brief-rules">
            <li><Icon name="book" size={16} /><span><b>Tutup catatanmu.</b> Jelasin dari ingatan. Justru ini yang membantu materi lebih awet.</span></li>
            <li><Icon name="target" size={16} /><span>Patahin lagi keyakinan lamanya pakai alasan.</span></li>
          </ul>
          <p className="muted small">Maks {maxTurns} giliran, tanpa soal uji mandiri. Kalau berhasil, bab ini jadi <b>diingat</b> dan Bobo baru lupa lagi jauh lebih lama.</p>
          <div className="ux-brief-act"><Btn kind="aqua" size="lg" icon="refresh" onClick={onStart}>Mulai mengingatkan</Btn></div>
        </div>
      </div>
    );
  }
  return (
    <div className="briefing" role="dialog" aria-modal="false" aria-labelledby="brief-h">
      <div className="brief-card">
        <span className="label">misi hari ini</span>
        <h2 id="brief-h">Ajarin Bobo <span>{topic.title}</span></h2>
        <BossNote belief={topic.belief} state="active" />
        <div className="brief-goal">
          <b>Bobo perlu paham {topic.concepts.length} konsep</b>
          <Notebook concepts={topic.concepts} slots={{}} />
        </div>
        <ul className="brief-rules">
          <li><Icon name="chat" size={16} /><span>Jelasin pakai kata-katamu sendiri. Tiap konsep yang Bobo pahami jadi gem di catatannya.</span></li>
          <li><Icon name="target" size={16} /><span>Patahin keyakinan Bobo pakai <b>alasan</b>, bukan cuma bilang “salah”.</span></li>
          <li><Icon name="lock" size={16} /><span>Terakhir ada 1 soal uji mandiri: Bobo tidur, tanpa bantuan AI.</span></li>
        </ul>
        <p className="muted small">Maks {maxTurns} giliran. Nggak ada timer kok, santai aja.</p>
        <div className="ux-brief-act"><Btn kind="aqua" size="lg" icon="play" onClick={onStart}>Mulai ngajar!</Btn></div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- solo question (no Bobo, no AI)
function Transfer({ id, onDone, onResult }) {
  const q = useLoad(() => api.transferQuestion(id), [id]);
  const [picked, setPicked] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(0);
  const toast = useToast();
  const d = q.data;

  useEffect(() => {
    if (!result?.trace || shown >= result.trace.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), 700);
    return () => clearTimeout(t);
  }, [result, shown]);

  async function answer() {
    if (picked == null) return;
    setBusy(true);
    try {
      const value = d.kind === "choice" ? picked : d.options[picked];
      const r = await api.answerTransfer(id, value);
      setResult(r);
      onResult(r.correct);
    } catch (e) {
      const fresh = await api.session(id).catch(() => null);
      if (fresh?.state.phase === "done") { onDone(); return; } // the answer was saved; only the reply got lost
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <div className="chatcol">{q.error ? <ErrorBox error={q.error} onRetry={q.reload} /> : <Spinner label="Menyiapkan soal…" />}</div>;
  const correctIdx = result ? (d.kind === "choice" ? result.answer : d.options.indexOf(result.answer)) : -1;
  const cur = result?.trace && shown > 0 ? result.trace[shown - 1] : null;
  const traceDone = !result?.trace || shown >= result.trace.length;
  return (
    <div className="chatcol transfer">
      <div className="solo-head">
        <span className="solo-lock" aria-hidden="true"><Icon name="lock" size={18} /></span>
        <div>
          <b>Ssst… sekarang kamu sendirian.</b>
          <p className="muted small">Bobo tidur dan AI dimatikan. Satu soal ini nunjukin kamu bisa menerapkannya tanpa bantuan.</p>
        </div>
      </div>
      <p className="tf-q">{d.question}</p>
      {d.array && (
        <div className="arr" aria-label="Array">
          {d.array.map((x, i) => {
            const out = cur && (i < cur.low || i > cur.high);
            const mid = cur && i === cur.mid;
            return <div key={i} className={`cell ${out ? "out" : ""} ${mid ? "mid" : ""}`}><b>{x}</b><small>[{i}]</small></div>;
          })}
        </div>
      )}
      <div className="opts" role="radiogroup" aria-label="Pilihan jawaban">
        {d.options.map((o, i) => {
          const cls = result ? (i === correctIdx ? "right" : i === picked ? "wrong" : "dim") : picked === i ? "on" : "";
          return (
            <button key={i} type="button" role="radio" aria-checked={picked === i} disabled={!!result} className={`opt ${cls}`} onClick={() => setPicked(i)}>
              <span className="mono">{String.fromCharCode(65 + i)}</span><span>{String(o)}</span>
              {result && i === correctIdx && <Icon name="check" size={16} />}
              {result && i === picked && i !== correctIdx && <Icon name="x" size={16} />}
            </button>
          );
        })}
      </div>
      {!result ? (
        <div className="tf-act"><Btn kind="aqua" size="lg" icon="lock" busy={busy} disabled={picked == null} onClick={answer}>Kunci jawaban</Btn></div>
      ) : (
        <div className={`tf-result ${result.correct ? "ok" : "bad"}`}>
          <b>{result.correct ? "Kok kamu bisa?! Keren, kamu bisa menerapkannya sendiri." : "Belum tepat. Nggak papa, kita cek bareng."}</b>
          {result.explanation && <p>{result.explanation}</p>}
          {result.trace && (
            <ol className="trace mono">
              {result.trace.slice(0, shown).map((s, i) => <li key={i}>low={s.low} high={s.high} mid={s.mid} · {s.note}</li>)}
            </ol>
          )}
          {traceDone && <Btn kind="aqua" iconRight="right" onClick={onDone}>Lihat hasil</Btn>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- results
const CONF_WORD = ["", "belum paham", "baru dengar", "paham sedikit", "lumayan", "cukup paham", "paham betul", "bisa ngajar"];

const edge = (pct) => (pct > 85 ? "er" : pct < 15 ? "el" : "");

function useCountUp(target, run) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (reducedMotion()) { setV(target); return; }
    let raf;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 900);
      setV(Math.round(target * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run]);
  return v;
}

function Confetti() {
  const bits = useMemo(() => Array.from({ length: 36 }, (_, i) => ({
    left: Math.random() * 100, delay: Math.random() * 0.5, dur: 1.8 + Math.random() * 1.2, rot: Math.random() * 360,
    color: ["var(--bobo)", "var(--c-teal)", "var(--c-coral)", "var(--c-mint)", "var(--c-violet)"][i % 5],
  })), []);
  if (reducedMotion()) return null;
  return (
    <div className="confetti" aria-hidden="true">
      {bits.map((b, i) => <i key={i} style={{ left: `${b.left}%`, animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s`, background: b.color, transform: `rotate(${b.rot}deg)` }} />)}
    </div>
  );
}

// Did the keyword rules grade a turn of this session in this tab? (TurnOut.offline, remembered for the report)
const sawOfflineTurn = (id) => { try { return sessionStorage.getItem(`ajarin-offline-${id}`) === "1"; } catch { return false; } };

// "Sebelum ujian:" — at most 4 concrete steps from studyActions (readiness.js), on the yellow sticky.
function StudyPlan({ actions, onPage, title = "Sebelum ujian" }) {
  if (!actions.length) return null;
  return (
    <section className="sticky ux-plan" aria-labelledby="ux-plan-h">
      <h2 id="ux-plan-h">{title}</h2>
      <ol>
        {actions.map((a, i) => (
          <li key={a.key}>
            <span className="ux-plan-n" aria-hidden="true">{i + 1}</span>
            <div className="ux-plan-body">
              {a.target ? <PracticeTarget target={a.target} onOpenPage={onPage} /> : <p>{a.text}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Report({ id, data }) {
  const r = useLoad(() => api.report(id), [id]);
  const projectId = data.project_id;
  const chapterId = data.state.chapter_id;
  const chapter = useLoad(() => chapterId ? api.chapter(chapterId) : Promise.resolve(null), [chapterId]);
  const proj = useLoad(() => (projectId ? api.project(projectId) : Promise.resolve(null)), [projectId]);
  const narrow = useMedia("(max-width: 860px)"); // one-column report with the sticky action bar (styles.css)
  const [again, setAgain] = useState(false);
  const [skip, setSkip] = useState(false);
  const [played, setPlayed] = useState(false);
  const [page, setPage] = useState(null); // material page opened from the plan
  const rep = r.data;
  const mastered = isMastered(rep);
  const count = useCountUp(rep?.score_pct || 0, !!rep);

  useEffect(() => {
    if (!rep || played) return;
    setPlayed(true);
    const t = setTimeout(() => play(mastered ? "win" : "soft"), 500);
    return () => clearTimeout(t);
  }, [rep, mastered, played]);

  if (!rep) return r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Spinner label="Menyusun hasil…" />;
  const calibration = CALIBRATION[rep.calibration.code];
  const gap = Math.abs(rep.confidence_pct - rep.score_pct);
  const transferPts = rep.transfer.correct ? 30 : 0;
  const conceptPts = rep.score_pct - transferPts;
  const chapters = proj.data?.chapters || [];
  const idx = chapters.findIndex((c) => c.id === rep.chapter_id);
  const nextCh = idx >= 0 ? chapters.slice(idx + 1).find((c) => !MASTERED.includes(c.learning.status)) : null;
  const review = idx >= 0 ? chapters[idx].learning?.review || null : null;
  const targets = practiceTargets(rep, chapter.data);
  const plan = studyActions(rep, targets, review);
  const note = gradingNote({ offlineTurns: rep.offline_turns, turns: rep.turns, sawOffline: sawOfflineTurn(id) });
  const title = data.topic.title;
  const slots = Object.fromEntries(rep.concepts.map((c) => [c.id, c.status === "understood" ? "full" : c.status === "partial" ? "half" : c.status === "misconception" && (c.id !== rep.misconception.concept || rep.misconception.reinforced) ? "wrong" : "empty"]));
  const concepts = data.topic.concepts;
  const mis = rep.misconception;
  const gaps = [];
  if (rep.score_pct < 80) gaps.push(`butuh skor 80, kamu ${rep.score_pct}`);
  if (!rep.transfer.correct) gaps.push(rep.transfer.answered ? "uji mandiri belum tepat" : "uji mandiri belum dikerjakan");

  // one main action; on phones it is the only button in the sticky bar and the others follow the content
  const openAgain = (e) => { e.stopPropagation(); setAgain(true); };
  let primary, others;
  if (rep.chapter_id) {
    const back = <Btn key="back" kind="ghost" icon="left" onClick={() => go(paths.chapter(rep.chapter_id, "riwayat"))}>Kembali ke bab</Btn>;
    if (chapter.data && chapter.data.chapter.status !== "ready") {
      primary = <Btn kind="aqua" size="lg" icon="book" onClick={() => go(paths.chapter(rep.chapter_id))}>Lihat materi dan peta bab</Btn>;
    } else if (mastered && review?.due) {
      primary = <Btn kind="aqua" size="lg" icon="refresh" onClick={() => go(paths.chapter(rep.chapter_id, "riwayat"))}>Buka pengingat bab</Btn>;
      others = [<Btn key="again" kind="silver" size="lg" icon="play" onClick={openAgain}>Ajari ulang bab ini</Btn>];
    } else if (nextCh && mastered) {
      primary = <Btn key="next" kind="aqua" size="lg" iconRight="right" onClick={() => go(paths.chapter(nextCh.id))}>Lanjut bab: {nextCh.title}</Btn>;
      others = [<Btn key="again" kind="silver" size="lg" icon="refresh" onClick={openAgain}>Ajari ulang</Btn>, back];
    } else {
      primary = <Btn key="again" kind={mastered ? "silver" : "aqua"} size="lg" icon="refresh" onClick={openAgain}>Ajari ulang</Btn>;
      others = [back];
    }
  } else {
    primary = <Btn key="new" kind="aqua" size="lg" icon="book" onClick={() => go(paths.shelf())}>Ke rak untuk buat proyek</Btn>;
    others = [<Btn key="again" kind="silver" size="lg" icon="refresh" onClick={openAgain}>Coba demo lagi</Btn>];
  }
  const planBox = <StudyPlan actions={plan} onPage={setPage} />;

  return (
    <div className={`report ${skip ? "no-anim" : ""}`} onClick={() => setSkip(true)}>
      <Win title={`hasil · ${title}`} className="rep-hero">
        {mastered && <Confetti />}
        <div className="rh-body">
          <div className="rh-stage" aria-hidden="true">
            <Bobo mood={mastered ? "excited" : rep.calibration.code === "overconfident" ? "embarrassed" : "happy"} notes={rep.concepts.filter((c) => c.status === "understood").map((c) => c.label)} fill={0.8} turn={-0.2} />
            <div className="podium" />
          </div>
          <div className="rh-text">
            <div className="rv" style={{ "--d": "100ms" }}>
              {mastered
                ? <div className="stamp">{rep.chapter_id ? "bab dikuasai" : "topik dikuasai"}</div>
                : <div className="gapline"><b>{rep.score_pct >= 65 ? "Tinggal dikit lagi:" : "Belum dikuasai:"}</b> {gaps.join(" dan ")}.</div>}
            </div>
            <div className="rv score" style={{ "--d": "500ms" }}>
              <b className="mono-num">{skip ? rep.score_pct : count}</b><span>/100</span>
              <small className="mono">{conceptPts} dari ngajar + {transferPts} dari uji mandiri</small>
            </div>
            {note && <p className="rv ux-rules" style={{ "--d": "500ms" }}><Icon name="info" size={14} /> <span>{note}</span></p>}
            <div className="rv calib" style={{ "--d": "900ms" }}>
              <h3 className="ux-calib-h">Tebakanmu vs hasil</h3>
              <div className="track" role="img" aria-label={`Tebakanmu ${rep.confidence_pct}, hasilmu ${rep.score_pct}`}>
                <span className={`mark guess ${edge(rep.confidence_pct)}`} style={{ left: `${rep.confidence_pct}%` }}><i /><em>tebakanmu {rep.confidence}/7</em></span>
                <span className={`mark real ${edge(rep.score_pct)}`} style={{ left: `${rep.score_pct}%` }}><i /><em>hasilmu {rep.score_pct}</em></span>
              </div>
              <p>{calibration && <span className={`calchip t-${calibration.tone}`}>{calibration.label}</span>} Selisih {gap} poin pada latihan ini.</p>
              <p className="muted small">Kamu bilang “{CONF_WORD[rep.confidence]}” (skala 1–7: {rep.confidence}, setara {rep.confidence_pct} dari 100).</p>
            </div>
            <div className="rv" style={{ "--d": "1300ms" }}>
              <Notebook concepts={concepts} slots={slots} stagger />
            </div>
            <div className={`rv bossline b-${mis.fixed ? "broken" : mis.reinforced ? "reinforced" : "active"}`} style={{ "--d": "1700ms" }}>
              <Icon name="target" size={16} />
              <span>
                {mis.fixed ? <><b>Keyakinan keliru Bobo patah.</b> Dulu dia yakin “{mis.belief}”</>
                  : mis.reinforced ? <><b>Bobo malah makin yakin:</b> “{mis.belief}” Bahas lagi bagian ini, ya.</>
                    : <><b>Keyakinan Bobo belum diluruskan.</b> “{mis.belief}”</>}
              </span>
            </div>
          </div>
        </div>
        {!skip && <button type="button" className="skipbtn" onClick={(e) => { e.stopPropagation(); setSkip(true); }}>Lewati animasi</button>}
      </Win>

      {!narrow && <div className="rep-cta">{primary}{others}</div>}
      {narrow && planBox}

      <div className="rep-grid">
        <Win title="yang bobo pahami" className="rep-concepts">
          <ol>
            {rep.concepts.map((c) => {
              const slot = slots[c.id];
              return (
                <li key={c.id} className={`rc s-${slot}`}>
                  <div className="rc-head">
                    <span className={`gem g-${slot} solo`} aria-hidden="true"><i /></span>
                    <b>{c.label}</b>
                    <span className="rc-st">{STATUS_WORD[slot]}</span>
                  </div>
                  {c.misconception_note && <p className="rc-mis"><Icon name="target" size={14} /> {c.misconception_note}</p>}
                  {c.evidence && (
                    <details className="rc-ev">
                      <summary>lihat kata-katamu</summary>
                      <p>“{c.evidence}”</p>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        </Win>

        <div className="rep-side">
          <Win title="uji mandiri" className="rep-transfer">
            <div className="pad">
              <span className={`calchip t-${rep.transfer.correct ? "ok" : "bad"}`}>{!rep.transfer.answered ? "belum dikerjakan" : rep.transfer.correct ? "benar" : "belum tepat"}</span>
              <p className="small">{!rep.transfer.answered ? "Belum ada jawaban untuk soal ini." : rep.transfer.correct ? "Kamu menjawab soal ini dengan benar tanpa bantuan Bobo." : "Jawabanmu pada soal ini belum tepat."}</p>
              {rep.transfer.explanation && <p className="muted small">{rep.transfer.explanation}</p>}
            </div>
          </Win>
          {!narrow && planBox}
        </div>
      </div>
      {narrow && <div className="ux-rep-more">{others}</div>}
      {narrow && <div className="rep-cta">{primary}</div>}
      {page !== null && rep.chapter_id && <MaterialText chapterId={rep.chapter_id} page={page} onClose={() => setPage(null)} />}
      {again && <StartSession open onClose={() => setAgain(false)} chapter={rep.chapter_id ? { id: rep.chapter_id, title } : null} topic={rep.chapter_id ? null : { id: data.state.topic_id, title }} />}
    </div>
  );
}

// ---------------------------------------------------------------- reminder results
function ReviewResult({ id, data }) {
  const r = useLoad(() => api.report(id), [id]);
  const chapterId = data.state.chapter_id;
  const chapter = useLoad(() => chapterId ? api.chapter(chapterId) : Promise.resolve(null), [chapterId]);
  const [page, setPage] = useState(null);
  if (!r.data) return r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Spinner label="Menyusun hasil…" />;
  const rep = r.data;
  const concepts = data.topic.concepts;
  const slots = Object.fromEntries(rep.concepts.map((c) => [c.id, c.status === "understood" ? "full" : c.status === "partial" ? "half" : c.status === "misconception" ? "wrong" : "empty"]));
  const targets = practiceTargets({
    ...rep,
    misconception: { ...rep.misconception, concept: data.topic.misconception_concept },
  }, chapter.data, data.map_version);
  const next = rep.next;
  const note = gradingNote({ offlineTurns: rep.offline_turns, turns: rep.turns, sawOffline: sawOfflineTurn(id) });
  return (
    <div className="report">
      <Win title={`pengingat · ${data.topic.title}`} className="rep-hero">
        {rep.ok && <Confetti />}
        <div className="rh-body">
          <div className="rh-stage" aria-hidden="true">
            <Bobo mood={rep.ok ? "love" : "embarrassed"} fill={0.8} turn={-0.2} notes={rep.concepts.filter((c) => c.status === "understood").map((c) => c.label)} />
            <div className="podium" />
          </div>
          <div className="rh-text">
            <div className="rv" style={{ "--d": "100ms" }}>
              {rep.ok ? <div className="stamp gold">bobo ingat lagi!</div>
                : (
                  <div className="gapline">
                    <b>Masih ada {targets.length} konsep yang perlu dilatih.</b>
                  </div>
                )}
            </div>
            {note && <p className="rv ux-rules" style={{ "--d": "300ms" }}><Icon name="info" size={14} /> <span>{note}</span></p>}
            <div className="rv" style={{ "--d": "500ms" }}>
              <Notebook concepts={concepts} slots={slots} stagger />
            </div>
            <div className={`rv bossline b-${rep.misconception.fixed ? "broken" : "active"}`} style={{ "--d": "1100ms" }}>
              <Icon name="target" size={16} />
              <span>{rep.misconception.fixed ? <><b>Keyakinan lama Bobo patah lagi.</b> “{rep.misconception.belief}”</> : <><b>Keyakinan lama Bobo masih nempel:</b> “{rep.misconception.belief}”</>}</span>
            </div>
            {next && (
              <div className="rv nextreview" style={{ "--d": "1500ms" }}>
                <div className="stages">
                  {Array.from({ length: next.steps }, (_, i) => <i aria-hidden="true" key={i} className={i < next.stage ? "on" : ""} />)}
                  <span className="mono small">{next.stage} pengingat berhasil</span>
                </div>
                <p>{next.due ? "Pengingat berikutnya sudah bisa dimulai." : `Pengingat berikutnya ${inDays(next.due_at)} (${dateLong(next.due_at)}).`}</p>
              </div>
            )}
          </div>
        </div>
      </Win>
      <div className="rep-cta">
        {rep.chapter_id && <Btn kind="aqua" size="lg" icon="left" onClick={() => go(paths.chapter(rep.chapter_id, "riwayat"))}>Kembali ke bab</Btn>}
        {rep.project_id && <Btn kind="silver" size="lg" icon="book" onClick={() => go(paths.project(rep.project_id))}>Bab lain</Btn>}
      </div>
      <StudyPlan actions={targets.map((target) => ({ key: target.id, target }))} onPage={setPage} title="Untuk pengingat berikutnya" />
      {page !== null && chapterId && <MaterialText chapterId={chapterId} page={page} onClose={() => setPage(null)} />}
    </div>
  );
}
