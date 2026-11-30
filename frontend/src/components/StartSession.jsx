import { useState } from "react";
import { api } from "../api.js";
import { useAiMode } from "../aiMode.js";
import { go, paths } from "../lib.js";
import { Btn, ConfidencePicker, Modal, useToast } from "./ui.jsx";

// Asks how confident the student feels (compared with the measured result at the end), then starts a session.
// Pass `chapter` ({id, title}) for a chapter session or `topic` ({id, title}) for the built-in demo.
export default function StartSession({ open, onClose, chapter, topic, lastConfidence }) {
  const [conf, setConf] = useState(lastConfidence || 0);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const mode = useAiMode();
  const title = chapter?.title || topic?.title || "";

  async function start() {
    setBusy(true);
    try {
      const res = chapter ? await api.startChapterSession(chapter.id, conf) : await api.startDemo(topic.id, conf);
      onClose?.();
      go(paths.session(res.state.id));
    } catch (e) {
      toast(e.message, "bad");
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} label="sebelum mengajar" title={`Kalau besok ujian ${title}, seberapa yakin kamu?`}
      footer={<>
        <Btn kind="ghost" onClick={onClose} disabled={busy}>Batal</Btn>
        <Btn kind="aqua" iconRight="right" busy={busy} disabled={!conf} onClick={start}>Lanjut ke misi</Btn>
      </>}>
      <p className="muted">Tebak dulu sebelum mulai. Di akhir, tebakanmu dibandingkan dengan hasil latihan ini, jadi kamu tahu rasa pahammu bisa dipegang atau belum.</p>
      <ConfidencePicker value={conf} onChange={setConf} />
      <p className="muted small">Penjelasanmu disimpan di server tim dan, saat AI aktif, dikirim ke Anthropic untuk dinilai. Jangan tulis data pribadi.</p>
      {mode.offline && <p className="small" role="note">Mode offline: penilaian sesi ini memakai aturan kata kunci, bukan AI.</p>}
    </Modal>
  );
}
