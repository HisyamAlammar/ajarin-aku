// Short synthesized sounds for the teaching room (no audio files). Played only right after a student action,
// so browsers allow them. The student can mute them; the choice is remembered in this browser.
const KEY = "ajarin-sound";
let ctx = null;

export function soundOn() {
  try { return localStorage.getItem(KEY) !== "0"; } catch { return true; }
}
export function setSound(on) {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* not saved */ }
}

function tone(freq, start, dur, { type = "sine", gain = 0.08, slide = 0 } = {}) {
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

const SOUNDS = {
  // a concept reached "understood"
  gem: () => { tone(880, 0, 0.12, { type: "triangle" }); tone(1320, 0.07, 0.18, { type: "triangle" }); },
  // a concept reached "partial"
  half: () => tone(660, 0, 0.16, { type: "triangle", gain: 0.06 }),
  // the misconception was corrected
  boss: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.28, { type: "triangle", gain: 0.07 })); tone(196, 0, 0.35, { type: "sawtooth", gain: 0.025, slide: 0.5 }); },
  // Bobo got more convinced of his wrong idea
  smug: () => { tone(392, 0, 0.12, { type: "square", gain: 0.03 }); tone(494, 0.1, 0.16, { type: "square", gain: 0.03 }); },
  // the solo question was right / wrong
  right: () => { tone(784, 0, 0.14, { type: "triangle" }); tone(1175, 0.1, 0.24, { type: "triangle" }); },
  soft: () => tone(330, 0, 0.22, { type: "sine", gain: 0.05, slide: 0.8 }),
  // chapter mastered
  win: () => { [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.09, 0.35, { type: "triangle", gain: 0.06 })); },
};

export function play(name) {
  if (!soundOn() || !SOUNDS[name]) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    SOUNDS[name]();
  } catch { /* audio not available */ }
}

export function buzz(ms = 40) {
  if (soundOn()) navigator.vibrate?.(ms);
}
