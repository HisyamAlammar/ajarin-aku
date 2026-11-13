import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import Bobo from "../components/Bobo.jsx";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, ErrorBox, Icon, Spinner, Win, useConfirm, useToast } from "../components/ui.jsx";
import { go, paths, useLoad } from "../lib.js";

const STATUS = {
  unknown: ["idle", "belum dijelaskan"],
  partial: ["warn", "paham sebagian"],
  understood: ["ok", "sudah paham"],
  misconception: ["bad", "masih keliru"],
};
const VERDICT = { correct: ["ok", "benar"], partial: ["warn", "sebagian"], incorrect: ["bad", "keliru"] };
// backend mood → Bobo expression
const MOOD = { happy: "happy", proud: "proud", confused: "confused", thinking: "curious", neutral: "neutral" };

export default function SessionPage({ id }) {
  const s = useLoad(() => api.session(id), [id]);
  const [phase, setPhase] = useState(null);
  useEffect(() => { if (s.data) setPhase((p) => p || (s.data.state.phase === "done" ? "report" : "teach")); }, [s.data]);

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
      {phase === "report" ? <Report id={id} data={s.data} /> : <Room id={id} data={s.data} phase={phase} setPhase={setPhase} />}
    </main>
  );
}

// ---------------------------------------------------------------- the classroom
function Room({ id, data, phase, setPhase }) {
  const topic = data.topic;
  const [state, setState] = useState(data.state);
  const [msgs, setMsgs] = useState(() => data.history.map((m) => ({ role: m.role, text: m.text })));
  const [text, setText] = useState("");
  const [focus, setFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [showEval, setShowEval] = useState(() => { try { return localStorage.getItem("ajarin-eval") !== "0"; } catch { return true; } });
  const [moodLabel, setMoodLabel] = useState("menyimak");
  const [offline, setOffline] = useState(false);
  const bobo = useRef(null);
  const chipRefs = useRef({});
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const [confirm, confirmDialog] = useConfirm();

  const concepts = topic.concepts;
  const understood = concepts.filter((c) => state.status[c.id] === "understood").length;
  const misConcept = concepts.find((c) => c.id === topic.misconception_concept);
  const notes = useMemo(() => concepts.filter((c) => data.state.status[c.id] === "understood").map((c) => c.short), []); // eslint-disable-line react-hooks/exhaustive-deps
  const teaching = phase === "teach";

  useEffect(() => { try { localStorage.setItem("ajarin-eval", showEval ? "1" : "0"); } catch { /* ignore */ } }, [showEval]);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => {
    if (data.history.length === 1 && teaching) {
      const t = setTimeout(() => { bobo.current?.flash("proud", 2.4); bobo.current?.talk(data.history[0].text); }, 400);
      return () => clearTimeout(t);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(e) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setErr("");
    setBusy(true);
    setText("");
    setMsgs((m) => [...m, { role: "student", text: t }]);
    const before = state;
    try {
      const out = await api.sendTurn(id, t);
      setOffline(out.offline);
      setMsgs((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { ...copy[copy.length - 1], verdicts: out.verdicts };
        return [...copy, { role: "bobo", text: out.bobo, mood: out.mood }];
      });
      setState(out.state);
      const fixed = !before.misconception_fixed && out.state.misconception_fixed;
      bobo.current?.flash(fixed ? "aha" : MOOD[out.mood] || "neutral", fixed ? 3 : 2.6);
      bobo.current?.talk(out.bobo);
      concepts.forEach((c, i) => {
        if (out.state.status[c.id] === "understood" && before.status[c.id] !== "understood") {
          setTimeout(() => bobo.current?.learn(c.short, chipRefs.current[c.id]), 700 + i * 120);
        }
      });
    } catch (ex) {
      setErr(ex.message);
      setText(t);
      setMsgs((m) => m.slice(0, -1));
      bobo.current?.flash("confused", 2);
    } finally {
      setBusy(false);
      if (matchMedia("(pointer: fine)").matches) inputRef.current?.focus(); // on phones, keep Bobo in view
    }
  }

  async function toTransfer() {
    const left = concepts.length - understood;
    if (left > 0) {
      const ok = await confirm({ title: "Lanjut ke uji mandiri?", ok: "Lanjut uji mandiri", cancel: "Ajari lagi",
        body: `Masih ada ${left} konsep yang belum Bobo pahami${!state.misconception_fixed ? ", dan keyakinan kelirunya belum diluruskan" : ""}. Setelah lanjut, sesi mengajar ini selesai.` });
      if (!ok) return;
    }
    setPhase("transfer");
  }

  const placeholder = state.turns === 0 ? `Mulai jelaskan ${topic.title} ke Bobo…` : "Lanjutkan penjelasanmu…";
  return (
    <div className={`classroom ${teaching ? "" : "is-transfer"}`}>
      <Win title={teaching ? `kelas · ${topic.title}` : "uji mandiri · bobo dan AI dimatikan"} className="classwin">
        <div className="cw-body">
          <div className="panggung">
            <div className="hud">
              <span className="hudchip">giliran <b>{state.turns}</b></span>
              <span className="hudchip">bobo <b>{teaching ? moodLabel : "tidur"}</b></span>
            </div>
            <Bobo ref={bobo} className="stage-bobo" mood={teaching ? "neutral" : "sleepy"} busy={busy} typing={focus && text.trim().length > 0}
              notes={notes} fill={0.66} lift={0.08} turn={0.32} sleepAfter={teaching ? 75 : 0} onMood={(_, l) => setMoodLabel(l)} label="Bobo, murid yang kamu ajari" />
            <div className="podium" aria-hidden="true" />
            <div className="mission">
              <Icon name="target" size={16} />
              {state.misconception_fixed
                ? <span><b>Misi beres.</b> Keyakinan keliru Bobo soal {misConcept?.label} sudah kamu luruskan.</span>
                : <span><b>Misi:</b> Bobo salah paham soal <b>{misConcept?.label}</b>. Luruskan dengan alasan, bukan cuma “kamu salah”.</span>}
            </div>
          </div>

          {teaching ? (
            <div className="chatcol">
              <p className="mission-inline small">
                <Icon name="target" size={14} />
                {state.misconception_fixed ? <span><b>Misi beres.</b> Keyakinan keliru Bobo sudah kamu luruskan.</span>
                  : <span><b>Misi:</b> luruskan keyakinan Bobo soal <b>{misConcept?.label}</b>.</span>}
              </p>
              <div className="cc-head">
                <div className="cchips" aria-label="Konsep yang perlu dijelaskan">
                  {concepts.map((c) => {
                    const [tone, label] = STATUS[state.status[c.id]] || STATUS.unknown;
                    return <span key={c.id} ref={(el) => { chipRefs.current[c.id] = el; }} className={`chip t-${tone}`} title={`${c.label}: ${label}`}>{c.short}</span>;
                  })}
                </div>
                <div className="cc-progress">
                  <span className="mono small"><b>{understood}</b>/{concepts.length} dipahami</span>
                  <label className="switch"><input type="checkbox" checked={showEval} onChange={(e) => setShowEval(e.target.checked)} /><span>Penilaian Evaluator</span></label>
                </div>
              </div>

              <div className="log" ref={logRef} aria-live="polite">
                {msgs.map((m, i) => (
                  <div key={i} className={`msg ${m.role === "bobo" ? "bo" : "me"}`}>
                    <p>{m.text}</p>
                    {showEval && m.verdicts && <Verdicts verdicts={m.verdicts} concepts={concepts} />}
                    {showEval && m.role === "student" && m.verdicts && m.verdicts.length === 0 && <div className="verdicts"><span className="vchip t-idle">belum menyentuh konsep mana pun</span></div>}
                  </div>
                ))}
                {busy && <div className="msg bo typing"><p><span className="dots"><i /><i /><i /></span></p><small className="muted">Evaluator sedang menilai…</small></div>}
              </div>

              {err && <ErrorBox error={{ message: err }} />}
              {offline && <p className="offline-note small"><Icon name="info" size={14} /> Mode offline: penilaian memakai kata kunci, bukan AI.</p>}
              <form className="ask" onSubmit={send}>
                <textarea ref={inputRef} rows={2} value={text} maxLength={2000} placeholder={placeholder} aria-label="Penjelasanmu untuk Bobo"
                  onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                <Btn kind="aqua" icon="send" busy={busy} disabled={!text.trim()} onClick={send} aria-label="Kirim">Kirim</Btn>
              </form>
              <div className="cc-foot">
                <span className="muted small">Enter untuk kirim · Shift+Enter baris baru</span>
                <Btn kind={understood === concepts.length ? "aqua" : "silver"} size="sm" iconRight="right" disabled={state.turns < 1 || busy} onClick={toTransfer}>Selesai, uji mandiri</Btn>
              </div>
            </div>
          ) : (
            <Transfer id={id} onDone={() => setPhase("report")} onResult={(ok) => bobo.current?.flash(ok ? "excited" : "embarrassed", 3)} />
          )}
        </div>
      </Win>
      {confirmDialog}
    </div>
  );
}

function Verdicts({ verdicts, concepts }) {
  const [open, setOpen] = useState(null);
  if (!verdicts.length) return null;
  const label = (cid) => concepts.find((c) => c.id === cid)?.short || cid;
  return (
    <div className="verdicts">
      {verdicts.map((v, i) => {
        const [tone, word] = VERDICT[v.verdict] || ["idle", v.verdict];
        return (
          <button key={i} type="button" className={`vchip t-${tone}`} aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
            {label(v.concept_id)} · {word}
          </button>
        );
      })}
      {open != null && verdicts[open] && (
        <div className="vnote">
          <p>{verdicts[open].note}</p>
          {verdicts[open].evidence_quote && <p className="muted">Bagian yang dinilai: “{verdicts[open].evidence_quote}”</p>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- transfer question (no Bobo, no AI)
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
      <div className="tf-head">
        <span className="label"><Icon name="lock" size={13} /> tanpa bantuan</span>
        <p className="muted small">Bobo sedang tidur dan AI dimatikan. Kerjakan dari pemahamanmu sendiri.</p>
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
        <div className="tf-act"><Btn kind="aqua" icon="check" busy={busy} disabled={picked == null} onClick={answer}>Kunci jawaban</Btn></div>
      ) : (
        <div className={`tf-result ${result.correct ? "ok" : "bad"}`}>
          <b>{result.correct ? "Benar! Kamu bisa menerapkannya sendiri." : "Belum tepat."}</b>
          {result.explanation && <p>{result.explanation}</p>}
          {result.trace && (
            <ol className="trace mono">
              {result.trace.slice(0, shown).map((s, i) => <li key={i}>low={s.low} high={s.high} mid={s.mid} · {s.note}</li>)}
            </ol>
          )}
          {traceDone && <Btn kind="aqua" iconRight="right" onClick={onDone}>Lihat rapor</Btn>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- report
const CAL = { calibrated: ["ok", "happy"], overconfident: ["bad", "embarrassed"], underconfident: ["accent", "love"] };
function Report({ id, data }) {
  const r = useLoad(() => api.report(id), [id]);
  const projectId = data.project_id;
  const proj = useLoad(() => (projectId ? api.project(projectId) : Promise.resolve(null)), [projectId]);
  const [again, setAgain] = useState(false);
  const [bars, setBars] = useState(false);
  useEffect(() => { if (r.data) requestAnimationFrame(() => setBars(true)); }, [r.data]);

  if (!r.data) return r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Spinner label="Menyusun rapor…" />;
  const rep = r.data;
  const [tone, mood] = CAL[rep.calibration.code] || ["idle", "neutral"];
  const mastered = rep.score_pct >= 80 && rep.transfer.correct;
  const conceptPts = Math.round(rep.score_pct - (rep.transfer.correct ? 30 : 0));
  const chapters = proj.data?.chapters || [];
  const idx = chapters.findIndex((c) => c.id === rep.chapter_id);
  const nextCh = idx >= 0 ? chapters.slice(idx + 1).find((c) => c.learning.status !== "mastered") : null;
  const chapterTitle = data.topic.title;

  return (
    <div className="report">
      <Win title={`rapor · ${chapterTitle}`} className="rep-hero">
        <div className="rh-body">
          <div className="rh-stage" aria-hidden="true">
            <Bobo mood={mastered ? "excited" : mood} notes={rep.concepts.filter((c) => c.status === "understood").map((c) => c.label)} fill={0.82} turn={-0.2} />
            <div className="podium" />
          </div>
          <div className="rh-text">
            <span className="label">rapor sesi</span>
            <div className="score">
              <b>{rep.score_pct}</b><span>/100</span>
              {mastered ? <Chip tone="ok">bab dikuasai</Chip> : <Chip tone="warn">belum dikuasai</Chip>}
            </div>
            <h2 className={`cal-title t-${tone}`}>{rep.calibration.title}</h2>
            <p className="muted">{rep.calibration.detail}</p>
            <div className="cal">
              <div className="cal-row"><span>Keyakinanmu</span><div className="barr"><i className="conf" style={{ width: bars ? `${rep.confidence_pct}%` : 0 }} /></div><b className="mono">{rep.confidence_pct}</b></div>
              <div className="cal-row"><span>Hasil terukur</span><div className="barr"><i style={{ width: bars ? `${rep.score_pct}%` : 0 }} /></div><b className="mono">{rep.score_pct}</b></div>
            </div>
            <p className="formula small mono">skor = {conceptPts}/70 dari konsep + {rep.transfer.correct ? 30 : 0}/30 dari uji mandiri</p>
          </div>
        </div>
      </Win>

      <div className="rep-grid">
        <Win title="per konsep" className="rep-concepts">
          <ol>
            {rep.concepts.map((c) => {
              const [t, w] = STATUS[c.status] || STATUS.unknown;
              return (
                <li key={c.id} className={`rc t-${t}`}>
                  <div className="rc-head"><b>{c.label}</b><span className={`chip t-${t}`}>{w}</span></div>
                  {c.misconception_note && <p className="rc-mis"><Icon name="target" size={14} /> {c.misconception_note}</p>}
                  {c.evidence && <p className="rc-ev">Kamu bilang: “{c.evidence}”</p>}
                  {c.pages?.length > 0 && c.status !== "understood" && <p className="muted small mono">baca materi hal. {c.pages.join(", ")}</p>}
                </li>
              );
            })}
          </ol>
        </Win>

        <div className="rep-side">
          <Win title="uji mandiri" className="rep-transfer">
            <div className="pad">
              <Chip tone={rep.transfer.correct ? "ok" : "bad"}>{!rep.transfer.answered ? "belum dikerjakan" : rep.transfer.correct ? "benar" : "belum tepat"}</Chip>
              <p className="small">{rep.transfer.correct ? "Kamu bisa menerapkannya tanpa bantuan AI." : "Penjelasanmu ke Bobo belum cukup untuk menerapkannya sendiri."}</p>
              {rep.transfer.explanation && <p className="muted small">{rep.transfer.explanation}</p>}
            </div>
          </Win>
          {rep.reread.length > 0 && (
            <div className="sticky reread">
              <span className="sticky-label">baca ulang dulu</span>
              <ul>{rep.reread.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          <div className="rep-next">
            {rep.chapter_id ? (
              <>
                {mastered && nextCh && <Btn kind="aqua" iconRight="right" onClick={() => go(paths.chapter(nextCh.id))}>Bab berikutnya: {nextCh.title}</Btn>}
                <Btn kind={mastered ? "silver" : "aqua"} icon="refresh" onClick={() => setAgain(true)}>Ulangi bab ini</Btn>
                <Btn kind="ghost" icon="left" onClick={() => go(paths.chapter(rep.chapter_id, "riwayat"))}>Kembali ke bab</Btn>
              </>
            ) : (
              <>
                <Btn kind="aqua" icon="plus" onClick={() => go(paths.shelf())}>Buat proyek dengan materimu</Btn>
                <Btn kind="silver" icon="refresh" onClick={() => setAgain(true)}>Coba demo lagi</Btn>
              </>
            )}
          </div>
        </div>
      </div>
      {again && <StartSession open onClose={() => setAgain(false)} chapter={rep.chapter_id ? { id: rep.chapter_id, title: chapterTitle } : null} topic={rep.chapter_id ? null : { id: data.state.topic_id, title: chapterTitle }} />}
    </div>
  );
}

