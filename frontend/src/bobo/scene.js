// Bobo and the concept orbs, drawn with three.js. Framework-free so it can be reused outside React.
import * as THREE from "three";

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const GLYPHS = {
  thinking: ["…", "--accent"],
  confused: ["?", "--bad"],
  happy: ["!", "--ok"],
  proud: ["!", "--warn"],
  curious: ["?", "--accent"],
  sleep: ["z", "--muted"],
};
const BULB = { happy: "--ok", confused: "--bad", proud: "--warn", thinking: "--accent", listening: "--accent" };

export function createBoboScene(container, { reduceMotion = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  const camBase = new THREE.Vector3(0, 1.0, 8.2);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 5, 6);
  scene.add(key);
  const back = new THREE.DirectionalLight(0xffffff, 0.9);
  back.position.set(-4, 2, -3);
  scene.add(back);

  /* Bobo */
  const bobo = new THREE.Group();
  scene.add(bobo);
  const head = new THREE.Group();
  bobo.add(head);
  const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.05 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), bodyMat);
  body.scale.set(1, 1.06, 0.96);
  head.add(body);
  const visor = new THREE.Mesh(
    new THREE.SphereGeometry(1.012, 48, 32, Math.PI / 2 - 0.82, 1.64, 0.92, 0.95),
    new THREE.MeshStandardMaterial({ color: 0x0d1626, roughness: 0.25, metalness: 0.2 })
  );
  visor.scale.copy(body.scale);
  head.add(visor);
  const eyeMat = new THREE.MeshBasicMaterial();
  const eyes = new THREE.Group();
  head.add(eyes);
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), eyeMat);
  eyeL.scale.set(1, 1.7, 0.45);
  eyeL.position.set(-0.3, 0.3, 0.93);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.3;
  eyes.add(eyeL, eyeR);
  const mouthMat = new THREE.MeshBasicMaterial();
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.028, 8, 28, Math.PI), mouthMat);
  mouth.position.set(0, -0.02, 0.985);
  mouth.rotation.z = Math.PI;
  head.add(mouth);
  const cheekMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35 });
  const cheekL = new THREE.Mesh(new THREE.CircleGeometry(0.09, 20), cheekMat);
  cheekL.position.set(-0.55, -0.05, 0.86);
  cheekL.rotation.y = -0.55;
  const cheekR = cheekL.clone();
  cheekR.position.x = 0.55;
  cheekR.rotation.y = 0.55;
  head.add(cheekL, cheekR);
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.03, 0.42, 12),
    new THREE.MeshStandardMaterial({ color: 0x8892a6, roughness: 0.5 })
  );
  stem.position.y = 1.24;
  head.add(stem);
  const bulbMat = new THREE.MeshBasicMaterial();
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), bulbMat);
  bulb.position.y = 1.5;
  head.add(bulb);
  const handL = new THREE.Mesh(new THREE.SphereGeometry(0.19, 24, 16), bodyMat);
  handL.position.set(-1.2, -0.3, 0.15);
  const handR = handL.clone();
  handR.position.x = 1.2;
  bobo.add(handL, handR);
  const ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.025, 8, 80), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -1.42;
  scene.add(ring);
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(1.05, 40),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.12 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.44;
  scene.add(shadow);

  function canvasTexture(draw, w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"));
    const tx = new THREE.CanvasTexture(c);
    tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  }
  const glyphTexture = (ch, color) =>
    canvasTexture((g) => {
      g.fillStyle = color;
      g.font = "800 96px 'Bricolage Grotesque', system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(ch, 64, 70);
    }, 128, 128);
  const glyph = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
  glyph.position.set(0.85, 1.75, 0.2);
  glyph.visible = false;
  bobo.add(glyph);

  const haloTx = canvasTexture((g) => {
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grd.addColorStop(0, "rgba(255,255,255,1)");
    grd.addColorStop(0.35, "rgba(255,255,255,.35)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }, 128, 128);
  const labelTexture = (text, bg, fg, dot) =>
    canvasTexture((g) => {
      g.font = "700 46px 'Plus Jakarta Sans', system-ui, sans-serif";
      const w = Math.min(500, g.measureText(text).width + 104);
      const x = (512 - w) / 2, y = 16, h = 80, r = 40;
      g.fillStyle = bg;
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.fill();
      g.fillStyle = dot;
      g.beginPath();
      g.arc(x + 42, 56, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = fg;
      g.textBaseline = "middle";
      g.fillText(text, x + 68, 58);
    }, 512, 112);

  /* concept orbs */
  let orbs = [];
  function setConcepts(concepts) {
    orbs.forEach((o) => {
      scene.remove(o.grp, o.line);
      o.label.material.map?.dispose();
    });
    orbs = concepts.map((c, i) => {
      const grp = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.1, emissiveIntensity: 0.6 });
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.2, 28, 20), mat);
      grp.add(m);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: haloTx, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5 })
      );
      halo.scale.set(1.1, 1.1, 1);
      grp.add(halo);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
      label.scale.set(1.45, 0.32, 1);
      label.position.y = 0.42;
      grp.add(label);
      scene.add(grp);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ transparent: true, opacity: 0 })
      );
      scene.add(line);
      return { c, grp, m, mat, halo, label, line, phase: (i / concepts.length) * Math.PI * 2, pulse: 0, shown: null };
    });
    sync(true);
  }

  /* chalk dust */
  const N = 180;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 14;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 8;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 8 - 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const dustMat = new THREE.PointsMaterial({ size: 0.035, transparent: true, opacity: 0.55, depthWrite: false });
  scene.add(new THREE.Points(dustGeo, dustMat));

  const bursts = [];
  function burst(at, color) {
    const n = 26, p = new Float32Array(n * 3), v = [];
    for (let i = 0; i < n; i++) {
      p.set([at.x, at.y, at.z], i * 3);
      v.push(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(1.2 + Math.random()));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.07, color, transparent: true, opacity: 1, depthWrite: false }));
    scene.add(pts);
    bursts.push({ pts, v, life: 1 });
  }

  /* state + theme */
  let statuses = {};
  let mood = "idle";
  let moodT = 0;
  const col = {};
  const statusColor = (st) =>
    col[st === "understood" ? "--ok" : st === "partial" ? "--warn" : st === "misconception" ? "--bad" : "--idle"];

  function sync(instant) {
    orbs.forEach((o) => {
      const st = statuses[o.c.id] || "unknown";
      if (o.shown === st) return;
      const color = statusColor(st);
      o.mat.color.set(color);
      o.mat.emissive.set(color);
      o.halo.material.color.set(color);
      o.label.material.map?.dispose();
      o.label.material.map = labelTexture(o.c.short, col["--surface"], col["--ink"], color);
      o.label.material.needsUpdate = true;
      o.line.material.color.set(color);
      if (!instant && o.shown !== null) {
        o.pulse = 1;
        burst(o.grp.position.clone(), new THREE.Color(color));
      }
      o.shown = st;
    });
  }

  function applyMood() {
    moodT = 0;
    const g = GLYPHS[mood];
    glyph.material.map?.dispose();
    if (g) {
      glyph.material.map = glyphTexture(g[0], col[g[1]] || "#888");
      glyph.material.needsUpdate = true;
      glyph.visible = true;
    } else glyph.visible = false;
    bulbMat.color.set(col[BULB[mood] || "--idle"] || "#888");
  }

  function refreshTheme() {
    ["--bobo", "--accent", "--ok", "--warn", "--bad", "--idle", "--muted", "--surface", "--ink"].forEach((k) => (col[k] = css(k) || "#888"));
    bodyMat.color.set(col["--bobo"]);
    eyeMat.color.set(col["--accent"]).offsetHSL(0, 0, 0.12);
    mouthMat.color.copy(eyeMat.color);
    cheekMat.color.set(col["--bad"]);
    ringMat.color.set(col["--accent"]);
    dustMat.color.set(col["--muted"]);
    orbs.forEach((o) => (o.shown = null));
    sync(true);
    applyMood();
  }

  /* size + pointer */
  let orbitR = 2.75;
  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    orbitR = camera.aspect < 1.1 ? 2.3 : 2.75;
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camBase.z = Math.max(8.2, (orbitR + 0.85) / (tanH * camera.aspect), 2.3 / tanH);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();
  const pointer = new THREE.Vector2();
  const onMove = (e) => {
    const r = container.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  };
  const onLeave = () => pointer.set(0, 0);
  container.addEventListener("pointermove", onMove);
  container.addEventListener("pointerleave", onLeave);

  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener?.("change", refreshTheme);
  const mo = new MutationObserver(refreshTheme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.fonts?.ready.then(refreshTheme);

  /* loop */
  const speed = reduceMotion ? 0.25 : 1;
  let blink = 0, nextBlink = 2, raf = 0, elapsed = 0, lastTs = performance.now();
  function frame(ts) {
    const dt = Math.min(Math.max(ts - lastTs, 0) / 1000, 0.05) * speed;
    lastTs = ts;
    elapsed += dt;
    const t = elapsed;
    moodT += dt;
    let y = Math.sin(t * 1.6) * 0.07, tilt = 0, sway = 0, sq = 1, lean = 0;
    const fade = Math.max(0, 1 - moodT / 1.6);
    if (mood === "happy") { y += Math.abs(Math.sin(t * 7)) * 0.18 * fade; sq = 1 + Math.sin(t * 14) * 0.02; }
    if (mood === "confused") { tilt = 0.22; sway = Math.sin(t * 5) * 0.06 * Math.max(0.2, 1 - moodT); }
    if (mood === "thinking") tilt = -0.12 + Math.sin(t * 2.4) * 0.05;
    if (mood === "proud") lean = -0.12;
    if (mood === "listening") lean = 0.12;
    if (mood === "sleep") { y = Math.sin(t * 0.8) * 0.04 - 0.08; tilt = 0.14; }
    bobo.position.y = y;
    head.rotation.z += (tilt + sway - head.rotation.z) * 0.1;
    head.rotation.x += (lean - head.rotation.x) * 0.08;
    head.scale.set(1, sq, 1);
    eyes.position.x += (pointer.x * 0.07 - eyes.position.x) * 0.1;
    eyes.position.y += (pointer.y * 0.05 - eyes.position.y) * 0.1;
    head.rotation.y += (pointer.x * 0.35 - head.rotation.y) * 0.06;
    nextBlink -= dt;
    if (nextBlink <= 0) { blink = 1; nextBlink = 2 + Math.random() * 3; }
    blink = Math.max(0, blink - dt * 7);
    let eyeY = mood === "sleep" ? 0.15 : 1.7 * (1 - Math.sin(blink * Math.PI) * 0.9);
    if (mood === "happy") eyeY = Math.min(eyeY, 0.6);
    eyeL.scale.y = eyeR.scale.y = eyeY;
    const frown = mood === "confused" || mood === "sleep";
    mouth.rotation.z += ((frown ? 0 : Math.PI) - mouth.rotation.z) * 0.15;
    mouth.position.y = frown ? -0.12 : -0.02;
    mouth.scale.set(mood === "happy" ? 1.25 : mood === "thinking" ? 0.6 : 1, mood === "sleep" ? 0.4 : 1, 1);
    const raised = mood === "confused" || mood === "thinking";
    handL.position.y = -0.3 + Math.sin(t * 1.6 + 1) * 0.08 + (mood === "happy" ? Math.abs(Math.sin(t * 7)) * 0.25 * fade : 0);
    handR.position.y = -0.3 + Math.sin(t * 1.6 + 2) * 0.08 + (mood === "confused" ? 0.55 : mood === "thinking" ? 0.35 : 0);
    handR.position.x = raised ? 0.95 : 1.2;
    handR.position.z = raised ? 0.55 : 0.15;
    bulb.scale.setScalar(mood === "thinking" ? 1 + Math.abs(Math.sin(t * 6)) * 0.35 : 1);
    ring.rotation.z = t * 0.4;
    if (glyph.visible) {
      const s = Math.min(1, moodT * 4);
      glyph.scale.set(0.7 * s, 0.7 * s, 1);
      glyph.position.y = 1.75 + Math.sin(t * 2) * 0.06;
    }
    orbs.forEach((o) => {
      const a = o.phase + t * 0.16;
      o.grp.position.set(Math.cos(a) * orbitR, 0.35 + Math.sin(a * 2) * 0.12 + Math.sin(a) * 0.25, Math.sin(a) * orbitR * 0.62);
      o.pulse = Math.max(0, o.pulse - dt * 1.4);
      o.m.scale.setScalar(1 + Math.sin(o.pulse * Math.PI) * 0.9);
      o.halo.material.opacity = (o.shown === "understood" ? 0.75 : o.shown === "misconception" ? 0.6 : 0.35) + o.pulse * 0.4;
      const target = o.shown === "understood" ? 0.55 : o.shown === "partial" ? 0.25 : o.shown === "misconception" ? 0.3 : 0;
      o.line.material.opacity += (target - o.line.material.opacity) * 0.08;
      const p = o.line.geometry.attributes.position;
      p.setXYZ(0, 0, bobo.position.y + 0.2, 0);
      p.setXYZ(1, o.grp.position.x, o.grp.position.y, o.grp.position.z);
      p.needsUpdate = true;
    });
    const dp = dustGeo.attributes.position;
    for (let i = 0; i < N; i++) {
      let yy = dp.getY(i) + dt * 0.12;
      if (yy > 4) yy = -4;
      dp.setY(i, yy);
    }
    dp.needsUpdate = true;
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life -= dt * 1.3;
      const bp = b.pts.geometry.attributes.position;
      b.v.forEach((v, k) => bp.setXYZ(k, bp.getX(k) + v.x * dt, bp.getY(k) + v.y * dt, bp.getZ(k) + v.z * dt));
      bp.needsUpdate = true;
      b.pts.material.opacity = Math.max(0, b.life);
      if (b.life <= 0) {
        scene.remove(b.pts);
        b.pts.geometry.dispose();
        b.pts.material.dispose();
        bursts.splice(i, 1);
      }
    }
    camera.position.set(camBase.x + pointer.x * 0.6, camBase.y + pointer.y * 0.35, camBase.z);
    camera.lookAt(0, 0.25, 0);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  refreshTheme();
  raf = requestAnimationFrame(frame);

  return {
    setConcepts,
    setStatuses(next, instant = false) {
      statuses = { ...next };
      sync(instant);
    },
    setMood(next) {
      if (next === mood) return;
      mood = next;
      applyMood();
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      mq.removeEventListener?.("change", refreshTheme);
      container.removeEventListener("pointermove", onMove);
      container.removeEventListener("pointerleave", onLeave);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
