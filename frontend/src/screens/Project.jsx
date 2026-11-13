import { useMemo, useState } from "react";
import { api } from "../api.js";
import StartSession from "../components/StartSession.jsx";
import { Btn, Empty, ErrorBox, Icon, Modal, Segments, Spinner, StatusChip, useConfirm, useToast } from "../components/ui.jsx";
import { COLOR_NAME, COLORS, MASTERED, ago, go, inDays, paths, startReview, useLoad } from "../lib.js";

const ACTION = {
  empty: ["Unggah materi", "upload", "materi"],
  mapping: ["Lihat proses", "clock", "materi"],
  draft: ["Cek peta", "map", "peta"],
  failed: ["Unggah ulang", "upload", "materi"],
  ready: ["Ajari Bobo", "play", null],
  practice: ["Ulangi sesi", "refresh", null],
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
    const [, , tab] = ACTION[c.learning.status];
    if (tab === "review") {
      try { await startReview(api, c.id); } catch (e) { toast(e.message, "bad"); }
    } else if (tab) go(paths.chapter(c.id, tab));
    else setStarting(c);
  }

  async function addChapter(e) {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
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
  return (
    <main className={`page project c-${p.color}`} id="main" tabIndex={-1}>
      <nav className="crumbs" aria-label="Lokasi">
        <a href="#/">Rak proyek</a><Icon name="chev" size={14} /><span aria-current="page">{p.title}</span>
      </nav>

      <header className="phead">
        <span className="cover" aria-hidden="true"><b>{p.title.slice(0, 1).toUpperCase()}</b></span>
        <div className="phead-text">
          <h1>{p.title}</h1>
          <p className="muted">{p.course || "Tanpa keterangan"} · diperbarui {ago(p.updated_at)}</p>
        </div>
        <div className="phead-act">
          <Btn kind="ghost" size="sm" icon="edit" onClick={() => setEditing(true)}>Ubah</Btn>
          <Btn kind="ghost" size="sm" icon="trash" onClick={remove} aria-label="Hapus proyek" />
        </div>
      </header>

      <section className="overview">
        <div className="ov-card win">
          <div className="ov-progress">
            <div className="ring" style={{ "--p": pct }} role="img" aria-label={`${pct}% bab dikuasai`}>
              <span><b>{s.mastered}</b>/{s.chapters}</span>
            </div>
            <div>
              <b className="ov-title">bab dikuasai</b>
              <p className="muted small">Dikuasai artinya sesi terakhir bab itu skornya ≥ 80 dan uji mandirinya benar. Sesudahnya Bobo pelan-pelan lupa; ingatkan dia supaya babnya jadi <b className="gold">diingat</b>.</p>
            </div>
          </div>
          <Segments chapters={chapters} className="big" />
          <dl className="ov-stats">
            <div><dt>Peta disetujui</dt><dd>{s.mapped}</dd></div>
            <div><dt>Sudah dilatih</dt><dd>{s.practiced}</dd></div>
            <div><dt>Perlu dicek</dt><dd className={s.needs_check ? "warn" : ""}>{s.needs_check}</dd></div>
            <div><dt>Diingat <span className="goldstar" aria-hidden="true">★</span></dt><dd className={s.remembered ? "gold" : ""}>{s.remembered}</dd></div>
          </dl>
        </div>
        <div className="sticky nextnote">
          <span className="sticky-label">langkah berikutnya</span>
          {next ? (
            <>
              <p>{next.action}:<br /><b>{next.title}</b></p>
              <Btn kind="ink" size="sm" iconRight="right" onClick={() => act(chapters.find((c) => c.id === next.chapter_id))}>{next.action}</Btn>
            </>
          ) : chapters.length ? (
            <p>Semua bab dikuasai. <b>Mantap!</b> Ulangi bab lama sesekali biar tidak lupa.</p>
          ) : (
            <p>Tambah bab pertama di bawah, lalu unggah materinya.</p>
          )}
        </div>
      </section>

      <section className="syllabus" aria-labelledby="syl-h">
        <div className="sec-row">
          <h2 id="syl-h">Daftar bab</h2>
          <div className="filters" role="tablist" aria-label="Saring bab">
            {FILTERS.map(([key, label, fn]) => {
              const n = chapters.filter(fn).length;
              return (
                <button key={key} type="button" role="tab" aria-selected={filter === key} onClick={() => setFilter(key)}>
                  {label} <span className="n">{n}</span>
                </button>
              );
            })}
          </div>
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
                      {L.review && <span className={L.review.due ? "lupa" : ""}><Icon name="clock" size={13} /> {L.review.due ? "Bobo lupa, ingatkan sekarang" : `Bobo lupa ${inDays(L.review.due_at)}`}{L.review.stage > 0 ? ` · diingat ${L.review.stage}×` : ""}</span>}
                    </span>
                  </a>
                  <StatusChip learning={L} />
                  <Btn kind={isNext ? "aqua" : "silver"} size="sm" icon={icon} className="cact" onClick={() => act(c)}>{label}</Btn>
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

function EditProject({ open, onClose, project, onSaved }) {
  const [title, setTitle] = useState(project.title);
  const [course, setCourse] = useState(project.course);
  const [color, setColor] = useState(project.color);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function save(e) {
    e?.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      onSaved(await api.patchProject(project.id, { title: title.trim(), course: course.trim(), color }));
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

