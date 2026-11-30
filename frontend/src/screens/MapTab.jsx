import { useEffect, useState } from "react";
import { api } from "../api.js";
import { Btn, Chip, Empty, Icon, Win, useToast } from "../components/ui.jsx";
import { dateTime, go, paths } from "../lib.js";

// The material map, fully visible: every concept with what the evaluator checks and the quotes it came from,
// the misconceptions Bobo can bring, and (on request) the transfer question. The student edits and approves it;
// each approved version is kept and can be restored.

function problemsOf(m) {
  const p = [];
  const ids = m.concepts.map((c) => c.id);
  if (m.concepts.length < 2) p.push("Peta butuh minimal 2 konsep supaya sesi mengajar bermakna.");
  if (m.concepts.length > 12) p.push("Maksimal 12 konsep per bab. Pecah babnya kalau terlalu banyak.");
  m.concepts.forEach((c, i) => {
    if (!c.label.trim() || !c.short.trim() || !c.criterion.trim()) p.push(`Konsep ${i + 1}: nama, label singkat, dan kriteria paham wajib diisi.`);
  });
  m.misconceptions.forEach((x, i) => {
    if (!ids.includes(x.concept_id)) p.push(`Miskonsepsi ${i + 1} menunjuk konsep yang sudah dihapus. Pilih konsep lain.`);
    if (!x.belief.trim() || !x.probe.trim()) p.push(`Miskonsepsi ${i + 1}: keyakinan keliru dan pertanyaan pancingan wajib diisi.`);
  });
  if (m.misconceptions.length && !(m.chosen_misconception >= 0 && m.chosen_misconception < m.misconceptions.length)) p.push("Pilih satu miskonsepsi yang dibawa Bobo.");
  const t = m.transfer;
  if (!t.question.trim()) p.push("Soal uji mandiri belum diisi.");
  if (t.options.some((o) => !o.trim())) p.push("Ada pilihan jawaban uji mandiri yang kosong.");
  if (!(t.answer >= 0 && t.answer < t.options.length)) p.push("Tandai jawaban uji mandiri yang benar.");
  return p;
}

const lowerFirst = (t) => (t ? t[0].toLowerCase() + t.slice(1) : t);
const providerName = (g) => (!g ? "tidak diketahui" : g === "offline" ? "aturan sederhana, tanpa AI" : g);

export default function MapTab({ v, set, confirm, onStart }) {
  const ch = v.chapter;
  const storageKey = `ajarin-map-draft-${ch.id}`;
  const [draft, setDraft] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey));
      // A replaced material or a newer server edit takes precedence over this tab's old draft.
      if (ch.map && saved?.revision === ch.updated_at && Array.isArray(saved.map?.concepts)) return saved.map;
    } catch { /* this browser can still edit in memory */ }
    return null;
  });
  const [dirty, setDirty] = useState(!!draft);
  const [old, setOld] = useState(null);
  const [peek, setPeek] = useState(false);
  const [busy, setBusy] = useState("");
  const toast = useToast();

  useEffect(() => {
    try {
      if (dirty && draft) sessionStorage.setItem(storageKey, JSON.stringify({ revision: ch.updated_at, map: draft }));
      else sessionStorage.removeItem(storageKey);
    } catch { /* explicit Save remains available when tab storage is full or disabled */ }
  }, [storageKey, ch.updated_at, draft, dirty]);

  if (!ch.map) {
    return (
      <Empty title={ch.status === "mapping" ? "Peta sedang disusun" : "Belum ada peta materi"}
        art={<div className="sticky tilt">peta = daftar konsep yang dinilai</div>}
        action={<Btn kind="aqua" icon={ch.status === "mapping" ? "clock" : "upload"} onClick={() => go(paths.chapter(ch.id, "materi"), { replace: true })}>{ch.status === "mapping" ? "Lihat prosesnya" : "Unggah materi"}</Btn>}>
        Peta materi berisi konsep yang harus kamu jelaskan ke Bobo, kutipan dari materimu, dan miskonsepsi yang akan dibawa Bobo. Kamu bisa mengecek dan mengubahnya sebelum mengajar.
      </Empty>
    );
  }

  const editing = !!draft;
  const map = old ? old.map : draft || ch.map;
  const problems = editing ? problemsOf(draft) : [];
  const nextVersion = ch.map_version + 1;
  const quotes = map.concepts.flatMap((c) => c.sources);
  const verified = quotes.filter((s) => s.verified).length;
  const misTarget = map.misconceptions[map.chosen_misconception]?.concept_id;

  function edit(fn) {
    setDraft((d) => {
      const next = structuredClone(d || ch.map);
      fn(next);
      return next;
    });
    setDirty(true);
  }
  const startEdit = () => { setDraft(structuredClone(ch.map)); setDirty(false); setOld(null); };

  async function cancel() {
    if (dirty && !(await confirm({ title: "Buang perubahan?", ok: "Buang", danger: true, body: "Perubahan pada peta ini belum disimpan." }))) return;
    setDraft(null); setDirty(false);
  }

  async function saveDraft() {
    setBusy("save");
    try {
      set(await api.saveMap(ch.id, draft));
      setDraft(null); setDirty(false);
      toast("Draf peta disimpan. Setujui supaya dipakai di sesi berikutnya.");
    } catch (e) { toast(e.message, "bad"); } finally { setBusy(""); }
  }

  async function approve() {
    setBusy("approve");
    try {
      const view = await api.approveMap(ch.id, draft || undefined);
      set(view);
      setDraft(null); setDirty(false);
      toast(`Peta v${view.chapter.map_version} disetujui. Bobo siap diajari.`);
    } catch (e) { toast(e.message, "bad"); } finally { setBusy(""); }
  }

  async function openVersion(n) {
    if (editing) return;
    if (old?.version === n) { setOld(null); return; }
    setBusy("v" + n);
    try { setOld(await api.mapVersion(ch.id, n)); scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { toast(e.message, "bad"); } finally { setBusy(""); }
  }

  async function restore() {
    const ok = await confirm({ title: `Pakai lagi peta v${old.version}?`, ok: "Jadikan draf",
      body: `Isi peta v${old.version} disalin menjadi draf baru. Setelah kamu setujui, ia jadi v${nextVersion}. Versi lain tetap tersimpan.` });
    if (!ok) return;
    setBusy("restore");
    try {
      set(await api.saveMap(ch.id, old.map));
      toast(`Isi v${old.version} jadi draf. Cek lalu setujui.`);
      setOld(null);
    } catch (e) { toast(e.message, "bad"); } finally { setBusy(""); }
  }

  async function peekTransfer() {
    const ok = await confirm({ title: "Intip soal uji mandiri?", ok: "Tetap intip",
      body: "Soal ini dipakai untuk menguji pemahamanmu tanpa bantuan AI. Kalau sudah tahu jawabannya, hasil uji mandiri jadi kurang bermakna. Cocok kalau kamu ingin memastikan soalnya masuk akal." });
    if (ok) setPeek(true);
  }

  return (
    <div className="maptab">
      <div className="map-main">
        {old && (
          <div className="oldbar" role="status">
            <Icon name="history" />
            <span>Kamu melihat <b>peta v{old.version}</b>, disetujui {dateTime(old.approved_at)}. Hanya baca.</span>
            <Btn kind="ghost" size="sm" onClick={() => setOld(null)}>Kembali ke peta sekarang</Btn>
            {old.version !== ch.map_version || ch.status === "draft" ? <Btn kind="silver" size="sm" icon="undo" busy={busy === "restore"} onClick={restore}>Pakai lagi</Btn> : null}
          </div>
        )}

        <section className="map-summary">
          <span className="label">{editing ? "mengedit peta" : old ? `peta v${old.version}` : ch.status === "ready" ? `peta v${ch.map_version} · disetujui` : "draf peta · belum disetujui"}</span>
          {editing ? (
            <textarea className="ed-summary" rows={2} maxLength={2000} value={draft.summary} onChange={(e) => edit((m) => { m.summary = e.target.value; })} aria-label="Ringkasan materi" placeholder="Ringkasan singkat materi" />
          ) : (
            map.summary && <p className="summary">{map.summary}</p>
          )}
          {map.warnings?.length > 0 && !editing && (
            <ul className="warns">{map.warnings.map((w, i) => <li key={i}><Icon name="alert" size={15} />{w}</li>)}</ul>
          )}
        </section>

        <section aria-labelledby="k-h">
          <div className="sec-row">
            <h2 id="k-h">Konsep yang dinilai <span className="muted mono">{map.concepts.length}</span></h2>
            {!editing && <span className="muted small">Tiap konsep punya kriteria dan kutipan sumber.</span>}
          </div>
          <ol className="concepts">
            {map.concepts.map((c, i) => editing
              ? <ConceptEdit key={c.id} c={c} i={i} n={map.concepts.length} edit={edit} />
              : <ConceptView key={c.id} c={c} i={i} target={c.id === misTarget} />)}
          </ol>
          {editing && (
            <Btn kind="ghost" icon="plus" disabled={draft.concepts.length >= 12} onClick={() => edit((m) => {
              const used = new Set(m.concepts.map((c) => c.id));
              let k = m.concepts.length + 1;
              while (used.has(`k${k}`)) k++;
              m.concepts.push({ id: `k${k}`, label: "", short: "", explanation: "", criterion: "", keywords: [], sources: [] });
            })}>Tambah konsep</Btn>
          )}
        </section>

        <section aria-labelledby="m-h">
          <div className="sec-row">
            <h2 id="m-h">Miskonsepsi yang bisa dibawa Bobo</h2>
            {!editing && !old && <span className="muted small">Pilih satu. Kamu harus meluruskannya saat mengajar.</span>}
          </div>
          {map.misconceptions.length === 0 && (
            <p className="muted pad">Belum ada miskonsepsi. Bobo akan memakai keyakinan umum bahwa “{map.concepts[0]?.label}” tidak terlalu penting. {editing ? "" : "Tambahkan lewat Edit peta supaya sesi lebih menantang."}</p>
          )}
          <div className="miscs" role="radiogroup" aria-label="Miskonsepsi yang dibawa Bobo">
            {map.misconceptions.map((m, i) => editing
              ? <MisEdit key={i} m={m} i={i} map={draft} edit={edit} />
              : <MisView key={i} m={m} i={i} map={map} chosen={map.chosen_misconception === i} disabled={!!old}
                onChoose={() => { if (map.chosen_misconception !== i) { startEdit(); edit((d) => { d.chosen_misconception = i; }); } }} />)}
          </div>
          {editing && (
            <Btn kind="ghost" icon="plus" onClick={() => edit((m) => { m.misconceptions.push({ concept_id: m.concepts[0]?.id || "", belief: "", why_common: "", probe: "" }); if (m.misconceptions.length === 1) m.chosen_misconception = 0; })}>Tambah miskonsepsi</Btn>
          )}
        </section>

        <section aria-labelledby="t-h">
          <div className="sec-row"><h2 id="t-h">Soal uji mandiri</h2></div>
          {editing ? <TransferEdit t={draft.transfer} edit={edit} /> : peek ? <TransferView t={map.transfer} onHide={() => setPeek(false)} /> : (
            <div className="locked">
              <Icon name="lock" size={22} />
              <div>
                <b>Disembunyikan supaya tetap jujur</b>
                <p className="muted small">Satu soal penerapan ({map.transfer.options.length} pilihan) yang kamu kerjakan sendiri setelah mengajar, tanpa Bobo dan tanpa AI.</p>
              </div>
              <Btn kind="ghost" size="sm" icon="eye" onClick={peekTransfer}>Intip</Btn>
            </div>
          )}
        </section>

        {editing && (
          <div className="editbar" role="region" aria-label="Simpan perubahan peta">
            {problems.length > 0 ? (
              <ul className="problems">{problems.slice(0, 3).map((p, i) => <li key={i}><Icon name="alert" size={14} />{p}</li>)}{problems.length > 3 && <li>+{problems.length - 3} lainnya</li>}</ul>
            ) : <span className="okline"><Icon name="check" size={16} /> Peta siap disetujui sebagai v{nextVersion}</span>}
            <div className="editbar-act">
              <Btn kind="ghost" disabled={!!busy} onClick={cancel}>Batal</Btn>
              <Btn kind="silver" busy={busy === "save"} disabled={!dirty || !!busy} onClick={saveDraft}>Simpan draf</Btn>
              <Btn kind="aqua" icon="check" busy={busy === "approve"} disabled={problems.length > 0 || !!busy} onClick={approve}>Setujui jadi v{nextVersion}</Btn>
            </div>
          </div>
        )}
      </div>

      <aside className="map-side">
        <Win title="status peta" className="statuscard">
          <div className="sc-body">
            {ch.status === "ready" ? (
              <>
                <Chip tone="ok">Disetujui · v{ch.map_version}</Chip>
                <p className="small">Peta ini yang dipakai saat kamu mengajari Bobo. Sesi lama tetap memakai versi yang berlaku saat itu.</p>
                {!editing && <div className="sc-act"><Btn kind="aqua" icon="play" onClick={onStart}>Ajari Bobo</Btn><Btn kind="silver" icon="edit" onClick={startEdit}>Edit peta</Btn></div>}
              </>
            ) : (
              <>
                <Chip tone="warn">Draf · belum disetujui</Chip>
                <p className="small">Cek konsep, kutipan, dan miskonsepsinya. Setelah disetujui, peta ini menjadi <b>v{nextVersion}</b> dan dipakai di sesi berikutnya.</p>
                {!editing && <div className="sc-act"><Btn kind="aqua" icon="check" busy={busy === "approve"} disabled={problemsOf(ch.map).length > 0} onClick={approve}>Setujui peta</Btn><Btn kind="silver" icon="edit" onClick={startEdit}>Edit</Btn></div>}
                {!editing && problemsOf(ch.map).length > 0 && <p className="small bad">{problemsOf(ch.map)[0]} Buka Edit untuk memperbaiki.</p>}
              </>
            )}
            <dl className="facts">
              <div><dt>Disusun oleh</dt><dd className="mono">{providerName(map.generated_by)}</dd></div>
              <div><dt>Konsep</dt><dd>{map.concepts.length}</dd></div>
              <div><dt>Kutipan cocok</dt><dd className={verified < quotes.length ? "warn" : ""}>{verified}/{quotes.length}</dd></div>
            </dl>
          </div>
        </Win>

        <Win title="riwayat versi" className="versions">
          {v.versions.length === 0 && ch.status !== "draft" ? <p className="muted small pad">Belum ada versi yang disetujui.</p> : (
            <ol>
              {ch.status === "draft" && (
                <li><button type="button" className={!old ? "on" : ""} onClick={() => setOld(null)}>
                  <span className="vtag draft">draf</span><span><b>Draf sekarang</b><small>belum disetujui</small></span>
                </button></li>
              )}
              {v.versions.map((x) => (
                <li key={x.version}>
                  <button type="button" className={(old?.version === x.version || (!old && ch.status === "ready" && x.version === ch.map_version)) ? "on" : ""} disabled={editing} onClick={() => (x.version === ch.map_version && ch.status === "ready" ? setOld(null) : openVersion(x.version))}>
                    <span className="vtag">v{x.version}</span>
                    <span><b>{dateTime(x.approved_at)}</b><small>{x.concepts} konsep · {x.generated_by === "offline" ? "tanpa AI" : x.generated_by || "AI"}{x.version === ch.map_version ? " · terbaru" : ""}</small></span>
                    {busy === "v" + x.version && <span className="spin sm" />}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Win>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- concepts
function ConceptView({ c, i, target }) {
  return (
    <li className={`concept ${target ? "target" : ""}`}>
      <header>
        <span className="k mono">{i + 1}</span>
        <h3>{c.label}</h3>
        <Chip dot={false}>{c.short}</Chip>
        {target && <Chip tone="bad">miskonsepsi Bobo</Chip>}
      </header>
      {c.explanation && <p>{c.explanation}</p>}
      <div className="crit">
        <span className="mini">dianggap paham kalau kamu menjelaskan</span>
        <p>{c.criterion}</p>
      </div>
      {c.keywords?.length > 0 && <div className="kw" aria-label="Kata kunci">{c.keywords.map((k) => <span key={k}>{k}</span>)}</div>}
      {c.sources?.length > 0 && (
        <div className="srcs">
          {c.sources.map((s, j) => (
            <blockquote key={j} className={s.verified ? "ok" : "warn"}>
              <p>“{s.quote}”</p>
              <footer className="mono">
                {s.page ? `hal. ${s.page}` : "teks tempel"} · {s.verified ? <span className="okc"><Icon name="check" size={12} /> ditemukan di materi</span> : <span className="warnc"><Icon name="alert" size={12} /> tidak ditemukan persis</span>}
              </footer>
            </blockquote>
          ))}
        </div>
      )}
    </li>
  );
}

function ConceptEdit({ c, i, n, edit }) {
  const at = (fn) => edit((m) => fn(m.concepts[i], m));
  const move = (d) => edit((m) => { const [x] = m.concepts.splice(i, 1); m.concepts.splice(i + d, 0, x); });
  return (
    <li className="concept editing">
      <header>
        <span className="k mono">{i + 1}</span>
        <input className="ed-title" value={c.label} maxLength={120} placeholder="Nama konsep" aria-label={`Nama konsep ${i + 1}`} onChange={(e) => at((x) => { x.label = e.target.value; })} />
        <div className="ed-tools">
          <button type="button" className="iconbtn" aria-label="Naikkan" disabled={i === 0} onClick={() => move(-1)}><Icon name="up" size={15} /></button>
          <button type="button" className="iconbtn" aria-label="Turunkan" disabled={i === n - 1} onClick={() => move(1)}><Icon name="down" size={15} /></button>
          <button type="button" className="iconbtn danger" aria-label={`Hapus konsep ${i + 1}`} onClick={() => edit((m) => { m.concepts.splice(i, 1); })}><Icon name="trash" size={15} /></button>
        </div>
      </header>
      <div className="ed-grid">
        <label className="field"><span>Label singkat <em>untuk chip</em></span><input value={c.short} maxLength={40} onChange={(e) => at((x) => { x.short = e.target.value; })} /></label>
        <label className="field"><span>Kata kunci <em>pisahkan dengan koma</em></span>
          <input defaultValue={c.keywords.join(", ")} onBlur={(e) => at((x) => { x.keywords = e.target.value.split(",").map((k) => k.trim().toLowerCase().slice(0, 60)).filter(Boolean).slice(0, 12); })} />
        </label>
      </div>
      <label className="field"><span>Penjelasan</span><textarea rows={2} maxLength={2000} value={c.explanation} onChange={(e) => at((x) => { x.explanation = e.target.value; })} /></label>
      <label className="field"><span>Dianggap paham kalau… <em>ini yang dicek penilai</em></span><textarea rows={2} maxLength={600} value={c.criterion} onChange={(e) => at((x) => { x.criterion = e.target.value; })} /></label>
      {c.sources.length > 0 && (
        <div className="srcs">
          {c.sources.map((s, j) => (
            <blockquote key={j} className={s.verified ? "ok" : "warn"}>
              <p>“{s.quote}”</p>
              <footer className="mono">{s.page ? `hal. ${s.page}` : "teks tempel"} · <button type="button" className="linkbtn" onClick={() => at((x) => { x.sources.splice(j, 1); })}>hapus kutipan</button></footer>
            </blockquote>
          ))}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------- misconceptions
function MisView({ m, map, chosen, onChoose, disabled }) {
  const target = map.concepts.find((c) => c.id === m.concept_id);
  return (
    <label className={`mis ${chosen ? "on" : ""} ${disabled ? "ro" : ""}`}>
      <input type="radio" name="mis" checked={chosen} disabled={disabled} onChange={onChoose} />
      <div className="mis-body">
        <span className="mini">tentang {target ? target.label : "konsep yang sudah dihapus"}</span>
        <p className="belief">“{m.belief}”</p>
        {m.why_common && <p className="muted small">Sering terjadi karena {lowerFirst(m.why_common.replace(/^karena\s+/i, ""))}</p>}
        <p className="probe"><Icon name="chat" size={14} /> Bobo akan memancing: <i>{m.probe}</i></p>
      </div>
      {chosen && <Chip tone="accent" className="mis-tag">dibawa Bobo</Chip>}
    </label>
  );
}

function MisEdit({ m, i, map, edit }) {
  const at = (fn) => edit((d) => fn(d.misconceptions[i], d));
  const chosen = map.chosen_misconception === i;
  return (
    <div className={`mis editing ${chosen ? "on" : ""}`}>
      <div className="mis-head">
        <label className="radio"><input type="radio" name="mis-ed" checked={chosen} onChange={() => edit((d) => { d.chosen_misconception = i; })} /> dibawa Bobo</label>
        <select value={m.concept_id} onChange={(e) => at((x) => { x.concept_id = e.target.value; })} aria-label="Konsep yang disalahpahami">
          {!map.concepts.some((c) => c.id === m.concept_id) && <option value={m.concept_id}>(konsep terhapus)</option>}
          {map.concepts.map((c, j) => <option key={c.id} value={c.id}>{j + 1}. {c.label || "(tanpa nama)"}</option>)}
        </select>
        <button type="button" className="iconbtn danger" aria-label={`Hapus miskonsepsi ${i + 1}`} onClick={() => edit((d) => {
          d.misconceptions.splice(i, 1);
          if (d.chosen_misconception === i) d.chosen_misconception = 0;
          else if (d.chosen_misconception > i) d.chosen_misconception -= 1;
        })}><Icon name="trash" size={15} /></button>
      </div>
      <label className="field"><span>Keyakinan keliru <em>seperti diucapkan mahasiswa</em></span><textarea rows={2} maxLength={400} value={m.belief} onChange={(e) => at((x) => { x.belief = e.target.value; })} /></label>
      <label className="field"><span>Kenapa sering terjadi</span><input maxLength={600} value={m.why_common} onChange={(e) => at((x) => { x.why_common = e.target.value; })} /></label>
      <label className="field"><span>Pertanyaan pancingan Bobo</span><textarea rows={2} maxLength={400} value={m.probe} onChange={(e) => at((x) => { x.probe = e.target.value; })} /></label>
    </div>
  );
}

// ---------------------------------------------------------------- transfer question
function TransferView({ t, onHide }) {
  return (
    <div className="transfer-peek">
      <p className="q">{t.question}</p>
      <ol className="opts">
        {t.options.map((o, i) => <li key={i} className={i === t.answer ? "right" : ""}><span className="mono">{String.fromCharCode(65 + i)}</span>{o}{i === t.answer && <Chip tone="ok">jawaban</Chip>}</li>)}
      </ol>
      {t.explanation && <p className="muted small">{t.explanation}</p>}
      <Btn kind="ghost" size="sm" icon="eyeoff" onClick={onHide}>Sembunyikan lagi</Btn>
    </div>
  );
}

function TransferEdit({ t, edit }) {
  const at = (fn) => edit((d) => fn(d.transfer));
  return (
    <div className="transfer-edit">
      <p className="muted small"><Icon name="eye" size={14} /> Soal terlihat karena kamu sedang mengedit. Usahakan soal penerapan, bukan hafalan.</p>
      <label className="field"><span>Soal</span><textarea rows={3} maxLength={1000} value={t.question} onChange={(e) => at((x) => { x.question = e.target.value; })} /></label>
      <fieldset className="field">
        <legend>Pilihan jawaban <em>tandai yang benar</em></legend>
        {t.options.map((o, i) => (
          <div key={i} className="opt-row">
            <input type="radio" name="ans" checked={t.answer === i} onChange={() => at((x) => { x.answer = i; })} aria-label={`Pilihan ${String.fromCharCode(65 + i)} benar`} />
            <span className="mono">{String.fromCharCode(65 + i)}</span>
            <input value={o} maxLength={300} onChange={(e) => at((x) => { x.options[i] = e.target.value; })} aria-label={`Pilihan ${String.fromCharCode(65 + i)}`} />
            <button type="button" className="iconbtn danger" aria-label="Hapus pilihan" disabled={t.options.length <= 2} onClick={() => at((x) => {
              x.options.splice(i, 1);
              if (x.answer === i) x.answer = 0; else if (x.answer > i) x.answer -= 1;
            })}><Icon name="x" size={14} /></button>
          </div>
        ))}
        {t.options.length < 6 && <Btn kind="ghost" size="sm" icon="plus" onClick={() => at((x) => { x.options.push(""); })}>Tambah pilihan</Btn>}
      </fieldset>
      <label className="field"><span>Pembahasan <em>muncul setelah dijawab</em></span><textarea rows={2} maxLength={1000} value={t.explanation} onChange={(e) => at((x) => { x.explanation = e.target.value; })} /></label>
    </div>
  );
}
