// The welcome dialog appears once on an empty shelf. "Cara belajar" reopens it.
import { useEffect, useRef, useState } from "react";
import { Btn, Icon, Logo, Modal } from "./ui.jsx";

const KEY = "ajarin-onboard";
let seenInTab = false;

export function shouldOnboard() {
  if (seenInTab) return false;
  try { return !localStorage.getItem(KEY); } catch { return true; }
}

export function markOnboarded() {
  seenInTab = true;
  try { localStorage.setItem(KEY, "1"); } catch { /* Keep the tab-only choice. */ }
}

const STEPS = [
  {
    title: "Kenalan dengan Bobo",
    body: (
      <>
        <div className="welcome-message"><Logo big /><p>“Bisa jelasin satu bab ke aku?”</p></div>
        <p>Bobo jadi muridmu. Ambil satu bab dari kuliahmu atau coba topik yang sudah tersedia. Jelaskan dengan kata-katamu sendiri.</p>
      </>
    ),
  },
  {
    title: "Bagaimana kalau Bobo keliru?",
    body: (
      <>
        <div className="sticky onb-sticky"><span className="sticky-label">Contoh dugaan Bobo</span><p>“Binary search bisa dipakai di array apa saja.”</p></div>
        <p>Kalau kamu menemukan bagian yang keliru, jelaskan alasannya. Bobo menanggapi, sementara penilai terpisah menunjukkan konsep dan bagian jawaban yang dinilainya.</p>
      </>
    ),
  },
  {
    title: "Cek sendiri seberapa paham kamu",
    body: (
      <>
        <p>Jawab satu soal sendiri. Di rapor, bandingkan tebakan awal dengan hasil latihan dan lihat apa yang perlu dibaca ulang. Untuk bab yang sudah dikuasai, Bobo akan mengajakmu mengulanginya.</p>
        <div className="onb-note"><b><Icon name="info" size={16} />Tentang penilaian</b><p>AI bisa keliru. Saat mode offline, penilaian memakai kata kunci. Gunakan hasilnya untuk latihan dan hindari memasukkan data pribadi.</p></div>
      </>
    ),
  },
];

export default function Onboarding({ open, onClose, onCreate, onDemo }) {
  const [step, setStep] = useState(0);
  const titleRef = useRef(null);
  const last = step === STEPS.length - 1;

  useEffect(() => { if (open) titleRef.current?.focus(); }, [open, step]);

  return (
    <Modal open={open} onClose={onClose} label={`Cara belajar · ${step + 1} dari ${STEPS.length}`}
      title={STEPS[step].title} titleRef={titleRef} className="onb shelf-welcome"
      footer={<>
        {step === 0
          ? <Btn kind="ghost" onClick={onClose}>Lewati</Btn>
          : <Btn kind="ghost" icon="left" onClick={() => setStep(step - 1)}>Kembali</Btn>}
        {last ? (
          <>
            <Btn kind="silver" icon="plus" onClick={onCreate}>Pakai materi sendiri</Btn>
            <Btn kind="aqua" icon="play" className="onb-go" onClick={onDemo}>Coba demo</Btn>
          </>
        ) : <Btn kind="aqua" iconRight="right" onClick={() => setStep(step + 1)}>Lanjut</Btn>}
      </>}>
      <div className="onb-step" key={step}>{STEPS[step].body}</div>
    </Modal>
  );
}
