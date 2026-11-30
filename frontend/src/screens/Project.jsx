import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, Empty, ErrorBox, Icon, Modal, Segments, Spinner, StatusChip, useConfirm, useToast } from "../components/ui.jsx";
import { COLOR_NAME, COLORS, MASTERED, ago, daysUntil, examDate, examIn, go, inDays, paths, setExamDate, startReview, todayYmd, useLoad } from "../lib.js";

const ACTION = {
  empty: ["Unggah materi", "upload", "materi"],
  mapping: ["Lihat proses", "clock", "materi"],
  draft: ["Cek peta", "map", "peta"],
  failed: ["Unggah ulang", "upload", "materi"],
  ready: ["Ajari Bobo", "play", null],
  practice: ["Ajari ulang", "refresh", null],
  mastered: ["Lihat riwayat", "history", "riwayat"],
  remembered: ["Lihat riwayat", "history", "riwayat"],
  review_due: ["Ingatkan Bobo", "refresh", "review"],
};
const FILTERS = [
  ["all", "Semua", () => true],
  ["todo", "Perlu tindakan", (c) => ["empty", "draft", "failed", "practice", "review_due"].includes(c.learning.status)],
  ["ready", "Siap diajarkan", (c) => c.learning.status === "ready"],
  ["done", "Dikuasai", (c) => MASTERED.includes(c.learning.status)],
];
const REASON = {
  empty: "Tambahkan catatan atau PDF agar Bobo bisa berlatih dengan materi kuliahmu.",
  mapping: "Materi sedang dibaca. Kamu bisa melihat perkembangannya di halaman bab.",
  draft: "Periksa konsep dan kutipan sumber sebelum mulai mengajar.",
  failed: "Coba lagi dengan PDF berteks atau tempel catatan untuk bab ini.",
  ready: "Peta sudah siap. Coba jelaskan konsepnya dengan kata-katamu sendiri.",
  practice: "Di sesi terakhir, bab ini masih perlu latihan. Lihat konsep yang perlu diulang.",
  review_due: "Sudah waktunya mengingat kembali konsep bab ini tanpa membuka catatan.",
};

export default function ProjectPage({ id }) {
  const view = useLoad(() => api.project(id), [id], { poll: 2500, when: (d) => d.chapters.some((c) => c.status === "mapping") });
  const [filter, setFilter] = useState("all");
  const [starting, setStarting] = useState(null);
  const [editing, setEditing] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();

  const d = view.data;
  const chapters = d?.chapters || [];
  const shown = useMemo(() => chapters.filter(FILTERS.find((f) => f[0] === filter)[2]), [chapters, filter]);

  if (!d) {
    return (
      <main className="page" id="main" tabIndex={-1}>
        {view.error ? <ErrorBox error={view.error} onRetry={view.reload} /> : <Spinner label="Membuka proyek…" />}
        {view.error?.status === 404 && <p><a href="#/">Kembali ke rak proyek</a></p>}
      </main>
    );
  }
  const { project: p, stats: s, next } = d;

  async function act(c) {
    if (c.learning.resume) {
      go(paths.session(c.learning.resume.session_id));
      return;
    }
    const [, , tab] = ACTION[c.learning.status];
    if (tab === "review") {
      try { await startReview(api, c.id); } catch (e) { toast(e.message, "bad"); }
    } else if (tab) go(paths.chapter(c.id, tab));
    else setStarting(c);
  }

  async function addChapter(e) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title || adding) return;
    setAdding(true);
    try {
      await api.addChapter(p.id, title);
      setNewTitle("");
      await view.reload();
    } catch (ex) {
      toast(ex.message, "bad");
    } finally {
      setAdding(false);
    }
  }

  async function move(i, dir) {
    const ids = chapters.map((c) => c.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    const reordered = ids.map((cid) => chapters.find((c) => c.id === cid));
    view.set({ ...d, chapters: reordered });
    try {
      view.set(await api.reorder(p.id, ids));
    } catch (ex) {
      toast(ex.message, "bad");
      view.reload();
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Hapus proyek ${p.title}?`, danger: true, ok: "Hapus proyek",
      body: `Semua ${s.chapters} bab, peta materi, dan riwayat sesinya ikut terhapus. Ini tidak bisa dibatalkan.`,
    });
    if (!ok) return;
    try {
      await api.deleteProject(p.id);
      toast("Proyek dihapus");
      go(paths.shelf());
    } catch (ex) {
      toast(ex.message, "bad");
    }
  }

  const pct = s.chapters ? Math.round((s.mastered / s.chapters) * 100) : 0;
  const exam = examDate(p.id);
  return (
    <main className={`page project c-${p.color}`} id="main" tabIndex={-1}>
      <nav className="crumbs" aria-label="Lokasi">
        <a href="#/">Rak proyek</a><Icon name="chev" size={14} /><span aria-current="page">{p.title}</span>
      </nav>

      <header className="phead">
        <span className="cover" aria-hidden="true"><b>{p.title.slice(0, 1).toUpperCase()}</b></span>
        <div className="phead-text">
          <h1>{p.title}</h1>
          <p className="muted">{p.course && `${p.course} · `}Diperbarui {ago(p.updated_at)}</p>
          {exam && daysUntil(exam) >= 0 && <Chip tone="accent" className="exam-chip"><Icon name="flag" size={14} />Ujian {examIn(exam)}</Chip>}
        </div>
        <div className="phead-act">
          <Btn kind="ghost" size="sm" icon="edit" onClick={() => setEditing(true)}>Ubah</Btn>
          <Btn kind="ghost" size="sm" icon="trash" onClick={remove} aria-label="Hapus proyek" />
        </div>
      </header>

      {chapters.length > 0 && <section className="overview" aria-label="Rencana belajar">
        <div className="ov-card win">
          <div className="ov-progress">
            <div className="ring" style={{ "--p": pct }} role="img" aria-label={`${pct}% bab dikuasai`}>
              <span><b>{s.mastered}</b>/{s.chapters}</span>
            </div>
            <div>
              <h2 className="ov-title">Kesiapan per bab</h2>
              <p className="muted small">{s.mastered} dari {s.chapters} bab mencapai skor latihan 80 atau lebih dan uji mandirinya benar.</p>
            </div>
          </div>
          <Segments chapters={chapters} className="big" />
          <Readiness chapters={chapters} />
        </div>
        <div className="sticky nextnote">
          <span className="sticky-label">{next?.session_id ? "Sesi yang belum selesai" : "Langkah berikutnya"}</span>
          {next ? (
            <>
              <h2>{next.title}</h2>
              <p className="next-reason">{next.session_id ? "Kamu bisa melanjutkan dari langkah terakhir." : REASON[next.status]}</p>
              <Btn kind="ink" size="sm" iconRight="right" onClick={() => {
                if (!next.session_id && next.status === "practice") go(paths.chapter(next.chapter_id));
                else act(chapters.find((c) => c.id === next.chapter_id));
              }}>{!next.session_id && next.status === "practice" ? "Lihat konsep yang perlu diulang" : next.action}</Btn>
            </>
          ) : chapters.length ? (
            <p>Semua bab dikuasai. <b>Mantap!</b> Ulangi bab lama sesekali biar tidak lupa.</p>
          ) : (
            <p>Tambah bab pertama di bawah, lalu unggah materinya.</p>
          )}
        </div>
      </section>}

      <section className="syllabus" aria-labelledby="syl-h">
        <div className="sec-row">
          <h2 id="syl-h">Daftar bab</h2>
          {chapters.length > 0 && <div className="filters" role="group" aria-label="Saring bab">
            {FILTERS.map(([key, label, fn]) => {
              const n = chapters.filter(fn).length;
              return (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label} <span className="n">{n}</span>
                </button>
              );
            })}
          </div>}
        </div>

        {chapters.length === 0 ? (
          <Empty title="Belum ada bab">Tulis judul bab pertama di bawah. Satu bab sebaiknya satu pertemuan kuliah atau satu sub-bab buku.</Empty>
        ) : shown.length === 0 ? (
          <p className="muted pad">Tidak ada bab di saringan ini.</p>
        ) : (
          <ol className="chapters">
            {shown.map((c) => {
              const i = chapters.indexOf(c);
              const isNext = next?.chapter_id === c.id;
              const [label, icon] = ACTION[c.learning.status];
              const L = c.learning;
              return (
                <li key={c.id} className={`crow s-${L.status} ${isNext ? "is-next" : ""}`}>
                  <span className="cnum" aria-hidden="true">{MASTERED.includes(L.status) && L.status !== "review_due" ? <Icon name="check" size={16} /> : L.status === "review_due" ? "?" : i + 1}</span>
                  <a className="cmain" href={`#${paths.chapter(c.id)}`}>
                    <b>{c.title}</b>
                    <span className="cmeta">
                      {c.material ? <span><Icon name={c.material.kind === "pdf" ? "file" : "text"} size={13} /> {c.material.name}{c.material.pages ? ` · ${c.material.pages} hal.` : ""}</span> : <span>Belum ada materi</span>}
                      {c.map_version > 0 && <span><Icon name="map" size={13} /> peta v{c.map_version} · {c.concepts} konsep</span>}
                      {L.sessions_done > 0 && <span><Icon name="history" size={13} /> {L.sessions_done} sesi · skor terakhir {L.last_score}</span>}
                      {L.review && <span className={L.review.due ? "lupa" : ""}><Icon name="clock" size={13} /> {L.review.due ? "Bobo lupa, ingatkan sekarang" : `${L.review.last_ok === false ? "Pengingat berikutnya" : "Bobo lupa"} ${inDays(L.review.due_at)}`}{L.review.stage > 0 ? ` · diingat ${L.review.stage}×` : ""}</span>}
                    </span>
                  </a>
                  <StatusChip learning={L} />
                  <Btn kind="silver" size="sm" icon={L.resume ? "play" : icon} className="cact" onClick={() => act(c)}>{L.resume?.action || label}</Btn>
                  <div className="reorder">
                    <button type="button" aria-label={`Naikkan ${c.title}`} disabled={i === 0 || filter !== "all"} onClick={() => move(i, -1)}><Icon name="up" size={15} /></button>
                    <button type="button" aria-label={`Turunkan ${c.title}`} disabled={i === chapters.length - 1 || filter !== "all"} onClick={() => move(i, 1)}><Icon name="down" size={15} /></button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <form className="addrow" onSubmit={addChapter}>
          <Icon name="plus" />
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={120} placeholder={`Judul bab ${chapters.length + 1}, misalnya "Aturan rantai"`} aria-label="Judul bab baru" />
          <Btn kind="silver" size="sm" busy={adding} disabled={!newTitle.trim()} onClick={addChapter}>Tambah bab</Btn>
        </form>
      </section>

      <EditProject open={editing} onClose={() => setEditing(false)} project={p} onSaved={view.set} />
      {starting && <StartSession open onClose={() => setStarting(null)} chapter={starting} />}
      {confirmDialog}
    </main>
  );
}

// What needs doing per chapter, counted from each chapter's learning status (same rules as the backend).
// Chapters mastered are shown by the ring above (stats.mastered, which also counts review_due).
const READY_ROWS = [
  ["Sudah dikuasai", ["mastered"], "ok"],
  ["Diingat", ["remembered"], "gold"],
  ["Pengingat jatuh tempo", ["review_due"], "violet"],
  ["Perlu diulang", ["practice"], "warn"],
  ["Belum dilatih", ["ready"], "accent"],
  ["Materi belum siap", ["empty", "mapping", "draft", "failed"], "idle"],
];
function Readiness({ chapters }) {
  const count = (sts) => chapters.filter((c) => sts.includes(c.learning.status)).length;
  const soonest = chapters.filter((c) => c.learning.review?.due_at)
    .sort((a, b) => new Date(a.learning.review.due_at) - new Date(b.learning.review.due_at))[0];
  return (
    <div className="ov-ready">
      <ul>
        {READY_ROWS.map(([label, sts, tone]) => {
          const n = count(sts);
          if (!n) return null;
          return <li key={label} className={`t-${tone}`}><i aria-hidden="true" /><b>{n}</b><span>{label}</span></li>;
        })}
      </ul>
      {soonest && (
        <p className="small muted"><Icon name="clock" size={14} /> Pengingat terdekat: <b>{soonest.title}</b>, {soonest.learning.review.due ? "sudah waktunya" : inDays(soonest.learning.review.due_at)}</p>
      )}
    </div>
  );
}

function EditProject({ open, onClose, project, onSaved }) {
  const [title, setTitle] = useState(project.title);
  const [course, setCourse] = useState(project.course);
  const [color, setColor] = useState(project.color);
  const [exam, setExam] = useState(() => examDate(project.id));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTitle(project.title);
    setCourse(project.course);
    setColor(project.color);
    setExam(examDate(project.id));
  }, [open, project.id, project.title, project.course, project.color]);
  const toast = useToast();

  async function save(e) {
    e?.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const view = await api.patchProject(project.id, { title: title.trim(), course: course.trim(), color });
      setExamDate(project.id, exam);
      onSaved(view);
      onClose();
    } catch (ex) {
      toast(ex.message, "bad");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} label="ubah proyek" title="Ubah proyek"
      footer={<><Btn kind="ghost" onClick={onClose}>Batal</Btn><Btn kind="aqua" icon="check" busy={busy} onClick={save}>Simpan</Btn></>}>
      <form className="form" onSubmit={save}>
        <label className="field"><span>Nama proyek</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} /></label>
        <label className="field"><span>Keterangan</span><input value={course} onChange={(e) => setCourse(e.target.value)} maxLength={120} /></label>
        <label className="field exam-field">
          <span>Tanggal ujian <em>(opsional, tersimpan di browser ini)</em></span>
          <input type="date" value={exam} min={exam && exam < todayYmd() ? exam : todayYmd()} onChange={(e) => setExam(e.target.value)} />
        </label>
        <fieldset className="field">
          <legend>Warna sampul</legend>
          <div className="swatches">
            {COLORS.map((c) => <button key={c} type="button" className={`sw c-${c}`} aria-pressed={color === c} aria-label={COLOR_NAME[c]} onClick={() => setColor(c)} />)}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

