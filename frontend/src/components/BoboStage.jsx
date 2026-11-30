import { useEffect, useRef, useState } from "react";
import { createBoboScene } from "../bobo/scene.js";

const MOOD_LABEL = {
  idle: "menunggu topik",
  curious: "penasaran",
  listening: "mendengarkan",
  thinking: "mencerna penjelasanmu",
  happy: "paham!",
  confused: "bingung",
  proud: "yakin (padahal keliru)",
  neutral: "menyimak",
  sleep: "istirahat, kamu dulu",
};

export default function BoboStage({ concepts, statuses, mood, turns }) {
  const ref = useRef(null);
  const sceneRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    try {
      sceneRef.current = createBoboScene(ref.current, { reduceMotion: reduce });
    } catch (err) {
      console.warn("3D scene unavailable", err);
      setFailed(true);
    }
    return () => sceneRef.current?.dispose();
  }, []);

  useEffect(() => {
    if (concepts?.length) sceneRef.current?.setConcepts(concepts);
  }, [concepts]);
  useEffect(() => {
    sceneRef.current?.setStatuses(statuses || {});
  }, [statuses]);
  useEffect(() => {
    sceneRef.current?.setMood(mood);
  }, [mood]);

  return (
    <section className="stage" ref={ref} aria-label="Bobo dan peta konsep 3D">
      <div className="stage-hud">
        <div className="pill">
          Bobo <b>{MOOD_LABEL[mood] || mood}</b>
        </div>
        {turns != null && (
          <div className="pill">
            Giliran <b>{turns}</b>
          </div>
        )}
      </div>
      <div className="legend" aria-hidden="true">
        <span style={{ "--c": "var(--idle)" }}>Belum tahu</span>
        <span style={{ "--c": "var(--warn)" }}>Paham sebagian</span>
        <span style={{ "--c": "var(--ok)" }}>Paham</span>
        <span style={{ "--c": "var(--bad)" }}>Miskonsepsi</span>
      </div>
      {failed && <div className="fallback">Tampilan 3D tidak bisa dimuat di perangkat ini. Sesi tetap bisa dijalankan di panel.</div>}
    </section>
  );
}
