import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createBobo } from "../bobo/engine.js";

// Bobo in a canvas. Props set the resting state; the ref gives flash/talk/learn for reactions.
const Bobo = forwardRef(function Bobo({ mood = "neutral", busy = false, typing = false, notes, fill, lift, turn, x, crop, sleepAfter, onMood, className = "", label = "Bobo" }, ref) {
  const canvasRef = useRef(null);
  const engine = useRef(null);
  const [flat, setFlat] = useState(false);
  const onMoodRef = useRef(onMood);
  onMoodRef.current = onMood;

  useEffect(() => {
    let b = null;
    try {
      b = createBobo(canvasRef.current, { mood, notes, fill, lift, turn, x, crop, sleepAfter, onMood: (k, l) => onMoodRef.current?.(k, l) });
    } catch (e) {
      console.warn("Bobo 3D unavailable", e);
    }
    if (!b) setFlat(true);
    engine.current = b;
    return () => { b?.dispose(); engine.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { engine.current?.setMood(mood); }, [mood]);
  useEffect(() => { engine.current?.setBusy(busy); }, [busy]);
  useEffect(() => { engine.current?.setTyping(typing); }, [typing]);
  useEffect(() => { engine.current?.layout({ fill, lift, turn, crop }); }, [fill, lift, turn, crop]);

  useImperativeHandle(ref, () => ({
    flash: (k, s) => engine.current?.flash(k, s),
    talk: (t) => engine.current?.talk(t),
    learn: (l, el) => engine.current?.learn(l, el),
    setNotes: (n) => engine.current?.setNotes(n),
  }), []);

  return (
    <div className={`bobo ${className}`}>
      <canvas ref={canvasRef} role="img" aria-label={label} />
      {flat && (
        <div className="bobo-flat" aria-hidden="true">
          <span className="logo big"><i /><i /></span>
        </div>
      )}
    </div>
  );
});

export default Bobo;
