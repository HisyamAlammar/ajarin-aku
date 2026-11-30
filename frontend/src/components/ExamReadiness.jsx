// "Kesiapan ujian bab ini": what the last finished teaching session of this chapter says about each concept,
// the solo question, the student's confidence and the reminder schedule. Only data the app really has; no
// prediction of an exam grade.
import { api } from "../api.js";
import { CALIBRATION, REVIEW_CONCEPTS, REVIEW_TURNS, dateLong, gradingNote, groupConcepts, practiceTargets } from "../readiness.js";
import { dateTime, daysUntil, examDate, inDays, useLoad } from "../lib.js";
import { Btn, Icon } from "./ui.jsx";

const GEM = { understood: "g-full", partial: "g-half", misconception: "g-wrong", unknown: "" };
const LEARNED = ["practice", "mastered", "review_due", "remembered"];

const Gem = ({ status }) => <span className={`gem ${GEM[status] || ""}`} aria-hidden="true"><i /></span>;

// Used after teaching or reviewing. Each suggestion stays with the concept and source that produced it.
export function PracticeTarget({ target, onOpenPage }) {
  const { label, reason, prompt, hint, source } = target;
  return (
    <div className="practice-target">
      <strong>{label}</strong>
      <p>{reason} {prompt}</p>
      {hint && <details><summary>Petunjuk latihan</summary><p>{hint}</p></details>}
      {source && <button type="button" className="practice-source"
        aria-label={source.page ? `Buka materi halaman ${source.page} untuk ${label}` : `Buka teks materi untuk ${label}`}
        onClick={() => onOpenPage(source.page)}>
        <Icon name="book" size={15} />{source.page ? `Buka hal. ${source.page}` : "Buka teks materi"}
      </button>}
    </div>
  );
}

export default function ExamReadiness({ v, last, onStart, onRemind, reminding, onOpenPage }) {
  const rep = useLoad(() => api.report(last.id), [last.id]);
  const r = rep.data;

  if (!r) {
    return (
      <section className="ready is-wait" aria-labelledby="ready-h" aria-busy={rep.loading}>
        <h2 id="ready-h">Kesiapan ujian bab ini</h2>
        {rep.error ? (
          <div className="ready-err" role="alert">
            <p className="muted">Ringkasan sesi terakhir belum bisa dimuat.</p>
            <Btn kind="silver" size="sm" icon="refresh" onClick={rep.reload}>Coba lagi</Btn>
          </div>
        ) : <div className="ready-skel skel" aria-label="Memuat ringkasan" />}
      </section>
    );
  }

  const L = v.learning;
  const g = groupConcepts(r.concepts);
  const weak = practiceTargets(r, v);
  const canTeach = v.chapter.status === "ready";
  const review = L.review;
  const after = (s) => new Date(s.created_at) > new Date(last.created_at);
  const lastReview = v.sessions.find((s) => s.kind === "review" && s.done && after(s));
  const note = gradingNote({ offlineTurns: r.offline_turns, turns: r.turns });
  const pct = (n) => `${g.total ? (n / g.total) * 100 : 0}%`;

  // optional exam date (UX-12): only says how the existing schedule falls; the schedule itself is not changed
  const exam = examDate(v.project.id);
  let examNote = null;
  if (exam && daysUntil(exam) >= 0 && review?.due_at && !review.due) {
    const n = daysUntil(exam, review.due_at);
    examNote = n > 0 ? `${n} hari sebelum ujian`
      : n === 0 ? "Jadwal pengingat jatuh di hari ujian. Kamu bisa ingatkan Bobo lebih awal lewat “Ingatkan sekarang”."
      : "Jadwal pengingat jatuh setelah ujian. Kamu bisa ingatkan Bobo lebih awal lewat “Ingatkan sekarang”.";
  }
  let reminder = null;
  if (LEARNED.includes(L.status)) {
    reminder = !review ? "mulai setelah bab dikuasai (skor ≥ 80 dan uji mandiri benar)"
      : review.due ? `Sudah waktunya. ${Math.min(REVIEW_CONCEPTS, g.total)} konsep, maks ${REVIEW_TURNS} giliran.`
      : `Pengingat berikutnya ${inDays(review.due_at)} (${dateLong(review.due_at)})`;
  }

  let actions = null;
  if (L.status === "review_due") {
    actions = <Btn kind="aqua" icon="refresh" busy={reminding} onClick={onRemind}>Ingatkan Bobo</Btn>;
  } else if (L.status === "practice" || weak.length) {
    actions = <Btn kind="aqua" icon="play" disabled={!canTeach} title={canTeach ? "" : "Setujui peta materi dulu"} onClick={onStart}>Ajari ulang bab ini</Btn>;
  } else if (L.status === "mastered" || L.status === "remembered") {
    actions = <Btn kind="silver" icon="refresh" busy={reminding} onClick={onRemind}>Ingatkan sekarang</Btn>;
  }

  return (
    <section className="ready" aria-labelledby="ready-h">
      <div className="ready-main">
        <header>
          <h2 id="ready-h">Kesiapan ujian bab ini</h2>
          <p className="small muted">Dari sesi {dateTime(last.created_at)} · skor {r.score_pct}/100</p>
        </header>

        <div className="ready-bar" role="img" aria-label={`${g.paham.length} paham, ${g.sebagian.length} sebagian, ${g.belum.length} belum, dari ${g.total} konsep`}>
          <span>
            <i className="ok" style={{ width: pct(g.paham.length) }} />
            <i className="warn" style={{ width: pct(g.sebagian.length) }} />
          </span>
        </div>
        <p className="ready-legend" aria-hidden="true">
          <span><Gem status="understood" />{g.paham.length} paham</span>
          <span><Gem status="partial" />{g.sebagian.length} sebagian</span>
          <span><Gem status="unknown" />{g.belum.length} belum</span>
        </p>

        <div className="ready-list">
          <h3>Konsep yang perlu dilatih</h3>
          {weak.length ? (
            <ul>
              {weak.map((c) => (
                <li key={c.id || c.label}>
                  <Gem status={c.status} />
                  <PracticeTarget target={c} onOpenPage={onOpenPage} />
                </li>
              ))}
            </ul>
          ) : <p className="muted">Semua konsep dinilai paham di sesi terakhir.</p>}
        </div>
      </div>

      <div className="ready-side">
        <dl className="ready-facts">
          <div>
            <dt>Uji mandiri</dt>
            <dd className={r.transfer?.correct ? "t-ok" : "t-bad"}>
              <Icon name={r.transfer?.correct ? "check" : "info"} size={15} />{!r.transfer?.answered ? "belum dikerjakan" : r.transfer.correct ? "benar" : "belum tepat"}
              {r.transfer?.answered && !r.transfer.correct && <small>Coba lagi tanpa catatan dan jelaskan alasan pilihanmu.</small>}
            </dd>
          </div>
          <div>
            <dt>Rasa yakin</dt>
            <dd>tebak {r.confidence_pct} · skor {r.score_pct}<small>{CALIBRATION[r.calibration?.code]?.label}</small></dd>
          </div>
          {reminder && <div><dt>Pengingat</dt><dd>{reminder}{examNote && <small>{examNote}</small>}</dd></div>}
        </dl>
        {lastReview && (
          <p className="small">
            Pengingat terakhir {dateTime(lastReview.created_at)}:{" "}
            {lastReview.review_ok ? `Bobo ingat lagi ${lastReview.understood}/${lastReview.concepts} konsep` : `Bobo masih lupa ${lastReview.concepts - lastReview.understood} konsep`}
          </p>
        )}

        {weak.length > 0 && L.status !== "review_due" && (
          <p className="small muted">Saat mengajari ulang, semua konsep bab ini ikut dilatih.</p>
        )}
        {actions && <div className="ready-act">{actions}</div>}

        <footer>
          {note && <p className="small ready-note"><Icon name="info" size={15} />{note}</p>}
          <p className="small muted">Ringkasan latihanmu di sini, bukan prediksi nilai ujian.</p>
        </footer>
      </div>
    </section>
  );
}
