import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import Bobo from "../components/Bobo.jsx";
import ExamReadiness from "../components/ExamReadiness.jsx";
import StartSession from "../components/StartSession.jsx";
import { Btn, Chip, Empty, ErrorBox, Icon, Modal, Spinner, StatusChip, Win, useConfirm, useToast } from "../components/ui.jsx";
import { MASTERED, ago, dateTime, go, inDays, paths, startReview, useLoad } from "../lib.js";
import MapTab from "./MapTab.jsx";

const TABS = [
  ["materi", "Materi", "upload"],
  ["peta", "Peta materi", "map"],
  ["riwayat", "Riwayat", "history"],
];

function defaultTab(v) {
  const st = v.chapter.status;
  if (st === "empty" || st === "mapping" || st === "failed") return "materi";
  if (st === "draft") return "peta";
  return v.learning.sessions ? "riwayat" : "peta";
}

export default function ChapterPage({ id, tab }) {
  const view = useLoad(() => api.chapter(id), [id], { poll: 1200, when: (d) => d.chapter.status === "mapping" });
  const [starting, setStarting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [readPage, setReadPage] = useState(null);
  const [confirm, confirmDialog] = useConfirm();
  const toast = useToast();
  const prevStatus = useRef(null);

  const v = view.data;
  // when mapping finishes, move the student to the map so they can check it
  useEffect(() => {
    const st = v?.chapter.status;
    if (prevStatus.current === "mapping" && st === "draft") {
      toast("Peta materi selesai disusun. Cek dulu sebelum disetujui.");
      go(paths.chapter(id, "peta"), { replace: true });
    }
    if (prevStatus.current === "mapping" && st === "failed") toast("Pemetaan gagal. Lihat keterangannya di tab Materi.", "bad");
    prevStatus.current = st;
  }, [v?.chapter.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!v) {
    return (
      <main className="page" id="main" tabIndex={-1}>
        {view.error ? <ErrorBox error={view.error} onRetry={view.reload} /> : <Spinner label="Membuka bab…" />}
        {view.error?.status === 404 && <p><a href="#/">Kembali ke rak proyek</a></p>}
      </main>
    );
  }

  const ch = v.chapter;
  const L = v.learning;
  const active = TABS.some((t) => t[0] === tab) ? tab : defaultTab(v);
  const ready = ch.status === "ready";
  // sessions come newest first: the last finished teaching session feeds the readiness panel
  const lastTeach = v.sessions.find((s) => s.kind === "teach" && s.done);
  const hasPanel = L.sessions_done > 0 && !!lastTeach; // the panel then holds the one primary (aqua) button

  async function remind() {
    setReminding(true);
    try { await startReview(api, ch.id); } catch (e) { toast(e.message, "bad"); setReminding(false); }
  }

  async function remove() {
    const ok = await confirm({ title: `Hapus bab ${ch.title}?`, danger: true, ok: "Hapus bab", body: "Materi, semua versi peta, dan riwayat sesi bab ini ikut terhapus." });
    if (!ok) return;
    try {
      await api.deleteChapter(ch.id);
      toast("Bab dihapus");
      go(paths.project(v.project.id));
    } catch (e) {
      toast(e.message, "bad");
    }
  }

  return (
    <main className={`page chapter c-${v.project.color}`} id="main" tabIndex={-1}>
      <nav className="crumbs" aria-label="Lokasi">
        <a href="#/">Rak proyek</a><Icon name="chev" size={14} />
        <a href={`#${paths.project(v.project.id)}`}>{v.project.title}</a><Icon name="chev" size={14} />
        <span aria-current="page">{ch.title}</span>
      </nav>

      <header className="chead">
        <div className="chead-text">
          <div className="chead-title">
            <h1>{ch.title}</h1>
            <button type="button" className="iconbtn" aria-label="Ubah judul bab" onClick={() => setRenaming(true)}><Icon name="edit" size={16} /></button>
          </div>
          <div className="chead-meta"><StatusChip learning={L} />{L.best_score != null && <span className="muted mono">skor terbaik {L.best_score}</span>}</div>
        </div>
        <div className={`chead-act ${L.status === "review_due" ? "is-due" : ""}`}>
          <Btn kind="ghost" size="sm" icon="trash" aria-label="Hapus bab" onClick={remove} />
          {L.resume ? (
            <Btn kind="aqua" size="lg" icon="play" onClick={() => go(paths.session(L.resume.session_id))}>{L.resume.action}</Btn>
          ) : ready && !hasPanel && active !== "peta" && (
            <Btn kind="aqua" size="lg" icon="play" onClick={() => setStarting(true)}>Ajari Bobo</Btn>
          )}
        </div>
      </header>

      {hasPanel ? (
        <ExamReadiness v={v} last={lastTeach} onStart={() => setStarting(true)} onRemind={remind} reminding={reminding} onOpenPage={setReadPage} />
      ) : (
        <Journey v={v} onTab={(t) => go(paths.chapter(ch.id, t), { replace: true })} onStart={() => setStarting(true)} />
      )}

      <div className="tabs" role="tablist" aria-label="Bagian bab">
        {TABS.map(([key, label, icon]) => (
          <button key={key} type="button" role="tab" aria-selected={active === key} onClick={() => go(paths.chapter(ch.id, key), { replace: true })}>
            <Icon name={icon} size={16} />{label}
            {key === "peta" && ch.map_version > 0 && <span className="n">v{ch.map_version}</span>}
            {key === "peta" && ch.status === "draft" && <span className="dot warn" aria-label="perlu dicek" />}
            {key === "riwayat" && L.sessions > 0 && <span className="n">{L.sessions}</span>}
            {key === "materi" && ch.status === "mapping" && <span className="spin sm" aria-label="sedang dipetakan" />}
          </button>
        ))}
      </div>

      <div className="tabpanel" role="tabpanel">
        {active === "materi" && <MaterialTab v={v} reload={view.reload} set={view.set} confirm={confirm} />}
        {active === "peta" && <MapTab v={v} set={view.set} reload={view.reload} confirm={confirm} onStart={() => setStarting(true)} />}
        {active === "riwayat" && <HistoryTab v={v} onStart={() => setStarting(true)} onRemind={remind} reminding={reminding} />}
      </div>

      {starting && <StartSession open onClose={() => setStarting(false)} chapter={ch} />}
      {readPage !== null && <MaterialText chapterId={ch.id} page={readPage} onClose={() => setReadPage(null)} />}
      <Rename open={renaming} onClose={() => setRenaming(false)} chapter={ch} onSaved={view.set} />
      {confirmDialog}
    </main>
  );
}

// ---------------------------------------------------------------- journey: where this chapter is in the 4 steps
function Journey({ v, onTab, onStart }) {
  const ch = v.chapter, L = v.learning, st = ch.status;
  const hasMaterial = !!ch.material && st !== "failed";
  const steps = [
    { key: "materi", label: "Materi", sub: ch.material ? (st === "mapping" ? "sedang dipetakan" : `${ch.material.pages || 1} hal.`) : "belum ada", done: hasMaterial && st !== "mapping", now: !hasMaterial || st === "mapping" },
    { key: "peta", label: "Peta materi", sub: st === "draft" ? "perlu dicek" : ch.map_version ? `v${ch.map_version} disetujui` : "belum ada", done: st === "ready", now: st === "draft" },
    { key: "ajar", label: "Ajari Bobo", sub: L.sessions_done ? `${L.sessions_done} sesi` : "belum", done: L.sessions_done > 0, now: st === "ready" && !L.sessions_done },
    { key: "riwayat", label: "Kuasai", sub: L.status === "review_due" ? "Bobo lupa!" : L.status === "remembered" ? `diingat ${L.review.stage}×` : L.status === "mastered" ? "dikuasai" : L.status === "practice" ? `terakhir ${L.last_score}` : "skor ≥ 80",
      done: MASTERED.includes(L.status) && L.status !== "review_due", now: L.status === "practice" || L.status === "review_due" },
  ];
  return (
    <ol className="journey" aria-label="Tahap bab ini">
      {steps.map((s, i) => (
        <li key={s.key} className={`${s.done ? "done" : ""} ${s.now ? "now" : ""}`}>
          <button type="button" onClick={() => (s.key === "ajar" ? (st === "ready" ? onStart() : onTab("peta")) : onTab(s.key))}>
            <span className="j-n">{s.done ? <Icon name="check" size={14} /> : i + 1}</span>
            <span className="j-t"><b>{s.label}</b><small>{s.sub}</small></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- materi
function MaterialTab({ v, reload, set, confirm }) {
  const ch = v.chapter;
  const [replace, setReplace] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function remap() {
    const ok = await confirm({ title: "Petakan ulang materi ini?", ok: "Petakan ulang", body: "Draf peta yang sekarang diganti hasil baru. Versi peta yang sudah disetujui tetap tersimpan di riwayat versi." });
    if (!ok) return;
    setBusy(true);
    try { set(await api.remap(ch.id)); } catch (e) { toast(e.message, "bad"); } finally { setBusy(false); }
  }

  async function openOriginal() {
    // Open the tab during the click (popup blockers allow that), then point it at the short-lived link.
    const tab = window.open("", "_blank");
    try {
      const { url } = await api.materialFile(ch.id);
      if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url;
    } catch (e) {
      tab?.close();
      toast(e.message, "bad");
    }
  }

  if (ch.status === "mapping") return <MappingLive v={v} />;

  const showUpload = !ch.material || ch.status === "failed" || replace;
  return (
    <div className="mat">
      {ch.status === "failed" && (
        <div className="errbox" role="alert"><Icon name="alert" /><span><b>Pemetaan gagal.</b> {ch.error || "Coba unggah ulang materinya."}</span></div>
      )}
      {ch.material && !replace && (
        <Win title="materi bab ini" className="mat-info">
          <div className="mi-body">
            <span className={`fileic ${ch.material.kind}`}>{ch.material.kind === "pdf" ? "PDF" : "TXT"}</span>
            <div className="mi-text">
              <b>{ch.material.name}</b>
              <span className="muted small">
                {ch.material.kind === "pdf" ? `${ch.material.pages} halaman · ` : ""}{ch.material.chars.toLocaleString("id")} karakter terbaca · diunggah {ago(ch.material.uploaded_at)}
              </span>
              {ch.material.scanned && <Chip tone="warn">PDF hasil scan: dipetakan dari gambar halaman, teksnya tidak tersimpan</Chip>}
            </div>
          </div>
          <div className="mi-act">
            {ch.material.file && <Btn kind="silver" size="sm" icon="file" onClick={openOriginal}>Buka PDF asli</Btn>}
            {v.has_text && <Btn kind="silver" size="sm" icon="eye" onClick={() => setViewing(true)}>Lihat teks yang terbaca</Btn>}
            {v.has_text && <Btn kind="silver" size="sm" icon="refresh" busy={busy} onClick={remap}>Petakan ulang</Btn>}
            {ch.status !== "failed" && <Btn kind="ghost" size="sm" icon="upload" onClick={() => setReplace(true)}>Ganti materi</Btn>}
          </div>
        </Win>
      )}
      {showUpload && <Uploader chapterId={ch.id} onDone={(view) => { setReplace(false); set(view); }} onCancel={ch.material && ch.status !== "failed" ? () => setReplace(false) : null} replacing={!!ch.material} />}
      {ch.steps?.length > 0 && !replace && (
        <Win title="log pemetaan terakhir" className="steplog">
          <Steps steps={ch.steps} />
        </Win>
      )}
      <Privacy />
      {viewing && <MaterialText chapterId={ch.id} onClose={() => setViewing(false)} />}
    </div>
  );
}

function Privacy() {
  return (
    <aside className="privacy">
      <h3><Icon name="info" size={16} /> Apa yang terjadi dengan materimu</h3>
      <ul>
        <li>Teks diambil per halaman. <b>PDF asli bisa ikut disimpan</b> di penyimpanan privat tim. Teks materi dan penjelasanmu dikirim ke penyedia AI (Anthropic) saat AI aktif, jadi <b>jangan unggah data pribadi</b>.</li>
        <li>AI menyusun konsep, miskonsepsi umum, dan satu soal uji. <b>Setiap kutipan dicek</b> ke teks materimu.</li>
        <li>Peta baru dipakai setelah <b>kamu setujui</b>. Tiap versi yang disetujui tersimpan.</li>
      </ul>
    </aside>
  );
}

function Uploader({ chapterId, onDone, onCancel, replacing }) {
  const [mode, setMode] = useState("pdf");
  const [file, setFile] = useState(null);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef(null);

  function pick(f) {
    setErr("");
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) { setErr("Untuk saat ini hanya PDF. File lain bisa disalin teksnya ke tab Tempel teks."); return; }
    if (f.size > 20 * 1024 * 1024) { setErr("File lebih dari 20 MB. Pecah per bab dulu, misalnya dengan mencetak halaman bab itu saja ke PDF."); return; }
    setFile(f);
  }

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      onDone(mode === "pdf" ? await api.uploadPdf(chapterId, file) : await api.uploadText(chapterId, text, name.trim() || "Teks yang ditempel"));
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  }

  const can = mode === "pdf" ? !!file : text.trim().length >= 200;
  return (
    <Win title={replacing ? "ganti materi" : "unggah materi bab ini"} className="uploader">
      <div className="up-body">
        <div className="seg" role="tablist" aria-label="Jenis materi">
          <button type="button" role="tab" aria-selected={mode === "pdf"} onClick={() => setMode("pdf")}><Icon name="file" size={16} />File PDF</button>
          <button type="button" role="tab" aria-selected={mode === "text"} onClick={() => setMode("text")}><Icon name="text" size={16} />Tempel teks</button>
        </div>
        {mode === "pdf" ? (
          <div className={`drop ${over ? "on" : ""} ${file ? "has" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}>
            {file ? (
              <div className="file">
                <span className="fileic pdf">PDF</span>
                <div className="meta"><b>{file.name}</b><small>{(file.size / 1024 / 1024).toFixed(1)} MB · siap dipetakan</small></div>
                <button type="button" className="iconbtn" aria-label="Batalkan file" onClick={() => setFile(null)}><Icon name="x" size={16} /></button>
              </div>
            ) : (
              <>
                <Icon name="upload" size={30} />
                <b>Tarik PDF materi ke sini</b>
                <span className="muted small">atau <button type="button" className="linkbtn" onClick={() => input.current?.click()}>pilih file</button> · maks. 20 MB, 150 halaman</span>
              </>
            )}
            <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => pick(e.target.files?.[0])} />
          </div>
        ) : (
          <div className="paste">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Nama sumber, misalnya Catatan kuliah minggu 3" aria-label="Nama sumber" />
            <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="Tempel teks materi di sini: catatan kuliah, isi slide, atau bagian buku." aria-label="Teks materi" />
            <span className={`muted small mono ${text.trim().length < 200 ? "" : "okc"}`}>{text.trim().length.toLocaleString("id")} karakter{text.trim().length < 200 ? " · minimal 200" : ""}</span>
          </div>
        )}
        {err && <p className="form-err" role="alert">{err}</p>}
        <div className="up-act">
          {onCancel && <Btn kind="ghost" onClick={onCancel}>Batal</Btn>}
          <Btn kind="aqua" icon="map" busy={busy} disabled={!can} onClick={submit}>Petakan materi</Btn>
        </div>
      </div>
    </Win>
  );
}

const STEP_ICON = { waiting: "", running: "", done: "check", failed: "x", skipped: "dots" };
function Steps({ steps }) {
  return (
    <ol className="steps">
      {steps.map((s) => (
        <li key={s.key} className={`st-${s.state}`}>
          <span className="st-i" aria-hidden="true">{s.state === "running" ? <span className="spin sm" /> : STEP_ICON[s.state] ? <Icon name={STEP_ICON[s.state]} size={14} /> : null}</span>
          <div>
            <b>{s.label}</b>
            {s.detail && <small>{s.detail}</small>}
          </div>
          <span className="st-state mono">{{ waiting: "menunggu", running: "berjalan", done: "selesai", failed: "gagal", skipped: "dilewati" }[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

function MappingLive({ v }) {
  const ch = v.chapter;
  const bobo = useRef(null);
  const running = ch.steps.find((s) => s.state === "running");
  const doneN = ch.steps.filter((s) => s.state === "done" || s.state === "skipped").length;
  const prevDone = useRef(doneN);
  useEffect(() => {
    if (doneN > prevDone.current) bobo.current?.flash(doneN >= ch.steps.length ? "happy" : "aha", 1.6);
    prevDone.current = doneN;
  }, [doneN, ch.steps.length]);
  const mood = running?.key === "map" ? "thinking" : running?.key === "verify" ? "suspicious" : running?.key === "read" ? "curious" : "neutral";
  return (
    <div className="mapping">
      <Win title={`memetakan · ${ch.material?.name || "materi"}`} className="mapping-win">
        <div className="mapping-body">
          <div className="mapping-stage" aria-hidden="true">
            <Bobo ref={bobo} mood={mood} notes={["baca materi…"]} fill={0.8} turn={0.2} />
            <div className="podium" />
          </div>
          <div className="mapping-steps">
            <p className="label">langkah {Math.min(doneN + 1, ch.steps.length)} dari {ch.steps.length}</p>
            <h2>{running ? running.label + "…" : "Menyiapkan…"}</h2>
            <p className="muted">Biasanya kurang dari satu menit. Kamu boleh pindah halaman, pemetaan tetap jalan.</p>
            <Steps steps={ch.steps} />
          </div>
        </div>
      </Win>
      <Privacy />
    </div>
  );
}

export function MaterialText({ chapterId, onClose, page }) {
  const m = useLoad(() => api.material(chapterId), [chapterId]);
  // opened from a verdict: jump to the page the grading was based on
  useEffect(() => {
    if (!page || m.loading) return;
    requestAnimationFrame(() => document.getElementById(`hal-${page}`)?.scrollIntoView({ block: "start" }));
  }, [page, m.loading]);
  const [q, setQ] = useState("");
  const pages = (m.data?.text || "").split(/^\[hal\. (\d+)\]\r?\n/gm);
  // split keeps the captured page numbers: ["", "1", "text", "2", "text"...]
  const parts = [];
  if (pages.length > 1) for (let i = 1; i < pages.length; i += 2) parts.push([pages[i], pages[i + 1] || ""]);
  else if (m.data?.text) parts.push(["", m.data.text]);
  const shown = q.trim() ? parts.filter(([, t]) => t.toLowerCase().includes(q.trim().toLowerCase())) : parts;
  return (
    <Modal open onClose={onClose} wide label="Materi bab" title={page ? `Baca ulang halaman ${page}` : page === 0 ? "Baca ulang catatanmu" : "Teks dari materimu"}>
      <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari kata di materi…" aria-label="Cari di materi" />
      {m.loading && <Spinner />}
      <ErrorBox error={m.error} onRetry={m.reload} />
      <div className="pages">
        {shown.map(([p, t]) => (
          <article key={p || "t"} id={p ? `hal-${p}` : undefined} className={`pg ${page && String(page) === p ? "pg-here" : ""}`}>
            {p && <span className="pg-n mono">hal. {p}</span>}
            <p>{q.trim() ? highlight(t, q.trim()) : t}</p>
          </article>
        ))}
        {!m.loading && !m.error && !shown.length && <p className="muted">{q.trim() ? "Kata itu belum ditemukan. Coba kata lain." : "Belum ada teks yang bisa dibaca."}</p>}
      </div>
    </Modal>
  );
}

export function highlight(text, q) {
  const out = [];
  const lower = text.toLowerCase(), ql = q.toLowerCase();
  let i = 0;
  while (true) {
    const j = lower.indexOf(ql, i);
    if (j < 0) break;
    out.push(text.slice(i, j), <mark key={j}>{text.slice(j, j + q.length)}</mark>);
    i = j + q.length;
  }
  out.push(text.slice(i));
  return out;
}

// ---------------------------------------------------------------- riwayat
const CAL_TONE = { calibrated: "ok", overconfident: "bad", underconfident: "accent" };
function ReviewCard({ L, onRemind, reminding, secondary = false }) {
  const r = L.review;
  if (!r) return null;
  return (
    <div className={`reviewcard ${r.due ? "due" : ""}`}>
      <div className="rv-text">
        <span className="label">{r.due ? "bobo lupa!" : "pengingat bobo"}</span>
        <h3>{r.due ? "Bobo mulai lupa bab ini." : r.last_ok === false ? `Coba ingatkan Bobo lagi ${inDays(r.due_at)}.` : `Bobo akan lupa ${inDays(r.due_at)}.`}</h3>
        <p className="muted small">
          {r.due
            ? r.last_ok === false ? "Pengingat terakhir belum berhasil. Baca ulang sebentar, lalu ingatkan dia lagi tanpa buka catatan." : "Ingatkan dia tanpa buka catatan. Cuma 3 konsep, beberapa menit saja."
            : "Jedanya makin panjang: 2, 7, 21, lalu 60 hari. Mengingat tanpa catatan dengan jeda membantu materi lebih awet daripada belajar sekaligus."}
        </p>
        <div className="stages" aria-label={`Sudah diingat ${r.stage} dari ${r.steps} kali`}>
          {Array.from({ length: r.steps }, (_, i) => <i key={i} className={i < r.stage ? "on" : ""} />)}
          <span className="mono small">diingat {r.stage}/{r.steps}</span>
        </div>
      </div>
      {!secondary && <Btn kind={r.due ? "aqua" : "silver"} icon="refresh" busy={reminding} onClick={onRemind}>{r.due ? "Ingatkan Bobo" : "Ingatkan sekarang"}</Btn>}
    </div>
  );
}

function HistoryTab({ v, onStart, onRemind, reminding }) {
  const sessions = v.sessions;
  const done = sessions.filter((s) => s.done && s.kind !== "review").slice().reverse();
  if (!sessions.length) {
    return (
      <Empty title="Belum ada sesi" art={<div className="sticky tilt">bab ini belum pernah diajarkan</div>}
        action={v.chapter.status === "ready" ? <Btn kind="aqua" icon="play" onClick={onStart}>Ajari Bobo sekarang</Btn> : <Btn kind="silver" icon="map" onClick={() => go(paths.chapter(v.chapter.id, "peta"), { replace: true })}>Cek peta materi dulu</Btn>}>
        Setiap sesi tercatat di sini: skor, keyakinanmu, dan versi peta yang dipakai.
      </Empty>
    );
  }
  return (
    <div className="hist">
      <ReviewCard L={v.learning} onRemind={onRemind} reminding={reminding} secondary={v.learning.sessions_done > 0} />
      {done.length > 0 && (
        <Win title="perkembangan skor" className="chart-win">
          <div className="chart" role="img" aria-label={`Skor ${done.length} sesi: ${done.map((s) => s.score_pct).join(", ")}`}>
            <div className="plot">
              <div className="chart-line"><span className="mono">80 · dikuasai</span></div>
              {done.map((s, i) => (
                <div key={s.id} className="chart-col">
                  <i className={s.score_pct >= 80 && s.transfer_correct ? "ok" : ""} style={{ height: `${Math.max(3, s.score_pct)}%` }}><small className="mono">{s.score_pct}</small></i>
                  <span className="mono muted">#{i + 1}</span>
                </div>
              ))}
            </div>
          </div>
        </Win>
      )}
      <ol className="sess">
        {sessions.map((s) => (
          <li key={s.id}>
            <a href={`#${paths.session(s.id)}`} className="sess-row">
              <div className="sess-when">
                <b>{dateTime(s.created_at)}</b>
                <span className="muted small">{s.kind === "review" ? "pengingat" : `peta v${s.map_version}`} · {s.turns} giliran</span>
              </div>
              {s.kind === "review" ? (
                <div className="sess-tags">
                  {s.done ? <Chip tone={s.review_ok ? "gold" : "violet"}>{s.review_ok ? "Bobo ingat lagi" : "Bobo masih lupa"}</Chip> : <Chip tone="run">Belum selesai</Chip>}
                  <span className="muted small">{s.understood}/{s.concepts} konsep</span>
                </div>
              ) : s.done ? (
                <>
                  <div className="sess-bars" aria-label={`Keyakinan ${s.confidence_pct}, skor ${s.score_pct}`}>
                    <div><span>yakin</span><div className="barr"><i className="conf" style={{ width: `${s.confidence_pct}%` }} /></div><b className="mono">{s.confidence_pct}</b></div>
                    <div><span>skor</span><div className="barr"><i style={{ width: `${s.score_pct}%` }} /></div><b className="mono">{s.score_pct}</b></div>
                  </div>
                  <div className="sess-tags">
                    <Chip tone={CAL_TONE[s.calibration]}>{s.calibration_title}</Chip>
                    <Chip tone={s.transfer_correct ? "ok" : "bad"}>uji mandiri {s.transfer_correct ? "benar" : "salah"}</Chip>
                    <span className="muted small">{s.understood}/{s.concepts} konsep</span>
                  </div>
                </>
              ) : (
                <div className="sess-tags"><Chip tone="run">Belum selesai</Chip><span className="muted small">Lanjutkan sesi ini</span></div>
              )}
              <Icon name="chev" />
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Rename({ open, onClose, chapter, onSaved }) {
  const [title, setTitle] = useState(chapter.title);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { if (open) setTitle(chapter.title); }, [open, chapter.title]);
  async function save(e) {
    e?.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try { onSaved(await api.patchChapter(chapter.id, { title: title.trim() })); onClose(); } catch (ex) { toast(ex.message, "bad"); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} label="ubah judul" title="Ubah judul bab"
      footer={<><Btn kind="ghost" onClick={onClose}>Batal</Btn><Btn kind="aqua" icon="check" busy={busy} onClick={save}>Simpan</Btn></>}>
      <form className="form" onSubmit={save}><label className="field"><span>Judul bab</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></label></form>
    </Modal>
  );
}
