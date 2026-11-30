// Bobo, the 3D student. The model, face and expressions are the same code as the landing page
// (landing/index.html), so the character looks and moves the same in the app.
//
// createBobo(canvas, opts) draws Bobo standing at the bottom centre of the canvas and returns a small API:
//   setMood(key)        resting expression (one of MOOD_LABEL's keys)
//   flash(key, seconds) a short reaction, then back to the resting expression
//   setBusy(bool)       thinking while the evaluator works
//   setTyping(bool)     listening while the student types
//   talk(text)          lip sync for a line shown elsewhere (the chat)
//   learn(label, el)    a concept flies from `el` into Bobo's notebook and he writes it down
//   setNotes(labels)    what is already written in the notebook
//   layout(opts)        change the framing: fill, lift, turn, crop (close-up)
//   dispose()
// Returns null when WebGL is not available; callers show a flat fallback.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export const MOOD_LABEL = {
  neutral: "menyimak", listening: "dengerin", thinking: "mikir", sleepy: "ngantuk", curious: "penasaran",
  confused: "bingung", suspicious: "curiga", dizzy: "pusing", pouty: "ngambek", surprised: "kaget", aha: "aha!",
  happy: "paham", embarrassed: "malu", love: "kagum", proud: "sok yakin", excited: "semangat", laughing: "ketawa",
  write: "mencatat", fly: "terbang", point: "menunjuk",
};

export function createBobo(canvas, opts = {}) {
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
/* ================= helpers ================= */
class Spring {
  constructor(x = 0, k = 120, z = 0.6) { this.x = x; this.v = 0; this.k = k; this.c = 2 * Math.sqrt(k) * z; }
  to(target, dt) {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let i = 0; i < n; i++) { const a = this.k * (target - this.x) - this.c * this.v; this.v += a * h; this.x += this.v * h; }
    return this.x;
  }
}
const clone = o => JSON.parse(JSON.stringify(o));
function merge(base, over) {
  const out = clone(base);
  (function m(a, b) { for (const key in b) { const v = b[key]; if (v && typeof v === "object" && !Array.isArray(v)) m(a[key], v); else a[key] = Array.isArray(v) ? v.slice() : v; } })(out, over || {});
  return out;
}
function mixObj(a, b, s) {
  for (const key in b) {
    const v = b[key];
    if (typeof v === "number") a[key] += (v - a[key]) * s;
    else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) a[key][i] += (v[i] - a[key][i]) * s;
    else mixObj(a[key], v, s);
  }
}
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ================= renderer ================= */
let renderer = null;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch (e) { renderer = null; }
const HAS3D = !!renderer;
if (HAS3D) { renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setClearColor(0x000000, 0); }
const scene = new THREE.Scene();
const FOV = 18, CAM_D = 40;
const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 100);
camera.position.set(0, 0, CAM_D); camera.lookAt(0, 0, 0);
const halfH = CAM_D * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
let VW = innerWidth, VH = innerHeight, halfW = halfH, ppu = 1;
scene.add(new THREE.HemisphereLight(0xffffff, 0xc4ccd8, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.1); sun.position.set(6, 10, 20); scene.add(sun);

const P = {
  yellow: 0xf7c948, cream: 0xfff1d2, teal: 0x1fb3bd, teal2: 0x0f7c86, coral: 0xff7a5c, coral2: 0xe55e44,
  pink: 0xff9db3, white: 0xfdfdfb, ink: 0x1b2232, graphite: 0x46506a, pencil: 0xffd25e, wood: 0xf1c592,
  lead: 0x2a2f3a, mint: 0x2fc48d, amber: 0xf2a83b, red: 0xe8574a, idle: 0xb9c2d0, bright: 0xffe45c
};
const ramp = new THREE.DataTexture(new Uint8Array([150, 212, 255]), 3, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter; ramp.needsUpdate = true;
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: ramp, ...extra });
const olCache = new Map();
function outlineMat(w) {
  const key = w.toFixed(3);
  if (!olCache.has(key)) {
    const m = new THREE.MeshBasicMaterial({ color: P.ink, side: THREE.BackSide });
    m.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", `vec3 transformed = position + normal * ${key};`); };
    m.customProgramCacheKey = () => "outline" + key;
    olCache.set(key, m);
  }
  return olCache.get(key);
}
function part(parent, geo, color, o = {}) {
  const mat = o.mat || toon(color, o.emissive ? { emissive: o.emissive, emissiveIntensity: o.ei ?? 0.4 } : {});
  const mesh = new THREE.Mesh(geo, mat);
  if (o.p) mesh.position.set(...o.p);
  if (o.r) mesh.rotation.set(...o.r);
  if (o.s) mesh.scale.set(...o.s);
  if (o.ol !== 0) mesh.add(new THREE.Mesh(geo, outlineMat(o.ol ?? 0.03)));
  parent.add(mesh);
  return mesh;
}
const group = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
const sphere = (r, w = 32, h = 24) => new THREE.SphereGeometry(r, w, h);

/* ================= face screen ================= */
const FW = 512, FH = 256;
const fc = document.createElement("canvas"); fc.width = FW; fc.height = FH;
const fx = fc.getContext("2d");
const ecv = document.createElement("canvas"); ecv.width = FW; ecv.height = FH;
const ex = ecv.getContext("2d");
const faceTex = new THREE.CanvasTexture(fc); faceTex.colorSpace = THREE.SRGBColorSpace; faceTex.anisotropy = 4;
const EYE = "#7cf4f0", PINKGLOW = "#ff8fb8";
const ES = 1.28, EC = [256, 112];
const eyeTransform = c => c.setTransform(ES, 0, 0, ES, EC[0] * (1 - ES), EC[1] * (1 - ES));
function pathRR(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath(); c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function ell(c, x, y, rx, ry) { c.beginPath(); c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2); }
function star(c, cx, cy, r, rot, points = 4, inner = 0.36) {
  c.beginPath();
  for (let i = 0; i < points * 2; i++) { const a = rot + i * Math.PI / points, rr = i % 2 ? r * inner : r; c.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  c.closePath();
}
function heart(c, x, y, s) {
  c.beginPath(); c.moveTo(x, y + 0.9 * s);
  c.bezierCurveTo(x - 1.45 * s, y + 0.05 * s, x - 0.9 * s, y - 1.05 * s, x, y - 0.38 * s);
  c.bezierCurveTo(x + 0.9 * s, y - 1.05 * s, x + 1.45 * s, y + 0.05 * s, x, y + 0.9 * s);
  c.closePath();
}
function capsuleEye(cx, cy, e, side, blinkK, hl, sparkle, t) {
  const w = Math.max(6, e.w), h = Math.max(7, e.h * (1 - blinkK * 0.92));
  ex.save(); ex.fillStyle = EYE;
  pathRR(ex, cx - w / 2, cy - h / 2, w, h, w / 2); ex.fill();
  ex.globalCompositeOperation = "destination-out";
  if (e.lt > 0.002) { ex.save(); ex.translate(cx, cy); ex.rotate(e.tilt * side); ex.fillRect(-w * 1.6, -h * 2.5, w * 3.2, h * 2 + e.lt * h); ex.restore(); }
  if (e.lb > 0.002) { const R = h * 0.95; ell(ex, cx, cy + h / 2 + R - e.lb * h * 1.05, w * 0.95, R); ex.fill(); }
  ex.globalCompositeOperation = "source-atop"; ex.fillStyle = "rgba(255,255,255,.95)";
  ell(ex, cx - w * 0.17, cy - h * 0.2, w * 0.17 * hl, w * 0.17 * hl); ex.fill();
  ell(ex, cx + w * 0.16, cy + h * 0.13, w * 0.07 * hl, w * 0.07 * hl); ex.fill();
  if (sparkle > 0.02) { ex.globalAlpha = sparkle; star(ex, cx + w * 0.1, cy - h * 0.24, w * 0.34, t * 2); ex.fill(); }
  ex.restore();
}
function mouthPath(A, ctrl, B, N, wave, t, back) {
  for (let i = 0; i <= N; i++) {
    const j = back ? N - i : i, s = j / N, u = 1 - s;
    const x = u * u * A[0] + 2 * u * s * ctrl[0] + s * s * B[0];
    const y = u * u * A[1] + 2 * u * s * ctrl[1] + s * s * B[1] + Math.sin(j * 0.9 + t * 6) * 6 * wave * (back ? 0.5 : 1);
    (i || back) ? fx.lineTo(x, y) : fx.moveTo(x, y);
  }
}
function drawMouth(M, open, t, lx) {
  const cx = 256 + M.dx + lx * 8, cy = 190, w = Math.max(5, M.w), c = M.c * 30, o = Math.min(1.25, Math.max(0, M.o + open));
  const A = [cx - w, cy], B = [cx + w, cy], up = [cx, cy + c - o * 14], lo = [cx, cy + c + o * 46];
  const build = () => { fx.beginPath(); mouthPath(A, up, B, 20, M.wave, t, false); if (o > 0.02) { mouthPath(A, lo, B, 20, M.wave, t, true); fx.closePath(); } };
  fx.save(); fx.fillStyle = EYE; fx.strokeStyle = EYE; fx.shadowColor = EYE; fx.shadowBlur = 16; fx.lineCap = "round"; fx.lineJoin = "round"; fx.lineWidth = 10;
  build();
  if (o > 0.02) {
    fx.fill();
    if (M.tongue > 0.02) { fx.save(); fx.clip(); fx.shadowBlur = 0; fx.globalAlpha = M.tongue; fx.fillStyle = "#ff8fb0"; ell(fx, cx, cy + c + o * 20, w * 0.55, Math.max(4, 15 * o)); fx.fill(); fx.restore(); }
    build();
  }
  fx.stroke();
  if (o <= 0.06 && M.tongue > 0.05) { fx.shadowBlur = 0; fx.globalAlpha = M.tongue; fx.fillStyle = "#ff8fb0"; ell(fx, cx + w * 0.45, cy + c * 0.55 + 9, 9, 8); fx.fill(); }
  fx.restore();
}
function drawFace(F, s) {
  const { blinkK, look, talk, t } = s;
  fx.setTransform(1, 0, 0, 1, 0, 0);
  const g = fx.createLinearGradient(0, 0, 0, FH); g.addColorStop(0, "#1c2d4a"); g.addColorStop(1, "#0c1627");
  fx.fillStyle = g; fx.fillRect(0, 0, FW, FH);
  fx.fillStyle = "rgba(255,255,255,.028)"; for (let y = 0; y < FH; y += 6) fx.fillRect(0, y, FW, 2);
  const pf = F.puff;
  fx.fillStyle = `rgba(255,128,165,${clamp(F.blush, 0, 1)})`;
  ell(fx, 106, 170 - pf * 4, 36 * (1 + pf * 0.45), 15 * (1 + pf * 1.1)); fx.fill();
  ell(fx, 406, 170 - pf * 4, 36 * (1 + pf * 0.45), 15 * (1 + pf * 1.1)); fx.fill();
  if (F.lines > 0.02) {
    fx.save(); fx.globalAlpha = F.lines; fx.strokeStyle = "#ffc2d4"; fx.lineWidth = 4; fx.lineCap = "round";
    for (const bx of [106, 406]) for (let i = -1; i <= 1; i++) { fx.beginPath(); fx.moveTo(bx + i * 17 - 6, 160); fx.lineTo(bx + i * 17 + 5, 179); fx.stroke(); }
    fx.restore();
  }
  const lx = look[0] * 15, ly = look[1] * 10;
  ex.setTransform(1, 0, 0, 1, 0, 0); ex.clearRect(0, 0, FW, FH); eyeTransform(ex);
  capsuleEye(184 + lx, 110 + ly + F.L.dy, F.L, 1, blinkK, F.hl, F.g.sparkle, t);
  capsuleEye(328 + lx, 110 + ly + F.R.dy, F.R, -1, blinkK, F.hl, F.g.sparkle, t);
  const glyph = Math.max(F.g.star, F.g.heart, F.g.spiral, F.g.arc);
  fx.save(); fx.shadowColor = EYE; fx.shadowBlur = 18; fx.globalAlpha = Math.max(0, 1 - glyph); fx.drawImage(ecv, 0, 0); fx.restore();
  fx.save(); eyeTransform(fx); fx.lineCap = "round"; fx.lineJoin = "round";
  const Lp = [184 + lx, 110 + ly], Rp = [328 + lx, 110 + ly];
  if (F.g.star > 0.01) { fx.globalAlpha = F.g.star; fx.fillStyle = EYE; fx.shadowColor = EYE; fx.shadowBlur = 16; star(fx, Lp[0], Lp[1], 42, t * 1.6); fx.fill(); star(fx, Rp[0], Rp[1], 42, -t * 1.6); fx.fill(); }
  if (F.g.heart > 0.01) { const hs = 30 * (1 + Math.sin(t * 8) * 0.08); fx.globalAlpha = F.g.heart; fx.fillStyle = PINKGLOW; fx.shadowColor = PINKGLOW; fx.shadowBlur = 18; heart(fx, Lp[0], Lp[1], hs); fx.fill(); heart(fx, Rp[0], Rp[1], hs); fx.fill(); }
  if (F.g.spiral > 0.01) {
    fx.globalAlpha = F.g.spiral; fx.strokeStyle = EYE; fx.shadowColor = EYE; fx.shadowBlur = 14; fx.lineWidth = 7;
    for (const [px, py, dir] of [[Lp[0], Lp[1], 1], [Rp[0], Rp[1], -1]]) {
      fx.beginPath();
      for (let a = 0; a < Math.PI * 4.2; a += 0.2) { const r = 2 + a * 3.1, ang = a * dir + t * 5 * dir; fx.lineTo(px + Math.cos(ang) * r, py + Math.sin(ang) * r); }
      fx.stroke();
    }
  }
  if (F.g.arc > 0.01) {
    fx.globalAlpha = F.g.arc; fx.strokeStyle = EYE; fx.shadowColor = EYE; fx.shadowBlur = 16; fx.lineWidth = 15;
    for (const p of [Lp, Rp]) { fx.beginPath(); fx.arc(p[0], p[1] + 18, 30, Math.PI * 1.13, Math.PI * 1.87); fx.stroke(); }
  }
  if (F.g.tear > 0.01) {
    fx.globalAlpha = F.g.tear; fx.fillStyle = "#a8ecff"; fx.shadowColor = "#a8ecff"; fx.shadowBlur = 10;
    for (const [x, dir] of [[Lp[0] - 40, -1], [Rp[0] + 40, 1]]) {
      const ty = Lp[1] + 14 + ((t * 1.6 + (dir > 0 ? 0.5 : 0)) % 1) * 26;
      fx.beginPath(); fx.moveTo(x, ty - 12); fx.quadraticCurveTo(x + 9 * dir, ty + 2, x + 6 * dir, ty + 7); fx.arc(x, ty + 6, 7, 0.2, Math.PI - 0.2); fx.closePath(); fx.fill();
    }
  }
  if (F.brow.on > 0.01) {
    fx.globalAlpha = Math.min(1, F.brow.on); fx.strokeStyle = EYE; fx.shadowColor = EYE; fx.shadowBlur = 12; fx.lineWidth = 9;
    for (const [p, b] of [[Lp, F.brow.L], [Rp, F.brow.R]]) { fx.save(); fx.translate(p[0], p[1] + b[0]); fx.rotate(b[1]); fx.beginPath(); fx.moveTo(-21, 0); fx.lineTo(21, 0); fx.stroke(); fx.restore(); }
  }
  fx.restore();
  drawMouth(F.mouth, talk, t, look[0]);
  fx.save(); fx.shadowColor = EYE; fx.shadowBlur = 10;
  if (F.g.sweat > 0.01) {
    const sy = 40 + Math.sin(t * 3) * 3; fx.globalAlpha = F.g.sweat; fx.fillStyle = "#a8ecff";
    fx.beginPath(); fx.moveTo(446, sy); fx.quadraticCurveTo(464, sy + 28, 458, sy + 40); fx.arc(446, sy + 38, 12, 0.1, Math.PI - 0.1); fx.quadraticCurveTo(430, sy + 28, 446, sy); fx.fill();
  }
  if (F.g.zzz > 0.01) {
    fx.fillStyle = EYE; fx.font = "800 30px 'JetBrains Mono', monospace";
    for (let i = 0; i < 3; i++) { const p = (t * 0.45 + i / 3) % 1; fx.globalAlpha = Math.sin(p * Math.PI) * F.g.zzz; fx.fillText("z", 392 + p * 60 + i * 6, 96 - p * 70); }
  }
  fx.restore();
  const gl = fx.createLinearGradient(0, 0, FW * 0.55, FH);
  gl.addColorStop(0, "rgba(255,255,255,.17)"); gl.addColorStop(0.32, "rgba(255,255,255,.05)"); gl.addColorStop(0.33, "rgba(255,255,255,0)");
  fx.fillStyle = gl; fx.fillRect(0, 0, FW, FH);
  faceTex.needsUpdate = true;
}

/* ================= notepad page ================= */
const pc = document.createElement("canvas"); pc.width = 210; pc.height = 270;
const px = pc.getContext("2d");
const padTex = new THREE.CanvasTexture(pc); padTex.colorSpace = THREE.SRGBColorSpace; padTex.anisotropy = 4;
let padNotes = (opts.notes || []).slice();
function drawPad() {
  px.fillStyle = "#fffdf6"; px.fillRect(0, 0, 210, 270);
  px.strokeStyle = "rgba(60,120,200,.25)"; px.lineWidth = 1.5;
  for (let y = 58; y < 270; y += 26) { px.beginPath(); px.moveTo(0, y); px.lineTo(210, y); px.stroke(); }
  px.strokeStyle = "rgba(232,87,74,.45)"; px.beginPath(); px.moveTo(30, 0); px.lineTo(30, 270); px.stroke();
  px.fillStyle = "#1b2232"; px.font = "600 25px Caveat, 'Segoe Print', cursive"; px.fillText("catatan bobo", 40, 40);
  let y = 78;
  for (const n of padNotes.slice(-7)) { px.fillStyle = "#1f9d55"; px.fillText("✓", 38, y); px.fillStyle = "#1b2232"; px.fillText(n, 60, y); y += 26; }
  padTex.needsUpdate = true;
}

/* ================= Bobo, built from primitives ================= */
const bobo = group(scene);
const squash = group(bobo);
for (const sx of [-1, 1]) {
  part(squash, new THREE.CapsuleGeometry(0.15, 0.16, 6, 16), P.cream, { p: [sx * 0.24, 0.32, 0] });
  part(squash, sphere(0.21, 24, 16), P.teal2, { p: [sx * 0.26, 0.11, 0.07], s: [1, 0.62, 1.3] });
}
const torso = group(squash, 0, 0.45, 0);
part(torso, sphere(0.58), P.cream, { p: [0, 0.42, 0], s: [1, 0.95, 0.9] });
part(torso, new THREE.TorusGeometry(0.3, 0.075, 12, 36), P.teal, { p: [0, 0.92, 0], r: [Math.PI / 2, 0, 0] });
part(torso, new RoundedBoxGeometry(0.82, 0.8, 0.36, 4, 0.14), P.coral, { p: [0, 0.48, -0.5] });
part(torso, new RoundedBoxGeometry(0.56, 0.34, 0.14, 3, 0.06), P.coral2, { p: [0, 0.32, -0.72], ol: 0.02 });
for (const sx of [-1, 1]) part(torso, new THREE.CapsuleGeometry(0.05, 0.42, 4, 10), P.coral, { p: [sx * 0.31, 0.5, 0.42], r: [-0.32, 0, sx * 0.08], ol: 0.018 });
part(torso, new THREE.TorusGeometry(0.2, 0.022, 8, 28, Math.PI), P.teal2, { p: [0, 0.86, 0.43], r: [-0.42, 0, Math.PI], ol: 0.012 });
part(torso, new RoundedBoxGeometry(0.26, 0.32, 0.035, 2, 0.035), P.white, { p: [0, 0.54, 0.535], r: [-0.12, 0, 0], ol: 0.016 });
part(torso, new RoundedBoxGeometry(0.1, 0.11, 0.02, 2, 0.02), P.teal, { p: [-0.05, 0.58, 0.555], r: [-0.12, 0, 0], ol: 0 });
part(torso, new RoundedBoxGeometry(0.2, 0.035, 0.02, 2, 0.012), P.idle, { p: [0, 0.47, 0.555], r: [-0.12, 0, 0], ol: 0 });
const arms = {};
for (const [key, sx] of [["L", -1], ["R", 1]]) {
  const sh = group(torso, sx * 0.5, 0.72, 0.02);
  part(sh, new THREE.CapsuleGeometry(0.11, 0.24, 6, 14), P.cream, { p: [0, -0.2, 0] });
  part(sh, new THREE.TorusGeometry(0.105, 0.035, 8, 20), P.teal, { p: [0, -0.34, 0], r: [Math.PI / 2, 0, 0], ol: 0.015 });
  const hand = group(sh, 0, -0.45, 0);
  part(hand, sphere(0.16, 20, 14), P.yellow);
  arms[key] = { sh, hand };
}
const neck = group(torso, 0, 0.98, 0);
const headPivot = group(neck);
headPivot.rotation.order = "YXZ";
const head = part(headPivot, sphere(1, 48, 32), P.yellow, { p: [0, 0.92, 0], s: [1.16, 0.98, 1.02] });
const VWd = 1.95, VHd = 1.06, VC = Math.PI / 2 + 0.08;
part(head, new THREE.SphereGeometry(1.008, 48, 20, Math.PI / 2 - (VWd + 0.13) / 2, VWd + 0.13, VC - (VHd + 0.13) / 2, VHd + 0.13), 0, { mat: new THREE.MeshBasicMaterial({ color: P.ink }), ol: 0 });
part(head, new THREE.SphereGeometry(1.017, 48, 20, Math.PI / 2 - VWd / 2, VWd, VC - VHd / 2, VHd), 0, { mat: new THREE.MeshBasicMaterial({ map: faceTex, toneMapped: false }), ol: 0 });
for (const sx of [-1, 1]) {
  part(headPivot, sphere(0.3, 24, 16), P.teal, { p: [sx * 1.12, 0.92, 0], s: [0.42, 1, 1] });
  part(headPivot, sphere(0.17, 20, 12), P.cream, { p: [sx * 1.22, 0.92, 0], s: [0.4, 1, 1], ol: 0.02 });
}
part(headPivot, new THREE.TorusGeometry(0.11, 0.04, 8, 18, Math.PI * 1.4), P.yellow, { p: [-0.32, 1.86, 0.12], r: [0, 0, 0.9], ol: 0.018 });
const antBase = group(headPivot, 0.12, 1.86, 0);
part(antBase, sphere(0.11, 16, 12), P.teal2, { s: [1, 0.6, 1] });
const antPivot = group(antBase, 0, 0.02, 0);
part(antPivot, new THREE.CylinderGeometry(0.03, 0.035, 0.42, 10), P.graphite, { p: [0, 0.22, 0], ol: 0.015 });
const bulb = part(antPivot, sphere(0.13, 20, 14), P.teal, { p: [0, 0.48, 0], emissive: P.teal, ei: 0.35 });
const pad = group(torso);
part(pad, new RoundedBoxGeometry(0.5, 0.64, 0.05, 2, 0.03), P.coral, { ol: 0.02 });
part(pad, new THREE.PlaneGeometry(0.43, 0.55), 0, { p: [0, -0.02, 0.027], mat: new THREE.MeshBasicMaterial({ map: padTex }), ol: 0 });
for (let i = 0; i < 5; i++) part(pad, new THREE.TorusGeometry(0.034, 0.011, 6, 14), P.graphite, { p: [-0.16 + i * 0.08, 0.31, 0], r: [0, Math.PI / 2, 0], ol: 0 });
const pencil = group(torso);
part(pencil, new THREE.CylinderGeometry(0.04, 0.04, 0.36, 12), P.pencil, { ol: 0.012 });
part(pencil, new THREE.ConeGeometry(0.04, 0.1, 12), P.wood, { p: [0, -0.23, 0], r: [Math.PI, 0, 0], ol: 0.012 });
part(pencil, new THREE.ConeGeometry(0.016, 0.035, 8), P.lead, { p: [0, -0.275, 0], r: [Math.PI, 0, 0], ol: 0 });
part(pencil, new THREE.CylinderGeometry(0.043, 0.043, 0.04, 12), P.graphite, { p: [0, 0.2, 0], ol: 0.012 });
part(pencil, new THREE.CylinderGeometry(0.042, 0.042, 0.07, 12), P.pink, { p: [0, 0.25, 0], ol: 0.012 });
// contact shadow facing the camera, kept on the ground while hopping
const scv = document.createElement("canvas"); scv.width = scv.height = 128;
{ const g = scv.getContext("2d"), r = g.createRadialGradient(64, 64, 2, 64, 64, 64); r.addColorStop(0, "rgba(20,28,45,.32)"); r.addColorStop(1, "rgba(20,28,45,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); }
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(scv), transparent: true, depthWrite: false }));
shadow.position.set(0, 0.02, -0.4); bobo.add(shadow);
// dizzy stars
const ring = group(headPivot, 0, 2.0, 0);
const ringStars = [0, 1, 2].map(i => {
  const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.11), toon(P.bright, { emissive: P.bright, emissiveIntensity: 0.4 }));
  m.add(new THREE.Mesh(m.geometry, outlineMat(0.02)));
  const a = i / 3 * Math.PI * 2; m.position.set(Math.cos(a) * 0.85, 0, Math.sin(a) * 0.85); ring.add(m); return m;
});
ring.visible = false;
// emote icon
const emC = document.createElement("canvas"); emC.width = emC.height = 256;
const em = emC.getContext("2d");
const emTex = new THREE.CanvasTexture(emC); emTex.colorSpace = THREE.SRGBColorSpace;
const emote = new THREE.Sprite(new THREE.SpriteMaterial({ map: emTex, transparent: true, depthWrite: false }));
emote.position.set(0.72, 2.2, 0.35); emote.scale.setScalar(0.001); emote.visible = false; headPivot.add(emote);
function drawEmote(kind) {
  const INK = "#1b2232";
  em.clearRect(0, 0, 256, 256); em.lineJoin = "round"; em.lineCap = "round"; em.textAlign = "center"; em.textBaseline = "middle";
  const text = (s, size, fill, rot = 0) => { em.save(); em.translate(128, 132); em.rotate(rot); em.font = `800 ${size}px 'Bricolage Grotesque', system-ui, sans-serif`; em.lineWidth = 18; em.strokeStyle = INK; em.strokeText(s, 0, 0); em.fillStyle = fill; em.fillText(s, 0, 0); em.restore(); };
  switch (kind) {
    case "!": text("!", 200, "#ff7a5c"); break;
    case "?": text("?", 190, "#1fb3bd"); break;
    case "zz": text("Zz", 130, "#a8ecff", -0.12); break;
    case "haha": text("haha", 92, "#f7c948", -0.16); break;
    case "dots":
      em.lineWidth = 10; em.strokeStyle = INK; em.fillStyle = "#ffffff";
      pathRR(em, 30, 62, 196, 112, 56); em.fill(); em.stroke();
      ell(em, 50, 198, 15, 15); em.fill(); em.stroke(); ell(em, 26, 228, 9, 9); em.fill(); em.stroke();
      em.fillStyle = INK; for (const x of [84, 128, 172]) { ell(em, x, 118, 13, 13); em.fill(); }
      break;
    case "heart": em.lineWidth = 12; em.strokeStyle = INK; em.fillStyle = "#ff6b8f"; heart(em, 128, 132, 72); em.fill(); em.stroke(); em.fillStyle = "rgba(255,255,255,.75)"; ell(em, 98, 100, 14, 10); em.fill(); break;
    case "anger":
      for (const [w, col] of [[30, INK], [16, "#e8574a"]]) {
        em.lineWidth = w; em.strokeStyle = col;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const a = Math.atan2(-sy, -sx); em.beginPath(); em.arc(128 + sx * 64, 128 + sy * 64, 48, a - 0.72, a + 0.72); em.stroke(); }
      }
      break;
    case "bulb":
      em.lineWidth = 12; em.strokeStyle = INK;
      for (let i = 0; i < 7; i++) { const a = -Math.PI + 0.25 + i * (Math.PI - 0.5) / 6; em.beginPath(); em.moveTo(128 + Math.cos(a) * 92, 108 + Math.sin(a) * 92); em.lineTo(128 + Math.cos(a) * 118, 108 + Math.sin(a) * 118); em.stroke(); }
      em.fillStyle = "#ffe45c"; ell(em, 128, 108, 60, 60); em.fill(); em.stroke();
      em.fillStyle = "#b9c2d0"; pathRR(em, 98, 162, 60, 46, 10); em.fill(); em.stroke();
      em.fillStyle = "rgba(255,255,255,.8)"; ell(em, 106, 88, 14, 20); em.fill();
      break;
    case "spark":
      em.lineWidth = 12; em.strokeStyle = INK; em.fillStyle = "#ffe45c";
      star(em, 118, 132, 92, -Math.PI / 2, 4, 0.34); em.fill(); em.stroke();
      em.fillStyle = "#7cf4f0"; star(em, 200, 62, 38, -Math.PI / 2, 4, 0.34); em.fill(); em.stroke();
      break;
  }
  emTex.needsUpdate = true;
}
// sparkles + the concept "courier"
const sparkGeo = new THREE.OctahedronGeometry(0.07);
const sparks = Array.from({ length: 28 }, (_, i) => {
  const m = new THREE.Mesh(sparkGeo, toon([P.yellow, P.mint, P.coral, P.teal][i % 4], { emissive: [P.yellow, P.mint, P.coral, P.teal][i % 4], emissiveIntensity: 0.5 }));
  m.visible = false; scene.add(m); return { m, v: new THREE.Vector3(), life: 0, s: 1 };
});
function burst(pos, n = 10, scale = 1) {
  let k = 0;
  for (const s of sparks) {
    if (s.life > 0 || k >= n) continue;
    s.m.position.copy(pos); s.v.set((Math.random() - 0.5) * 3.4, 1.6 + Math.random() * 2.2, (Math.random() - 0.5) * 1.5).multiplyScalar(scale);
    s.life = 1; s.s = scale; s.m.visible = true; k++;
  }
}
const courier = new THREE.Mesh(new THREE.OctahedronGeometry(0.14), toon(P.mint, { emissive: P.mint, emissiveIntensity: 0.6 }));
courier.add(new THREE.Mesh(courier.geometry, outlineMat(0.025)));
courier.visible = false; scene.add(courier);

/* ================= expressions ================= */
const FACE_DEF = {
  L: { w: 50, h: 78, lt: 0, tilt: 0, lb: 0, dy: 0 }, R: { w: 50, h: 78, lt: 0, tilt: 0, lb: 0, dy: 0 },
  look: [0, 0], lock: 0, hl: 1, brow: { on: 0, L: [-62, 0], R: [-62, 0] },
  mouth: { w: 22, c: 0.6, o: 0, wave: 0, tongue: 0, dx: 0 }, blush: 0.42, puff: 0, lines: 0,
  g: { star: 0, heart: 0, spiral: 0, arc: 0, tear: 0, sweat: 0, zzz: 0, sparkle: 0 }
};
const POSE_DEF = { tilt: 0, nod: 0, turn: 0, lean: 0, aL: [0.05, -0.18], aR: [0.05, 0.18] };
const FX_DEF = { nodOsc: 0, wobble: 0, circle: 0, shake: 0, sway: 0, pump: 0, scratch: 0, wave: 0 };
const GROUPS = ["dasar", "saat kamu menjelaskan", "saat bobo belajar", "kepribadian"];
const MOODS = {
  neutral:   { g: 0, label: "netral", cap: "Diam menunggu. Sesekali melirik, memiringkan kepala, atau berkedip dua kali.", line: "Aku siap diajarin!" },
  listening: { g: 0, label: "dengerin", cap: "Muncul saat kamu sedang mengetik penjelasan. Bobo mengangguk pelan.", line: "Oke oke, aku dengerin…",
    face: { L: { w: 54, h: 84 }, R: { w: 54, h: 84 }, brow: { on: 0.8, L: [-62, -0.12], R: [-62, 0.12] }, mouth: { w: 18, c: 0.6 } },
    pose: { tilt: -0.06, nod: 0.06, lean: 0.14, aL: [-0.45, 0.3], aR: [-0.45, -0.3] }, fx: { nodOsc: 0.07 }, bulb: "teal" },
  thinking:  { g: 0, label: "mikir", cap: "Muncul saat Evaluator sedang menilai penjelasanmu.", line: "Hmm, bentar… aku mikir dulu.",
    face: { L: { lt: 0.32, dy: -6 }, R: { lt: 0.32, dy: -6 }, look: [0.6, -0.7], lock: 1, brow: { on: 0.9, L: [-54, 0.08], R: [-66, 0.22] }, mouth: { w: 18, c: -0.1, wave: 0.5, dx: 10 } },
    pose: { tilt: -0.16, nod: -0.14, aL: [-0.55, 0.4], aR: [-2.0, -0.42] }, emote: "dots", bulb: "pulse" },
  sleepy:    { g: 0, label: "ngantuk", cap: "Muncul kalau sesi didiamkan terlalu lama.", line: "Zzz… jelasin lagi dong…",
    face: { L: { lt: 0.86, dy: 8 }, R: { lt: 0.86, dy: 8 }, mouth: { w: 9, c: 0, o: 0.3 }, blush: 0.25, g: { zzz: 1 } },
    pose: { tilt: 0.2, nod: 0.34, lean: 0.06, aL: [0.05, -0.06], aR: [0.05, 0.06] }, emote: "zz", bulb: "idle" },
  curious:   { g: 1, label: "penasaran", cap: "Muncul saat Bobo bertanya balik soal penjelasanmu.", line: "Eh, itu maksudnya gimana?",
    face: { L: { w: 44, h: 66, dy: 4 }, R: { w: 58, h: 90, dy: -4 }, brow: { on: 1, L: [-48, 0], R: [-74, 0.28] }, mouth: { w: 10, c: 0, o: 0.45, dx: 6 } },
    pose: { tilt: 0.22, nod: -0.05, lean: 0.08, aL: [0, -0.2], aR: [-0.7, -0.15] } },
  confused:  { g: 1, label: "bingung", cap: "Muncul saat penjelasanmu belum jelas atau melompat langkah.", line: "Lho? Kok beda sama yang aku tahu?",
    face: { L: { w: 42, h: 60, dy: 6 }, R: { w: 60, h: 92, dy: -6 }, brow: { on: 1, L: [-44, 0.32], R: [-74, 0.3] }, mouth: { w: 26, c: 0, wave: 1 }, g: { sweat: 1 } },
    pose: { tilt: 0.26, lean: -0.03, aL: [0, -0.25], aR: [0.1, 2.5] }, fx: { wobble: 0.06, scratch: 1 }, emote: "?", bulb: "red" },
  suspicious:{ g: 1, label: "curiga", cap: "Muncul saat kamu memberi klaim tanpa alasan. Bobo melirik sambil menyipit.", line: "Hmm… yakin? Kok bisa gitu?",
    face: { L: { lt: 0.52, tilt: 0.22 }, R: { lt: 0.24, tilt: -0.1 }, look: [0.8, 0.05], lock: 0.85, brow: { on: 1, L: [-40, 0.25], R: [-62, -0.05] }, mouth: { w: 16, c: -0.2, dx: 18 }, blush: 0.2 },
    pose: { tilt: -0.1, nod: 0.06, turn: -0.22, lean: -0.05, aL: [-0.55, 0.45], aR: [-1.7, -0.35] }, bulb: "amber" },
  dizzy:     { g: 1, label: "pusing", cap: "Muncul saat penjelasanmu terlalu panjang atau penuh istilah.", line: "Kebanyakan istilah… aku pusing…",
    face: { mouth: { w: 24, c: -0.1, wave: 1, o: 0.15 }, blush: 0.3, g: { spiral: 1 } },
    pose: { aL: [0.1, -0.45], aR: [0.1, 0.45] }, fx: { circle: 0.12 }, ring: true, bulb: "idle" },
  pouty:     { g: 1, label: "ngambek", cap: "Muncul saat kamu menjawab \"pokoknya gitu\" tanpa alasan.", line: "Ih, kasih alasannya dong!",
    face: { L: { lt: 0.4, tilt: 0.35 }, R: { lt: 0.4, tilt: -0.35 }, look: [-0.7, 0], lock: 0.7, brow: { on: 1, L: [-46, 0.4], R: [-46, -0.4] }, mouth: { w: 12, c: -0.5 }, puff: 1, blush: 0.75 },
    pose: { tilt: 0.08, nod: -0.1, turn: 0.42, lean: -0.04, aL: [-1.25, 0.95], aR: [-1.25, -0.95] }, emote: "anger", bulb: "red" },
  surprised: { g: 2, label: "kaget", cap: "Muncul saat penjelasanmu bertentangan dengan keyakinan Bobo.", line: "Hah?! Masa sih?",
    face: { L: { w: 62, h: 96 }, R: { w: 62, h: 96 }, hl: 1.25, brow: { on: 1, L: [-80, -0.1], R: [-80, 0.1] }, mouth: { w: 17, c: 0, o: 0.9 }, blush: 0.3 },
    pose: { nod: -0.12, lean: -0.16, aL: [-0.5, -1.1], aR: [-0.5, 1.1] }, hop: { v: 2.3, n: 1, every: 1 }, kick: 7, emote: "!", bulb: "amber" },
  aha:       { g: 2, label: "aha!", cap: "Muncul saat miskonsepsi Bobo berhasil kamu luruskan.", line: "Ooh! Aku ngerti salahku di mana!",
    face: { L: { w: 58, h: 92 }, R: { w: 58, h: 92 }, brow: { on: 1, L: [-76, -0.12], R: [-76, 0.12] }, mouth: { w: 30, c: 0.9, o: 0.55, tongue: 0.6 }, g: { sparkle: 1 } },
    pose: { tilt: -0.05, nod: -0.18, aL: [0, -0.2], aR: [0, 2.95] }, burst: 10, emote: "bulb", bulb: "bright" },
  happy:     { g: 2, label: "paham", cap: "Muncul saat Evaluator menilai sebuah konsep sudah benar.", line: "Ooh! Aku paham sekarang!",
    face: { mouth: { w: 34, c: 0.8, o: 0.8, tongue: 1 }, blush: 0.85, g: { arc: 1 } },
    pose: { nod: -0.12, aL: [0, -2.55], aR: [0, 2.55] }, fx: { wave: 1 }, hop: { v: 3.4, n: 3, every: 0.62 }, burst: 12, bulb: "mint" },
  embarrassed:{ g: 2, label: "malu", cap: "Muncul setelah Bobo sadar dia tadi salah.", line: "Hehe… ternyata aku keliru ya.",
    face: { L: { w: 46, h: 70, lb: 0.42 }, R: { w: 46, h: 70, lb: 0.42 }, look: [-0.6, 0.35], lock: 0.9, mouth: { w: 14, c: 0.45, wave: 0.6, dx: -8 }, blush: 1, lines: 1, g: { sweat: 0.7 } },
    pose: { tilt: 0.22, nod: 0.16, turn: -0.15, aL: [-0.6, 0.5], aR: [0.35, 2.35] }, fx: { sway: 0.05 }, bulb: "pink" },
  love:      { g: 2, label: "kagum", cap: "Muncul saat penjelasanmu sangat jelas dan lengkap.", line: "Penjelasanmu keren banget!",
    face: { mouth: { w: 24, c: 0.8, o: 0.45, tongue: 0.4 }, blush: 0.9, g: { heart: 1 } },
    pose: { tilt: 0.1, lean: 0.12, aL: [-1.55, 0.55], aR: [-1.55, -0.55] }, fx: { sway: 0.07 }, emote: "heart", bulb: "pink" },
  proud:     { g: 3, label: "sok yakin", cap: "Muncul saat Bobo membela miskonsepsinya. Lucu karena dia justru salah.", line: "Gampang! Aku pasti benar!",
    face: { mouth: { w: 30, c: 0.75, o: 0.18 }, blush: 0.6, g: { star: 1 } },
    pose: { tilt: 0.08, nod: -0.2, lean: -0.12, aL: [0.35, -0.6], aR: [0.35, 0.6] }, bulb: "amber" },
  excited:   { g: 3, label: "semangat", cap: "Muncul di awal sesi atau saat topik baru dimulai.", line: "Siap belajar! Ayo mulai!",
    face: { L: { w: 58, h: 90 }, R: { w: 58, h: 90 }, brow: { on: 0.8, L: [-74, -0.1], R: [-74, 0.1] }, mouth: { w: 30, c: 0.9, o: 0.65, tongue: 0.5 }, blush: 0.7, g: { sparkle: 1 } },
    pose: { lean: 0.05, aL: [-0.3, -0.7], aR: [-0.5, 1.0] }, fx: { pump: 1 }, hop: { v: 2.5, n: 3, every: 0.72 }, burst: 8, emote: "spark", bulb: "mint" },
  laughing:  { g: 3, label: "ketawa", cap: "Muncul saat kamu memakai contoh yang lucu.", line: "Hahaha! Contohnya lucu banget!",
    face: { mouth: { w: 44, c: 0.9, o: 1.2, tongue: 1 }, blush: 0.95, g: { arc: 1, tear: 1 } },
    pose: { tilt: 0.05, nod: -0.2, aL: [-0.6, 0.45], aR: [-0.6, -0.45] }, fx: { shake: 1 }, emote: "haha", bulb: "mint" },
  write:     { g: -1, label: "menulis",
    face: { L: { lt: 0.36, dy: 16 }, R: { lt: 0.36, dy: 16 }, look: [-0.3, 0.6], lock: 1, mouth: { w: 16, c: 0.5, tongue: 0.8 } },
    pose: { tilt: 0.05, nod: 0.18, lean: 0.1, aL: [-1.2, 0.5], aR: [-1.15, -0.55] }, bulb: "pulse" },
  fly:       { g: -1, label: "terbang",
    face: { L: { w: 56, h: 88 }, R: { w: 56, h: 88 }, mouth: { w: 22, c: 0.8, o: 0.5, tongue: 0.3 }, blush: 0.7, g: { sparkle: 0.6 } },
    pose: { nod: -0.1, lean: 0.22, aL: [0, -2.7], aR: [0, 2.7] }, bulb: "mint" },
  point:     { g: -1, label: "menunjuk",
    face: { L: { w: 54, h: 84 }, R: { w: 54, h: 84 }, look: [0.85, 0.1], lock: 0.85, brow: { on: 0.8, L: [-66, -0.1], R: [-66, 0.1] }, mouth: { w: 20, c: 0.7 } },
    pose: { tilt: 0.08, turn: 0.3, aR: [-0.25, 1.42] }, bulb: "teal" }
};
for (const m of Object.values(MOODS)) { m.F = merge(FACE_DEF, m.face); m.Pz = merge(POSE_DEF, m.pose); m.X = merge(FX_DEF, m.fx); }
const BULB = { teal: P.teal, pulse: P.teal, red: P.red, amber: P.amber, mint: P.mint, pink: P.pink, idle: P.idle, bright: P.bright };

/* ================= rig state ================= */
const F = clone(MOODS.neutral.F);
const amp = clone(FX_DEF);
const S = {
  tilt: new Spring(0, 90, 0.55), nod: new Spring(0, 90, 0.55), turn: new Spring(0, 70, 0.7), lean: new Spring(0, 80, 0.6),
  aLx: new Spring(0.05, 110, 0.5), aLz: new Spring(-0.18, 110, 0.5), aRx: new Spring(0.05, 110, 0.5), aRz: new Spring(0.18, 110, 0.5),
  body: new Spring(0, 40, 0.8), padK: new Spring(0, 120, 0.8)
};
const SQ = new Spring(1, 260, 0.36), EMS = new Spring(0, 220, 0.42);
const PX = new Spring(0, 55, 0.8), PY = new Spring(0, 55, 0.8), PS = new Spring(1, 50, 0.85);
let emoteKind = null, emoteWant = null, ringAmp = 0;
let hopY = 0, vy = 0, antic = 0, hopsLeft = 0, hopTimer = 0, hopV = 3, hopEvery = 0.6;
let writing = 0, breathe = 0;
const bulbCol = new THREE.Color(P.teal), bulbTarget = new THREE.Color(P.teal);
const qIdlePad = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.85, 0.08));
const qWritePad = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55, 0.15, 0.05));
const offIdlePad = new THREE.Vector3(-0.1, 0.04, 0.13), offWritePad = new THREE.Vector3(0.27, -0.1, 0.28);
const dirIdlePen = new THREE.Vector3(0.12, -0.55, 0.82).normalize(), dirWritePen = new THREE.Vector3(-0.78, -0.4, 0.48).normalize();
const DOWN = new THREE.Vector3(0, -1, 0);
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();

function applyRig(t, hl, lock) {
  const tilt = S.tilt.x + Math.sin(t * 4.5) * amp.wobble + Math.sin(t * 3.2) * amp.circle;
  const nod = S.nod.x + Math.sin(t * 4) * amp.nodOsc + Math.cos(t * 3.2) * amp.circle * 0.7 + Math.sin(t * 14) * amp.shake * 0.05 - hl[1] * 0.14 * (1 - lock * 0.7);
  const turn = S.turn.x + hl[0] * 0.38 * (1 - lock * 0.7) + Math.sin(t * 2.2) * amp.sway * 0.6;
  headPivot.rotation.set(nod, turn, tilt);
  torso.rotation.x = S.lean.x;
  bobo.rotation.y = S.body.x;
  let aLx = S.aLx.x, aLz = S.aLz.x, aRx = S.aRx.x, aRz = S.aRz.x;
  aRz += Math.sin(t * 14) * 0.12 * amp.scratch; aRx += Math.sin(t * 14 + 1) * 0.1 * amp.scratch;
  aRz += (Math.sin(t * 9) * 0.5 + 0.15) * amp.pump; aRx -= Math.max(0, Math.sin(t * 9)) * 0.4 * amp.pump; aLz -= Math.max(0, Math.sin(t * 9 + Math.PI)) * 0.35 * amp.pump;
  aLz += Math.sin(t * 9) * 0.15 * amp.wave; aRz -= Math.sin(t * 9) * 0.15 * amp.wave;
  aLz += Math.sin(t * 16) * 0.06 * amp.shake; aRz -= Math.sin(t * 16) * 0.06 * amp.shake;
  if (writing > 0) { aRz += Math.sin(t * 22) * 0.08; aRx += Math.sin(t * 11) * 0.06; }
  arms.L.sh.rotation.set(aLx, 0, aLz); arms.R.sh.rotation.set(aRx, 0, aRz);
  const sq = SQ.x, side = 1 / Math.sqrt(Math.max(0.5, sq));
  squash.scale.set(side - breathe * 0.4, sq + breathe, side - breathe * 0.4);
  squash.rotation.z = Math.sin(t * 1.1) * 0.025 + Math.sin(t * 2.2) * amp.sway + Math.sin(t * 3.2) * amp.circle * 0.3 + clamp(-PX.v * 0.00012, -0.25, 0.25);
  const padK = clamp(S.padK.x, 0, 1);
  bobo.updateMatrixWorld(true);
  arms.L.hand.getWorldPosition(vA); torso.worldToLocal(vA);
  pad.position.copy(vA).add(vB.copy(offIdlePad).lerp(offWritePad, padK));
  pad.quaternion.copy(qIdlePad).slerp(qWritePad, padK);
  arms.R.hand.getWorldPosition(vA); torso.worldToLocal(vA);
  vB.copy(dirIdlePen).lerp(dirWritePen, padK).normalize();
  pencil.quaternion.setFromUnitVectors(DOWN, vB);
  pencil.position.copy(vA).addScaledVector(vB, 0.1);
  shadow.position.y = 0.02 - hopY;
  const shd = 1 - Math.min(hopY, 0.5) * 0.9; shadow.scale.set(shd, shd, 1); shadow.material.opacity = shd;
}


/* ================= app: one Bobo standing in a canvas ================= */
if (!HAS3D) return null;

const BOBO_H = 3.95, BOBO_W = 2.7;
let fill = opts.fill ?? 0.8, lift = opts.lift ?? 0.05, turnBase = opts.turn ?? 0.25, crop = !!opts.crop;
const antVel = new THREE.Vector2(), antAng = new THREE.Vector2(), lastBulb = new THREE.Vector3();
const eyeLook = [0, 0], headLook = [0, 0];
let glance = [0, 0], glanceT = 0, idleNext = 2;
let blinkP = 0, nextBlink = 2, doubleBlink = 0;
const pointer = { x: -1e4, y: -1e4 };
let pointerIdle = 99, idleT = 0, sleeping = false;
let base = MOODS[opts.mood] ? opts.mood : "neutral", temp = null, busy = false, typing = false;
let talkQ = null, talkOpen = 0, mouthTarget = 0, talkT = 0;
let flight = null, lastMood = null, trailT = 0;
const queue = [];
let clock = 0, last = performance.now(), raf = 0, visible = true;
const IDLE_OK = new Set(["neutral", "listening", "curious", "proud", "excited", "love"]);

const toWorldX = sx => (sx / VW * 2 - 1) * halfW;
const toWorldY = sy => -(sy / VH * 2 - 1) * halfH;
function toScreen(v) { vC.copy(v).project(camera); return [(vC.x * 0.5 + 0.5) * VW, (-vC.y * 0.5 + 0.5) * VH]; }

function onMood(key) {
  if (key === lastMood) return;
  lastMood = key;
  const M = MOODS[key];
  if (M.hop && !reduce) { hopsLeft = M.hop.n; hopV = M.hop.v; hopEvery = M.hop.every; hopTimer = 0.02; } else hopsLeft = 0;
  if (M.burst && !reduce) { head.getWorldPosition(vA); burst(vA, M.burst, PS.x); }
  if (M.kick) antVel.x -= M.kick;
  emoteWant = M.emote || null;
  opts.onMood?.(key, MOOD_LABEL[key] || key);
}

function resize() {
  const r = canvas.getBoundingClientRect();
  VW = Math.max(1, r.width); VH = Math.max(1, r.height);
  renderer.setSize(VW, VH, false);
  camera.aspect = VW / VH; camera.updateProjectionMatrix();
  halfW = halfH * camera.aspect; ppu = VH / (2 * halfH);
}
const ro = new ResizeObserver(resize); ro.observe(canvas); resize();
const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(canvas);

function wake() { idleT = 0; if (sleeping) { sleeping = false; temp = { key: "surprised", until: performance.now() / 1000 + 1.2 }; } }
function onPointer(e) {
  const r = canvas.getBoundingClientRect();
  pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; pointerIdle = 0;
}
function onPoke() {
  wake();
  const pick = ["laughing", "surprised", "love", "curious", "excited"][Math.floor(Math.random() * 5)];
  temp = { key: pick, until: performance.now() / 1000 + 1.8 };
}
addEventListener("pointermove", onPointer, { passive: true });
canvas.addEventListener("click", onPoke);

const trunc = s => (s.length > 15 ? s.slice(0, 14) + "…" : s);
function startFlight(item) {
  const c = canvas.getBoundingClientRect(), r = item.el.getBoundingClientRect();
  const from = new THREE.Vector3(toWorldX(r.left + r.width / 2 - c.left), toWorldY(r.top + r.height / 2 - c.top), 0.6);
  flight = { t: 0, from, done: item.done };
  courier.visible = true;
}
function learn(label, el) {
  const done = () => { padNotes.push(trunc(label)); drawPad(); writing = 1.7; };
  if (!el || reduce) { done(); return; }
  const item = { el, done };
  if (flight) queue.push(item); else startFlight(item);
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  const dt = Math.min(Math.max(ts - last, 0) / 1000, 0.05); last = ts;
  if (document.hidden || !visible) return;
  clock += dt; const t = clock;
  pointerIdle += dt; idleT += dt;
  if (opts.sleepAfter && idleT > opts.sleepAfter && !sleeping && !busy && !typing && writing <= 0 && !flight) sleeping = true;

  // the concept "courier" flying into the notebook
  if (flight) {
    flight.t += dt / 0.9;
    pad.getWorldPosition(vB);
    const k = Math.min(flight.t, 1), e = k * k * (3 - 2 * k);
    const mid = vA.copy(flight.from).lerp(vB, 0.5).add(vC.set(0, 1.4 * PS.x, 0.6));
    courier.position.set(0, 0, 0).addScaledVector(flight.from, (1 - e) ** 2).addScaledVector(mid, 2 * (1 - e) * e).addScaledVector(vB, e * e);
    courier.rotation.y += dt * 8; courier.scale.setScalar(PS.x * (1.3 - k * 0.6));
    if (flight.t >= 1) {
      courier.visible = false; burst(vB, 6, PS.x);
      const f = flight; flight = null; f.done();
      if (queue.length) startFlight(queue.shift());
    }
  }
  if (writing > 0) writing -= dt;

  const now = performance.now() / 1000;
  if (temp && now > temp.until) temp = null;
  const key = writing > 0 ? "write" : flight ? "thinking" : temp ? temp.key : busy ? "thinking" : typing ? "listening" : sleeping ? "sleepy" : base;
  onMood(key);
  const M = MOODS[key];
  mixObj(F, M.F, ease(dt, 9));
  for (const k in amp) amp[k] += (M.X[k] - amp[k]) * ease(dt, 4);

  // gaze: the pointer, idle glances, or the expression's own direction
  headPivot.localToWorld(vA.set(0, 0.92, 0));
  const [hx, hy] = toScreen(vA);
  if (pointerIdle > 2.5 && IDLE_OK.has(key) && writing <= 0) {
    idleNext -= dt;
    if (idleNext <= 0) {
      idleNext = 2.2 + Math.random() * 3; const r = Math.random();
      if (r < 0.5) { glance = [(Math.random() * 2 - 1) * 0.85, (Math.random() * 2 - 1) * 0.5]; glanceT = 1 + Math.random() * 1.2; }
      else if (r < 0.75) S.tilt.v += (Math.random() < 0.5 ? -1 : 1) * 1.8;
      else if (r < 0.9) antVel.y += (Math.random() - 0.5) * 10;
      else { blinkP = 1; doubleBlink = 0.22; }
    }
  }
  glanceT -= dt;
  const want = pointerIdle < 2.5 ? [clamp((pointer.x - hx) / 380, -1, 1), clamp(-(pointer.y - hy) / 380, -1, 1)] : glanceT > 0 ? glance : [0, 0];
  const se = ease(dt, 16), sh = ease(dt, 5);
  eyeLook[0] += (want[0] - eyeLook[0]) * se; eyeLook[1] += (want[1] - eyeLook[1]) * se;
  headLook[0] += (want[0] - headLook[0]) * sh; headLook[1] += (want[1] - headLook[1]) * sh;
  const lock = clamp(F.lock, 0, 1);
  const look = [eyeLook[0] * (1 - lock) + F.look[0] * lock, -eyeLook[1] * (1 - lock) + F.look[1] * lock];

  const Pz = M.Pz;
  S.tilt.to(Pz.tilt, dt); S.nod.to(Pz.nod, dt); S.turn.to(Pz.turn + (writing > 0 ? -0.15 : 0), dt); S.lean.to(Pz.lean, dt);
  S.body.to(turnBase + headLook[0] * 0.18 + Pz.turn * 0.25, dt);
  S.aLx.to(Pz.aL[0], dt); S.aLz.to(Pz.aL[1], dt); S.aRx.to(Pz.aR[0], dt); S.aRz.to(Pz.aR[1], dt);
  S.padK.to(writing > 0 ? 1 : 0, dt);

  // hop with anticipation, squash on landing
  if (hopsLeft > 0 && hopY <= 0 && vy <= 0 && antic <= 0) { hopTimer -= dt; if (hopTimer <= 0) antic = 0.09; }
  if (antic > 0) { antic -= dt; if (antic <= 0) { vy = hopV; hopsLeft--; hopTimer = hopEvery; } }
  if (hopY > 0 || vy > 0) { vy -= 18 * dt; hopY += vy * dt; if (hopY <= 0) { hopY = 0; if (vy < -1) SQ.v -= Math.min(4.5, -vy * 0.9); vy = 0; } }
  breathe = Math.sin(t * (key === "sleepy" ? 1.4 : 2.2)) * (key === "sleepy" ? 0.025 : 0.014);
  SQ.to(1 + (hopY > 0 ? clamp(vy * 0.03, -0.06, 0.1) : 0) - (antic > 0 ? 0.14 : 0) + Math.sin(t * 28) * 0.035 * amp.shake, dt);

  // stand at the bottom centre, as tall as the canvas allows
  const byH = fill * 2 * halfH / BOBO_H; // crop: a close-up that may cut off his feet or sides
  const sc = Math.max(0.05, crop ? byH : Math.min(byH, 0.92 * 2 * halfW / BOBO_W));
  PS.x = sc;
  bobo.scale.setScalar(sc);
  bobo.position.set((opts.x || 0) * halfW, -halfH + lift * 2 * halfH + hopY * sc, 0);
  applyRig(t, headLook, lock);

  // antenna spring, bulb, emote, dizzy ring
  bulb.getWorldPosition(vA);
  const vel = vB.copy(vA).sub(lastBulb).divideScalar(Math.max(dt, 1e-3) * sc); lastBulb.copy(vA);
  const subN = Math.max(1, Math.ceil(dt * 120)), hS = dt / subN;
  for (let i = 0; i < subN; i++) {
    antVel.x += (-70 * antAng.x - 6 * antVel.x - vel.z * 1.1) * hS;
    antVel.y += (-70 * antAng.y - 6 * antVel.y + clamp(vel.x, -20, 20) * 0.6) * hS;
    antAng.x += antVel.x * hS; antAng.y += antVel.y * hS;
  }
  antAng.x = clamp(antAng.x, -0.7, 0.7); antAng.y = clamp(antAng.y, -0.7, 0.7);
  antPivot.rotation.set(antAng.x, 0, antAng.y);
  bulbTarget.setHex(BULB[M.bulb] ?? P.teal); bulbCol.lerp(bulbTarget, ease(dt, 6));
  bulb.material.color.copy(bulbCol); bulb.material.emissive.copy(bulbCol);
  bulb.material.emissiveIntensity = M.bulb === "pulse" ? 0.35 + Math.abs(Math.sin(t * 6)) * 0.45 : M.bulb === "bright" ? 1.1 : 0.35;
  if (emoteWant !== emoteKind && (EMS.x < 0.06 || emoteKind === null)) { emoteKind = emoteWant; if (emoteKind) { drawEmote(emoteKind); EMS.x = 0; EMS.v = 0; } }
  const es = Math.max(0.0001, EMS.to(emoteKind && emoteKind === emoteWant ? 1 : 0, dt));
  emote.visible = es > 0.01;
  emote.scale.setScalar(es * (emoteKind === "heart" ? 0.85 + Math.sin(t * 8) * 0.07 : 0.82));
  emote.position.y = 2.2 + Math.sin(t * 2.5) * 0.05; emote.material.rotation = Math.sin(t * 2) * 0.08;
  ringAmp += ((M.ring ? 1 : 0) - ringAmp) * ease(dt, 6);
  ring.visible = ringAmp > 0.02; ring.scale.setScalar(Math.max(0.001, ringAmp)); ring.rotation.y += dt * 4;
  ringStars.forEach(m => { m.rotation.x += dt * 5; m.rotation.y += dt * 3; });

  for (const p of sparks) {
    if (p.life <= 0) continue;
    p.life -= dt * 1.1; p.v.y -= dt * 4 * p.s;
    p.m.position.addScaledVector(p.v, dt); p.m.rotation.x += dt * 6; p.m.rotation.y += dt * 4;
    p.m.scale.setScalar(Math.max(0.01, p.life) * p.s); if (p.life <= 0) p.m.visible = false;
  }

  // lip sync for a line shown in the chat
  if (talkQ) {
    talkT += dt;
    while (talkT > talkQ.step && talkQ.i < talkQ.text.length) {
      talkT -= talkQ.step; const ch = talkQ.text[talkQ.i++];
      mouthTarget = /[aiueoAIUEO]/.test(ch) ? 0.7 : /[\s.,!?…]/.test(ch) ? 0.04 : 0.32;
    }
    if (talkQ.i >= talkQ.text.length) { talkQ = null; mouthTarget = 0; }
  } else mouthTarget = 0;
  talkOpen += (mouthTarget - talkOpen) * ease(dt, 28);

  nextBlink -= dt; if (nextBlink <= 0) { blinkP = 1; nextBlink = 2 + Math.random() * 3; }
  if (doubleBlink > 0) { doubleBlink -= dt; if (doubleBlink <= 0) blinkP = 1; }
  blinkP = Math.max(0, blinkP - dt * 6.5);
  drawFace(F, { blinkK: Math.sin(blinkP * Math.PI), look, talk: talkOpen, t });

  renderer.render(scene, camera);
}
raf = requestAnimationFrame(frame);
drawPad();

return {
  setMood(k) { base = MOODS[k] ? k : "neutral"; },
  layout(o) {
    if (o.fill != null) fill = o.fill;
    if (o.lift != null) lift = o.lift;
    if (o.turn != null) turnBase = o.turn;
    if (o.crop != null) crop = !!o.crop;
  },
  flash(k, seconds = 3) { if (!MOODS[k]) return; wake(); temp = { key: k, until: performance.now() / 1000 + seconds }; },
  setBusy(b) { busy = !!b; if (b) wake(); },
  setTyping(b) { typing = !!b; if (b) wake(); },
  talk(text) {
    if (!text) return;
    wake();
    talkQ = { text: String(text), i: 0, step: Math.min(0.036, 4 / Math.max(1, String(text).length)) };
    talkT = 0;
  },
  learn,
  setNotes(labels) { padNotes = (labels || []).map(trunc); drawPad(); },
  dispose() {
    cancelAnimationFrame(raf);
    ro.disconnect(); io.disconnect();
    removeEventListener("pointermove", onPointer);
    canvas.removeEventListener("click", onPoke);
    scene.traverse(o => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) { m.map?.dispose?.(); m.dispose?.(); }
    });
    ramp.dispose();
    renderer.dispose(); // no forceContextLoss: React may mount a new Bobo on the same canvas in development
  },
};
}
