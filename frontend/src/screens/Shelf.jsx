import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import Bobo from "../components/Bobo.jsx";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, Empty, ErrorBox, Icon, Modal, Segments, Spinner, useToast } from "../components/ui.jsx";
import { COLOR_NAME, COLORS, ago, go, paths, useLoad } from "../lib.js";

export default function Shelf() {
  const list = useLoad(() => api.projects(), []);
  const [creating, setCreating] = useState(false);
  const [demo, setDemo] = useState(false);
  const bobo = useRef(null);
  const projects = list.data || [];

  useEffect(() => {
    const id = setTimeout(() => bobo.current?.flash("excited", 2.6), 500);
    return () => clearTimeout(id);
  }, []);

  return (
    <main className="page shelf" id="main" tabIndex={-1}>
      <header className="hello">
        <div className="hello-text">
          <span className="label">Rak proyek</span>
          <h1>Mau ngajarin Bobo <span>apa</span> hari ini?</h1>
          <p className="lead">
            Satu proyek untuk satu mata kuliah. Pecah jadi bab, unggah materi tiap bab, cek peta materinya, lalu ajari Bobo
            <b> satu bab demi satu bab</b>. Progresmu tercatat per bab.
          </p>
          <div className="btns">
            <Btn kind="aqua" size="lg" icon="plus" onClick={() => setCreating(true)}>Buat proyek</Btn>
            <Btn kind="silver" size="lg" icon="play" onClick={() => setDemo(true)}>Coba demo 5 menit</Btn>
          </div>
        </div>
        <div className="hello-stage" aria-hidden="true">
          <Bobo ref={bobo} mood="neutral" notes={["ajarin aku!"]} fill={0.86} turn={-0.3} />
          <div className="podium" />
        </div>
      </header>

      <Flow />

      <section className="projects" aria-labelledby="proj-h">
        <div className="sec-row">
          <h2 id="proj-h">Proyekmu</h2>
          {projects.length > 0 && <span className="muted mono">{projects.length} proyek</span>}
        </div>
        <ErrorBox error={list.error} onRetry={list.reload} />
        {list.loading && !list.data ? (
          <div className="pgrid">{[0, 1].map((i) => <div key={i} className="pcard skel" />)}</div>
        ) : projects.length === 0 && !list.error ? (
          <Empty
            title="Belum ada proyek"
            art={<div className="sticky tilt">contoh: Kalkulus I, 10 bab</div>}
            action={<Btn kind="aqua" icon="plus" onClick={() => setCreating(true)}>Buat proyek pertamamu</Btn>}>
            Buat proyek untuk satu mata kuliah, lalu isi daftar babnya. Kamu bisa langsung menulis semua bab sekaligus.
          </Empty>
        ) : (
          <div className="pgrid">
            {projects.map((p) => <ProjectCard key={p.project.id} item={p} />)}
            <button type="button" className="pcard add" onClick={() => setCreating(true)}>
              <Icon name="plus" size={26} />
              <b>Proyek baru</b>
              <small>Satu mata kuliah, banyak bab</small>
            </button>
          </div>
        )}
      </section>

      <p className="device-note"><Icon name="lock" size={15} /> Proyekmu tersimpan untuk browser ini. Login dengan Google atau email menyusul, supaya bisa dibuka dari perangkat lain.</p>

      <NewProject open={creating} onClose={() => setCreating(false)} />
      <DemoPicker open={demo} onClose={() => setDemo(false)} />
    </main>
  );
}

function Flow() {
  const steps = [
    ["upload", "Unggah materi", "PDF atau teks dari dosenmu, per bab."],
    ["map", "Cek peta materi", "Lihat konsep, kutipan, dan miskonsepsi yang disusun AI. Ubah kalau perlu."],
    ["chat", "Ajari Bobo", "Jelaskan dengan kata-katamu. Luruskan keyakinannya yang keliru."],
    ["target", "Uji & rapor", "Satu soal tanpa AI, lalu rapor: seberapa tepat rasa pahammu."],
  ];
  return (
    <ol className="flow" aria-label="Alur belajar per bab">
      {steps.map(([icon, t, d], i) => (
        <li key={t}>
          <span className="flow-n">{i + 1}</span>
          <Icon name={icon} />
          <b>{t}</b>
          <small>{d}</small>
        </li>
      ))}
    </ol>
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
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toast = useToast();

  const chapters = useMemo(() => lines.split("\n").map((l) => l.trim()).filter(Boolean), [lines]);

  useEffect(() => {
    if (open) { setTitle(""); setCourse(""); setColor("teal"); setLines(""); setErr(""); setBusy(false); }
  }, [open]);

  function numbered() {
    const n = Math.max(1, Math.min(40, Number(count) || 1));
    setLines(Array.from({ length: n }, (_, i) => `Bab ${i + 1}`).join("\n"));
  }

  async function submit(e) {
    e?.preventDefault();
    if (!title.trim()) { setErr("Beri nama proyeknya dulu, misalnya Kalkulus I."); return; }
    if (chapters.length > 40) { setErr("Satu proyek maksimal 40 bab."); return; }
    setBusy(true);
    try {
      const view = await api.createProject({ title: title.trim(), course: course.trim(), color, chapters });
      toast(`Proyek ${view.project.title} dibuat`);
      onClose();
      go(paths.project(view.project.id));
    } catch (ex) {
      setErr(ex.message);
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} label="proyek baru" title="Buat proyek" wide
      footer={<>
        <Btn kind="ghost" onClick={onClose}>Batal</Btn>
        <Btn kind="aqua" icon="check" busy={busy} onClick={submit}>Buat proyek{chapters.length ? ` dengan ${chapters.length} bab` : ""}</Btn>
      </>}>
      <form className="form" onSubmit={submit}>
        <div className="form-2">
          <label className="field">
            <span>Nama proyek</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Kalkulus I" autoComplete="off" />
          </label>
          <label className="field">
            <span>Keterangan <em>opsional</em></span>
            <input value={course} onChange={(e) => setCourse(e.target.value)} maxLength={120} placeholder="MA1101 · Semester 1" autoComplete="off" />
          </label>
        </div>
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

function DemoPicker({ open, onClose }) {
  const topics = useLoad(() => (open ? api.topics() : Promise.resolve(null)), [open]);
  const [pick, setPick] = useState(null);
  const list = topics.data || [];
  useEffect(() => { if (open) setPick(null); }, [open]);

  if (pick) return <StartSession open={open} onClose={onClose} topic={pick} />;
  return (
    <Modal open={open} onClose={onClose} label="demo" title="Coba tanpa unggah materi">
      <p className="muted">Topik contoh yang sudah disiapkan. Cocok untuk merasakan alurnya dalam 5 menit.</p>
      {topics.loading && <Spinner />}
      <ErrorBox error={topics.error} onRetry={topics.reload} />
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
