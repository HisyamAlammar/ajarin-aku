import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import BoboStage from "./components/BoboStage.jsx";

const STEPS = ["Topik", "Keyakinan", "Ajari Bobo", "Uji mandiri", "Rapor"];
const COMING_SOON = ["BFS & DFS", "Sorting", "Algoritma Dijkstra"];
const STATUS_LABEL = { unknown: "Belum dijelaskan", partial: "Paham sebagian", understood: "Dijelaskan dengan benar", misconception: "Masih keliru" };
const VERDICT_CHIP = { correct: ["ok", "✓"], partial: ["partial", "◐"], incorrect: ["bad", "✗"] };

// Example explanations to try the flow quickly (one is deliberately wrong).
const SAMPLES = {
  "binary-search": [
    "Kita mulai dari elemen di tengah array, lalu bandingkan dengan angka yang dicari.",
    "Kalau target lebih kecil dari elemen tengah, buang separuh kanan. Kalau lebih besar, buang separuh kiri.",
    "Nggak harus urut kok, bisa dipakai di array apa aja.",
    "Binary search hanya bisa dipakai kalau array sudah terurut, kalau acak hasilnya bisa salah.",
    "Kita berhenti kalau low > high, artinya target tidak ditemukan.",
    "Karena tiap langkah membuang separuh data, kompleksitasnya O(log n).",
  ],
};

export default function App() {
  const [health, setHealth] = useState(null);
  const [topics, setTopics] = useState([]);
  const [topicId, setTopicId] = useState("binary-search");
  const [step, setStep] = useState(0);
  const [confidence, setConfidence] = useState(0);
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [statuses, setStatuses] = useState({});
  const [mood, setMood] = useState("idle");
  const [turns, setTurns] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showEval, setShowEval] = useState(true);
  const [input, setInput] = useState("");
  const [usedSamples, setUsedSamples] = useState([]);

  const topic = useMemo(() => topics.find((t) => t.id === topicId), [topics, topicId]);
  const concepts = topic?.concepts || [];

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ ok: false }));
    api.topics()
      .then((list) => {
        setTopics(list);
        if (list[0]) setTopicId(list[0].id);
      })
      .catch((e) => setError(`Tidak bisa terhubung ke server: ${e.message}`));
  }, []);

  useEffect(() => {
    if (step === 0) setMood("idle");
    if (step === 1) setMood("curious");
    if (step === 3) setMood("sleep");
  }, [step]);

  async function startTeaching() {
    setBusy(true);
    setError("");
    try {
      const res = await api.startSession(topicId, confidence);
      setSessionId(res.state.id);
      setStatuses(res.state.status);
      setTurns(0);
      setMessages([{ role: "bobo", text: res.opening }]);
      setHealth((h) => ({ ...(h || {}), offline: res.offline }));
      setStep(2);
      setMood("curious");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function send(e) {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setBusy(true);
    setError("");
    setMood("thinking");
    setMessages((m) => [...m, { role: "student", text }]);
    try {
      const out = await api.sendTurn(sessionId, text);
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { ...copy[copy.length - 1], verdicts: out.verdicts };
        return [...copy, { role: "bobo", text: out.bobo }];
      });
      setStatuses(out.state.status);
      setTurns(out.state.turns);
      setMood(out.mood);
    } catch (err) {
      setError(err.message);
      setMood("confused");
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setStep(0);
    setConfidence(0);
    setSessionId(null);
    setMessages([]);
    setStatuses({});
    setTurns(0);
    setUsedSamples([]);
    setError("");
  }

  const understood = concepts.filter((c) => statuses[c.id] === "understood").length;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <h1>
            Ajarin <span>Aku</span>
          </h1>
          <p>Teach an AI peer, verify your understanding</p>
        </div>
        <ConnectionBadge health={health} />
      </header>

      <div className="work">
        <BoboStage concepts={concepts} statuses={statuses} mood={mood} turns={step === 2 ? turns : null} />

        <section className="panel" aria-label="Sesi belajar">
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s} className={i === step ? "on" : i < step ? "done" : ""}>
                <span className="n">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>

          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}

          {step === 0 && (
            <div className="view">
              <span className="eyebrow">Langkah 1 · Pilih topik</span>
              <h2>Topik apa yang mau kamu ajarkan ke Bobo?</h2>
              <p className="lead">
                Bobo itu teman sekelas yang ketinggalan kuliah. Ia hanya paham dari penjelasanmu, dan ia membawa satu pemahaman keliru yang perlu kamu temukan.
              </p>
              <div className="topics">
                {topics.map((t) => (
                  <button key={t.id} type="button" className={`topic ${t.id === topicId ? "sel" : ""}`} aria-pressed={t.id === topicId} onClick={() => setTopicId(t.id)}>
                    <strong>{t.title}</strong>
                    <small>
                      {t.course} · {t.concepts.length} konsep · ±{t.estimated_minutes} menit
                    </small>
                    <ul className="concept-preview">
                      {t.concepts.map((c) => (
                        <li key={c.id}>{c.short}</li>
                      ))}
                    </ul>
                  </button>
                ))}
                {COMING_SOON.map((name) => (
                  <button key={name} type="button" className="topic" disabled>
                    <strong>{name}</strong>
                    <small>Segera hadir</small>
                  </button>
                ))}
              </div>
              <div className="callout">
                <strong>Misi:</strong> Bobo menyimpan satu miskonsepsi. Luruskan dengan penjelasan yang tepat. Bilang "kamu salah" saja tidak cukup.
              </div>
              <div className="row">
                <button className="btn" type="button" disabled={!topic} onClick={() => setStep(1)}>
                  Lanjut
                </button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="view">
              <span className="eyebrow">Langkah 2 · Sebelum mengajar</span>
              <h2>Seberapa yakin kamu paham {topic?.title.toLowerCase()}?</h2>
              <p className="lead">Jawab jujur. Di akhir sesi, keyakinan ini dibandingkan dengan hasil yang terukur.</p>
              <div className="scale" role="group" aria-label="Skala keyakinan 1 sampai 7">
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <button key={n} type="button" aria-pressed={confidence === n} onClick={() => setConfidence(n)}>
                    {n}
                  </button>
                ))}
              </div>
              <div className="scale-labels">
                <span>1 · Belum paham</span>
                <span>7 · Sangat paham</span>
              </div>
              <div className="row">
                <button className="btn ghost" type="button" onClick={() => setStep(0)}>
                  Kembali
                </button>
                <button className="btn" type="button" disabled={!confidence || busy} onClick={startTeaching}>
                  {busy ? "Menyiapkan Bobo…" : "Mulai mengajar"}
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <TeachView
              concepts={concepts}
              statuses={statuses}
              messages={messages}
              busy={busy}
              input={input}
              setInput={(v) => {
                setInput(v);
                if (!busy) setMood("listening");
              }}
              onSend={send}
              showEval={showEval}
              setShowEval={setShowEval}
              samples={SAMPLES[topicId] || []}
              usedSamples={usedSamples}
              useSample={(i, s) => {
                setInput(s);
                setUsedSamples((u) => [...new Set([...u, i])]);
              }}
              understood={understood}
              turns={turns}
              onFinish={() => setStep(3)}
            />
          )}

          {step === 3 && <TransferView sessionId={sessionId} setMood={setMood} setError={setError} onDone={() => setStep(4)} />}

          {step === 4 && <ReportView sessionId={sessionId} setMood={setMood} setError={setError} onRestart={restart} />}
        </section>
      </div>
    </div>
  );
}

function ConnectionBadge({ health }) {
  if (!health) return <div className="badge">Menghubungkan…</div>;
  if (!health.ok) return <div className="badge bad">Server tidak terjangkau</div>;
  const evaluator = health.agents?.evaluator?.provider;
  const bobo = health.agents?.bobo;
  return health.offline ? (
    <div className="badge warn" title="Belum ada API key: Bobo dan penilaian memakai aturan sederhana">
      <i />
      Mode offline · respons disimulasikan
    </div>
  ) : (
    <div
      className="badge ok"
      title={bobo ? `Bobo: ${bobo.provider}${bobo.fallback ? ` (cadangan ${bobo.fallback})` : ""}` : undefined}
    >
      <i />
      Terhubung ke {evaluator ? evaluator.split(":")[0] : "AI"}
    </div>
  );
}

function TeachView(p) {
  const chatRef = useRef(null);
  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [p.messages, p.busy]);

  return (
    <div className="view teach">
      <div className="row between">
        <span className="eyebrow">Langkah 3 · Ajari Bobo</span>
        <label className="toggle">
          <input type="checkbox" checked={p.showEval} onChange={(e) => p.setShowEval(e.target.checked)} /> Tampilkan catatan evaluator
        </label>
      </div>
      <div className="tracker" aria-label="Status konsep">
        {p.concepts.map((c) => (
          <span key={c.id} className={`tag ${p.statuses[c.id] || "unknown"}`} title={`${c.label}: ${STATUS_LABEL[p.statuses[c.id] || "unknown"]}`}>
            {c.short}
          </span>
        ))}
      </div>
      <div className="chat" ref={chatRef} aria-live="polite">
        {p.messages.map((m, i) => (
          <div key={i} className="msg-wrap">
            <div className={`msg ${m.role === "bobo" ? "bobo" : "me"}`}>{m.text}</div>
            {p.showEval && m.verdicts && (
              <div className="evalnote">
                {m.verdicts.length === 0 && <span>Evaluator: belum ada konsep yang terdeteksi</span>}
                {m.verdicts.map((v) => {
                  const [cls, mark] = VERDICT_CHIP[v.verdict] || ["", "•"];
                  const name = p.concepts.find((c) => c.id === v.concept_id)?.short || v.concept_id;
                  return (
                    <span key={v.concept_id} className={cls} title={v.note}>
                      {mark} {name}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        {p.busy && <div className="typing">Bobo sedang mencerna…</div>}
      </div>
      {p.samples.length > 0 && (
        <div>
          <p className="fine">Contoh penjelasan untuk mencoba (ada yang sengaja salah):</p>
          <div className="chips">
            {p.samples.map((s, i) => (
              <button key={i} type="button" className={`chip ${p.usedSamples.includes(i) ? "used" : ""}`} title={s} onClick={() => p.useSample(i, s)}>
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      <form className="composer" onSubmit={p.onSend}>
        <textarea
          id="explain"
          rows={2}
          value={p.input}
          placeholder="Jelaskan dengan kata-katamu sendiri…"
          aria-label="Penjelasanmu untuk Bobo"
          maxLength={2000}
          onChange={(e) => p.setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              p.onSend();
            }
          }}
        />
        <button className="btn" type="submit" disabled={p.busy || !p.input.trim()}>
          Kirim
        </button>
      </form>
      <div className="row between">
        <span className="fine">
          {p.understood === p.concepts.length ? "Semua konsep sudah dipahami Bobo. Lanjut ke uji mandiri." : `${p.understood} dari ${p.concepts.length} konsep sudah dipahami Bobo.`}
        </span>
        <button className="btn ghost" type="button" disabled={p.turns < 1 || p.busy} onClick={p.onFinish}>
          Selesai mengajar
        </button>
      </div>
    </div>
  );
}

function TransferView({ sessionId, setMood, setError, onDone }) {
  const [q, setQ] = useState(null);
  const [result, setResult] = useState(null);
  const [picked, setPicked] = useState(null);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    api.transferQuestion(sessionId).then(setQ).catch((e) => setError(e.message));
  }, [sessionId, setError]);

  useEffect(() => {
    if (!result || shown >= result.trace.length) return;
    const id = setTimeout(() => setShown((s) => s + 1), 700);
    return () => clearTimeout(id);
  }, [result, shown]);

  async function answer(n) {
    if (result) return;
    setPicked(n);
    try {
      const r = await api.answerTransfer(sessionId, n);
      setResult(r);
      setMood(r.correct ? "happy" : "confused");
    } catch (e) {
      setError(e.message);
    }
  }

  const cur = result && shown > 0 ? result.trace[shown - 1] : null;
  const last = result && shown === result.trace.length;

  return (
    <div className="view">
      <span className="eyebrow">Langkah 4 · Uji mandiri</span>
      <span className="noai">Bobo dan AI dimatikan</span>
      <h2>Coba kerjakan sendiri</h2>
      {!q ? (
        <p className="fine">Memuat soal…</p>
      ) : (
        <>
          <p className="lead">{q.question}</p>
          <div className="array-wrap">
            <div className="array">
              {q.array.map((v, i) => {
                const out = cur && (i < cur.low || i > cur.high);
                const mid = cur && i === cur.mid && !last;
                const hit = cur && i === cur.mid && last && result.correct !== undefined && q.array[i] === q.target;
                return (
                  <div key={i} className={`cell ${out ? "out" : ""} ${mid ? "mid" : ""} ${hit ? "hit" : ""}`}>
                    <b>{v}</b>
                    <small>[{i}]</small>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="options">
            {q.options.map((n) => (
              <button
                key={n}
                type="button"
                disabled={!!result}
                className={result ? (n === result.answer ? "right" : n === picked ? "wrong" : "") : ""}
                onClick={() => answer(n)}
              >
                {n}
              </button>
            ))}
          </div>
          {result && (
            <div className="trace">
              <b className={result.correct ? "good" : "badtext"}>
                {result.correct ? `Benar, ${result.answer} perbandingan.` : `Belum tepat. Jawabannya ${result.answer} perbandingan.`}
              </b>
              {result.trace.slice(0, shown).map((s, i) => (
                <div key={i}>
                  <code>
                    low={s.low} high={s.high} mid={s.mid}
                  </code>{" "}
                  · {s.note}
                </div>
              ))}
            </div>
          )}
          {last && (
            <div className="row">
              <button className="btn" type="button" onClick={onDone}>
                Lihat rapor
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ReportView({ sessionId, setMood, setError, onRestart }) {
  const [r, setR] = useState(null);
  const [bars, setBars] = useState(false);
  useEffect(() => {
    api.report(sessionId)
      .then((rep) => {
        setR(rep);
        setMood(rep.score_pct >= 70 ? "happy" : "neutral");
        requestAnimationFrame(() => setBars(true));
      })
      .catch((e) => setError(e.message));
  }, [sessionId, setMood, setError]);

  if (!r) return <div className="view"><p className="fine">Menyusun rapor…</p></div>;
  return (
    <div className="view">
      <span className="eyebrow">Langkah 5 · Rapor sesi</span>
      <h2>Rapor: {r.topic.toLowerCase()}</h2>
      <div className="cal">
        <div className="cal-row">
          <span>Keyakinan awal</span>
          <div className="bar"><i style={{ width: bars ? `${r.confidence_pct}%` : 0, background: "var(--muted)" }} /></div>
          <span className="v">{r.confidence_pct}%</span>
        </div>
        <div className="cal-row">
          <span>Hasil terukur</span>
          <div className="bar"><i style={{ width: bars ? `${r.score_pct}%` : 0, background: "var(--accent)" }} /></div>
          <span className="v">{r.score_pct}%</span>
        </div>
        <div className="verdict">{r.calibration.title}</div>
        <p className="fine">{r.calibration.detail}</p>
      </div>
      <h3>Penilaian per konsep</h3>
      <ul className="concepts">
        {r.concepts.map((c) => (
          <li key={c.id}>
            <div className="head">
              <strong>{c.label}</strong>
              <span className={`status ${c.status}`}>
                {c.status_label}
                {c.misconception_note ? ` · ${c.misconception_note.charAt(0).toLowerCase()}${c.misconception_note.slice(1)}` : ""}
              </span>
            </div>
            {c.evidence && <q>{c.evidence}</q>}
          </li>
        ))}
      </ul>
      <h3>Uji mandiri</h3>
      <p>
        {!r.transfer.answered ? "Belum dikerjakan." : r.transfer.correct ? "Benar. Kamu bisa menerapkannya tanpa bantuan AI." : "Belum tepat. Penjelasanmu ke Bobo belum cukup untuk menerapkannya sendiri."}
      </p>
      <h3>Baca ulang</h3>
      <ol className="reread">
        {r.reread.length === 0 ? <li>Tidak ada. Semua konsep dijelaskan dengan benar.</li> : r.reread.map((x) => <li key={x}>{x}</li>)}
      </ol>
      <div className="row">
        <button className="btn" type="button" onClick={onRestart}>
          Ulangi sesi
        </button>
      </div>
    </div>
  );
}
