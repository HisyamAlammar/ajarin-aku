import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import Bobo from "../components/Bobo.jsx";
import Onboarding, { markOnboarded, shouldOnboard } from "../components/Onboarding.jsx";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, ErrorBox, Icon, Logo, Modal, Segments, Spinner, useToast } from "../components/ui.jsx";
import { COLOR_NAME, COLORS, ago, go, paths, setExamDate, todayYmd, useLoad } from "../lib.js";
import "../shelf.css";

export default function Shelf() {
  const list = useLoad(() => api.projects(), []);
  const [dialog, setDialog] = useState(null);
  const opener = useRef(null);
  const main = useRef(null);
  const checkedWelcome = useRef(false);
  const projects = list.data || [];
  const returning = projects.length > 0;

  useEffect(() => {
    if (checkedWelcome.current || !list.data) return;
    checkedWelcome.current = true;
    if (!list.data.length && shouldOnboard()) {
      opener.current = main.current?.querySelector("[data-shelf-start]");
      setDialog("welcome");
    }
  }, [list.data]);

  useEffect(() => {
    if (!dialog && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [dialog]);

  function openDialog(event, name) {
    checkedWelcome.current = true;
    opener.current = event.currentTarget;
    setDialog(name);
  }

  function leaveWelcome(next = null) {
    markOnboarded();
    setDialog(next);
  }

  function keepTitleFocusInDialog(event) {
    if (dialog && event.key === "Tab" && event.shiftKey && event.target.matches("h2[tabindex='-1']")) {
      const controls = event.target.closest("[role=dialog]").querySelectorAll("button:not(:disabled)");
      event.preventDefault();
      controls[controls.length - 1]?.focus();
    }
  }

  return (
    <main className="page shelf" id="main" tabIndex={-1} ref={main} onKeyDownCapture={keepTitleFocusInDialog}>
      <div className="shelf-content" inert={dialog ? true : undefined}>
        <header className={`shelf-hero ${returning ? "returning" : ""}`}>
          <div className="shelf-heading">
            <h1>{returning ? "Rak belajarmu" : <>Hari ini, kamu yang <em>ngajar.</em></>}</h1>
          </div>
          <div className="shelf-stage" aria-hidden="true">
            <div className="shelf-orbit" />
            <ShelfBobo />
          </div>
          {!returning && <p className="shelf-intro">Jelaskan satu bab ke Bobo, teman belajar AI-mu. Dari pertanyaannya, temukan bagian yang masih perlu kamu pelajari sebelum ujian.</p>}
          <div className="shelf-actions">
            {!returning && <Btn kind="aqua" icon="play" data-shelf-start onClick={(e) => openDialog(e, "demo")}>Coba demo</Btn>}
            <Btn kind="silver" icon="plus" onClick={(e) => openDialog(e, "create")}>{returning ? "Buat proyek" : "Materi sendiri"}</Btn>
            {returning && <Btn kind="ghost" icon="play" onClick={(e) => openDialog(e, "demo")}>Coba demo</Btn>}
            <button type="button" className="shelf-guide" onClick={(e) => openDialog(e, "welcome")}>Cara belajar</button>
          </div>
        </header>

        {returning && <Resume projects={projects} />}
        {list.loading && !list.data && <Spinner label="Membuka rak proyek…" />}
        <ErrorBox error={list.error} onRetry={list.reload} />
        {returning ? (
          <section className="projects" aria-labelledby="proj-h">
            <div className="sec-row"><h2 id="proj-h">Proyek mata kuliah</h2><span className="muted">{projects.length} proyek</span></div>
            <div className="pgrid">{projects.map((p) => <ProjectCard key={p.project.id} item={p} />)}</div>
          </section>
        ) : list.data && <Flow />}

        <p className="device-note"><Icon name="lock" size={15} />Buka lagi lewat browser ini untuk melanjutkan proyekmu.</p>
      </div>

      {dialog === "create" && <NewProject open onClose={() => setDialog(null)} />}
      {dialog === "demo" && <DemoPicker onClose={() => setDialog(null)} />}
      {dialog === "welcome" && <Onboarding open onClose={() => leaveWelcome()} onCreate={() => leaveWelcome("create")} onDemo={() => leaveWelcome("demo")} />}
    </main>
  );
}

function ShelfBobo() {
  const [reduceMotion, setReduceMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  return reduceMotion
    ? <div className="shelf-still"><Logo big /></div>
    : <Bobo mood="curious" fill={0.86} turn={-0.25} />;
}

function Resume({ projects }) {
  const rows = projects.filter((p) => p.next).sort((a, b) =>
    Number(!!b.next.session_id) - Number(!!a.next.session_id) ||
    Number(b.next.status === "review_due") - Number(a.next.status === "review_due") ||
    String(b.last_session_at || b.project.updated_at).localeCompare(String(a.last_session_at || a.project.updated_at))
  ).slice(0, 3);
  const empty = projects.find((p) => !p.stats.chapters);

  return (
    <section className="resume shelf-resume" aria-labelledby="resume-h">
      <h2 id="resume-h">Lanjutkan belajar</h2>
      {rows.length > 0 ? (
        <ul>
          {rows.map(({ project, next }, index) => (
            <li key={project.id} className={`resume-row c-${project.color}`}>
              <div className="resume-text">
                <span className="shelf-course">{project.title}</span>
                <span className="resume-title"><b>{next.title}</b>{next.status === "review_due" && <Chip tone="violet">Waktunya mengingat</Chip>}</span>
              </div>
              <a className={`btn ${index === 0 ? "aqua" : "silver"}`} aria-label={`${next.action || "Buka bab"} — ${next.title}`}
                href={`#${next.session_id ? paths.session(next.session_id) : paths.chapter(next.chapter_id)}`}>
                <span>{next.action || "Buka bab"}</span><Icon name="right" size={16} />
              </a>
            </li>
          ))}
        </ul>
      ) : empty ? (
        <a className="shelf-empty-next" href={`#${paths.project(empty.project.id)}`}><Icon name="book" /><span>Tambah bab pertama di <b>{empty.project.title}</b></span><Icon name="right" /></a>
      ) : (
        <p className="resume-done"><Icon name="check" size={16} />Semua bab dikuasai. Pengingat berikutnya muncul di sini.</p>
      )}
    </section>
  );
}

function Flow() {
  return (
    <section className="shelf-flow" aria-labelledby="flow-h">
      <h2 id="flow-h">Dari materi ke rapor</h2>
      <ol>
        <li><Icon name="map" /><div><h3>Siapkan satu bab</h3><p>Unggah PDF atau tempel catatan kuliah. Periksa konsep yang akan dipelajari Bobo.</p></div></li>
        <li><Icon name="chat" /><div><h3>Luruskan Bobo</h3><p>Jelaskan dengan kata-katamu sendiri. Kalau Bobo salah paham, beri alasan dan contoh.</p></div></li>
        <li><Icon name="target" /><div><h3>Uji pemahamanmu</h3><p>Jawab satu soal sendiri. Buka rapor untuk melihat konsep mana yang perlu diulang.</p></div></li>
      </ol>
    </section>
  );
}

function ProjectCard({ item }) {
  const { project: p, stats: s, next, last_session_at: last, chapters } = item;
  return (
    <a className={`pcard c-${p.color}`} href={`#${paths.project(p.id)}`}>
      <span className="spine" aria-hidden="true" />
      <div className="pc-top">
        <span className="mono muted">{p.course || "Mata kuliah"}</span>
        <span className="mono muted">{ago(last || p.updated_at)}</span>
      </div>
      <h3>{p.title}</h3>
      <Segments chapters={chapters} />
      <div className="pc-stats">
        <span><b>{s.mastered}</b>/{s.chapters} bab dikuasai</span>
        {s.review_due > 0 && <Chip tone="violet">{s.review_due} bab: Bobo lupa!</Chip>}
        {s.needs_check > 0 && <Chip tone="warn">{s.needs_check} perlu dicek</Chip>}
      </div>
      {next ? (
        <div className="pc-next"><Icon name="right" size={16} /><span>{next.label}</span></div>
      ) : s.chapters > 0 ? (
        <div className="pc-next done"><Icon name="check" size={16} /><span>Semua bab dikuasai</span></div>
      ) : (
        <div className="pc-next"><Icon name="plus" size={16} /><span>Tambah bab pertama</span></div>
      )}
    </a>
  );
}

function NewProject({ open, onClose }) {
  const [title, setTitle] = useState("");
  const [course, setCourse] = useState("");
  const [color, setColor] = useState("teal");
  const [lines, setLines] = useState("");
  const [exam, setExam] = useState("");
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submitting = useRef(false);
  const toast = useToast();

  const chapters = useMemo(() => lines.split("\n").map((l) => l.trim()).filter(Boolean), [lines]);

  useEffect(() => {
    if (open) { setTitle(""); setCourse(""); setColor("teal"); setLines(""); setExam(""); setErr(""); setBusy(false); }
  }, [open]);

  function numbered() {
    const n = Math.max(1, Math.min(40, Number(count) || 1));
    setLines(Array.from({ length: n }, (_, i) => `Bab ${i + 1}`).join("\n"));
  }

  async function submit(e) {
    e.preventDefault();
    if (submitting.current) return;
    if (!title.trim()) { setErr("Beri nama proyeknya dulu, misalnya Kalkulus I."); return; }
    if (chapters.length > 40) { setErr("Satu proyek maksimal 40 bab."); return; }
    setErr("");
    submitting.current = true;
    setBusy(true);
    try {
      const view = await api.createProject({ title: title.trim(), course: course.trim(), color, chapters });
      setExamDate(view.project.id, exam);
      toast(`Proyek ${view.project.title} dibuat`);
      onClose();
      go(paths.project(view.project.id));
    } catch (ex) {
      setErr(ex.message);
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => { if (!submitting.current) onClose(); }} label="materi sendiri" title="Buat proyek mata kuliah" wide
      footer={<>
        <Btn kind="ghost" onClick={onClose} disabled={busy}>Batal</Btn>
        <Btn kind="aqua" icon="check" type="submit" form="shelf-project-form" busy={busy}>Buat proyek{chapters.length ? ` dengan ${chapters.length} bab` : ""}</Btn>
      </>}>
      <form id="shelf-project-form" className="form" onSubmit={submit} aria-busy={busy}>
        <div className="form-2">
          <label className="field">
            <span>Nama mata kuliah atau proyek</span>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Kalkulus I" autoComplete="off" />
          </label>
          <label className="field">
            <span>Keterangan <em>opsional</em></span>
            <input value={course} onChange={(e) => setCourse(e.target.value)} maxLength={120} placeholder="MA1101 · Semester 1" autoComplete="off" />
          </label>
        </div>
        <label className="field exam-field">
          <span>Tanggal ujian <em>(opsional, tersimpan di browser ini)</em></span>
          <input type="date" value={exam} min={todayYmd()} onChange={(e) => setExam(e.target.value)} />
        </label>
        <fieldset className="field">
          <legend>Warna sampul</legend>
          <div className="swatches">
            {COLORS.map((c) => (
              <button key={c} type="button" className={`sw c-${c}`} aria-pressed={color === c} aria-label={COLOR_NAME[c]} title={COLOR_NAME[c]} onClick={() => setColor(c)} />
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor="np-ch"><span>Daftar bab <em>satu per baris, bisa diisi nanti</em></span></label>
          <div className="chapters-input">
            <textarea id="np-ch" rows={8} value={lines} onChange={(e) => setLines(e.target.value)}
              placeholder={"Limit dan kekontinuan\nTurunan\nAturan rantai\nIntegral tak tentu\n…"} />
            <div className="ch-preview" aria-live="polite">
              <div className="quickfill">
                <span>Isi cepat</span>
                <input type="number" min={1} max={40} value={count} onChange={(e) => setCount(e.target.value)} aria-label="Jumlah bab" />
                <Btn kind="ghost" size="sm" onClick={numbered}>bab bernomor</Btn>
              </div>
              {chapters.length ? (
                <ol>{chapters.slice(0, 40).map((c, i) => <li key={i}><span>{i + 1}</span>{c}</li>)}</ol>
              ) : (
                <p className="muted small">Bab yang kamu tulis muncul di sini. Tiap bab nanti punya materi, peta, dan sesinya sendiri.</p>
              )}
            </div>
          </div>
        </div>
        {err && <p className="form-err" role="alert">{err}</p>}
      </form>
    </Modal>
  );
}

function DemoPicker({ onClose }) {
  const topics = useLoad(() => api.topics(), []);
  const [pick, setPick] = useState(null);
  const titleRef = useRef(null);
  const list = topics.data || [];

  if (pick) return <StartSession open onClose={onClose} topic={pick} />;
  return (
    <Modal open onClose={onClose} label="demo" title="Pilih topik untuk diajarkan" titleRef={titleRef}>
      <p className="muted">Materinya sudah siap. Pilih topik untuk mulai mengajar Bobo.</p>
      {topics.loading && <Spinner />}
      <ErrorBox error={topics.error} onRetry={topics.reload} />
      {!topics.loading && !topics.error && !list.length && <p role="status">Topik demo belum tersedia. Kamu bisa mulai dari materi kuliahmu sendiri di rak.</p>}
      <div className="demo-list">
        {list.map((t) => (
          <button key={t.id} type="button" className="demo-item" onClick={() => setPick(t)}>
            <div>
              <b>{t.title}</b>
              <small>{t.course} · {t.concepts.length} konsep · ±{t.estimated_minutes} menit</small>
              <div className="chips">{t.concepts.map((c) => <Chip key={c.id} dot={false}>{c.short}</Chip>)}</div>
            </div>
            <Icon name="chev" />
          </button>
        ))}
      </div>
    </Modal>
  );
}
