import { useState } from "react";
import { api } from "../api.js";
import { go, paths } from "../lib.js";
import { Btn, ConfidencePicker, Icon, Modal, useToast } from "./ui.jsx";

// Asks how confident the student feels (compared with the measured result at the end), then starts a session.
// Pass `chapter` ({id, title}) for a chapter session or `topic` ({id, title}) for the built-in demo.
export default function StartSession({ open, onClose, chapter, topic, lastConfidence }) {
  const [conf, setConf] = useState(lastConfidence || 0);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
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
    <Modal open={open} onClose={busy ? undefined : onClose} label="sebelum mengajar" title={`Seberapa yakin kamu paham ${title}?`}
      footer={<>
        <Btn kind="ghost" onClick={onClose} disabled={busy}>Batal</Btn>
        <Btn kind="aqua" icon="play" busy={busy} disabled={!conf} onClick={start}>Mulai mengajar</Btn>
      </>}>
      <p className="muted">Di akhir sesi, angka ini dibandingkan dengan hasil yang terukur. Dari situ kamu tahu apakah rasa pahammu bisa dipercaya.</p>
      <ConfidencePicker value={conf} onChange={setConf} />
      <ul className="howto">
        <li><Icon name="chat" /> Jelaskan ke Bobo dengan kata-katamu sendiri, seperti ke teman yang ketinggalan kuliah.</li>
        <li><Icon name="target" /> Bobo membawa satu pemahaman keliru. Luruskan dengan alasan, bukan cuma "kamu salah".</li>
        <li><Icon name="lock" /> Setelah itu ada satu soal yang kamu kerjakan sendiri, tanpa Bobo dan tanpa AI.</li>
      </ul>
    </Modal>
  );
}
