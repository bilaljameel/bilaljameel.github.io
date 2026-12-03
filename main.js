import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ------------------------------------------------------------------
   Settings
------------------------------------------------------------------ */
const isMobile = matchMedia('(max-width: 768px)').matches || matchMedia('(pointer: coarse)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// One accent + background tint per section (hero, about, skills, projects, contact)
const PALETTE = [
  { accent: '#3ee6ff', bg: '#05060f' },
  { accent: '#a77bff', bg: '#08061a' },
  { accent: '#ff4fd8', bg: '#10051a' },
  { accent: '#ffb547', bg: '#120a06' },
  { accent: '#4dffb8', bg: '#031210' },
];
const SECTION_COUNT = PALETTE.length;
const PATH_END = 0.9; // camera stops at 90% of the path so the jet always has room ahead

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
const smooth = (t) => t * t * (3 - 2 * t);

document.getElementById('year').textContent = new Date().getFullYear();

/* ------------------------------------------------------------------
   Smooth scroll (Lenis) + GSAP
------------------------------------------------------------------ */
gsap.registerPlugin(ScrollTrigger);
let lenis = null;
if (!reduceMotion && window.Lenis) {
  lenis = new Lenis({ lerp: 0.085, smoothWheel: true });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}
document.querySelectorAll('a[href^="#"]').forEach((a) => {
  a.addEventListener('click', (e) => {
    const target = document.querySelector(a.getAttribute('href'));
    if (!target) return;
    e.preventDefault();
    if (lenis) lenis.scrollTo(target, { duration: 1.6 });
    else target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  });
});

/* ------------------------------------------------------------------
   Scroll → "section float" (0 = hero ... 4 = contact)
------------------------------------------------------------------ */
const sections = [...document.querySelectorAll('.section')];
let tops = [];
function measure() {
  tops = sections.map((s) => s.getBoundingClientRect().top + window.scrollY);
}
function sectionFloat() {
  const y = window.scrollY;
  for (let i = tops.length - 1; i >= 0; i--) {
    if (y >= tops[i]) {
      if (i === tops.length - 1) return i;
      return i + clamp((y - tops[i]) / (tops[i + 1] - tops[i]), 0, 1);
    }
  }
  return 0;
}

/* ------------------------------------------------------------------
   Three.js scene
------------------------------------------------------------------ */
const canvas = $('#webgl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !isMobile, powerPreference: 'high-performance' });
} catch (err) {
  console.warn('WebGL not available, showing the page without 3D.', err);
  canvas.style.display = 'none';
}

const loader = $('#loader');
const ready = Promise.race([
  document.fonts ? document.fonts.ready : Promise.resolve(),
  new Promise((r) => setTimeout(r, 1500)),
]);

ready.then(() => {
  if (renderer) initScene();
  setupUI();
  requestAnimationFrame(() => {
    loader.classList.add('is-done');
    intro();
  });
});

function initScene() {
  const DPR = Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2);
  renderer.setPixelRatio(DPR);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  const bgColor = new THREE.Color(PALETTE[0].bg);
  const accent = new THREE.Color(PALETTE[0].accent);
  scene.background = bgColor;
  scene.fog = new THREE.FogExp2(bgColor, 0.016);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 500);
  scene.add(camera);

  // ---------- lights ----------
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const hemi = new THREE.HemisphereLight(accent, 0x0a0a20, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(6, 10, 8);
  camera.add(sun); // light follows the camera so the jet is always lit
  camera.add(sun.target);
  sun.target.position.set(0, 0, -10);

  // ---------- camera path ----------
  const path = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(0, 0, 10),
      new THREE.Vector3(3, 1, -25),
      new THREE.Vector3(-4, 2.5, -60),
      new THREE.Vector3(2, 1, -95),
      new THREE.Vector3(-3, 3, -130),
      new THREE.Vector3(1, 1.5, -165),
      new THREE.Vector3(0, 1, -200),
    ],
    false,
    'centripetal'
  );
  const UP = new THREE.Vector3(0, 1, 0);
  // where a feature for section i should sit: `ahead` units in front, `side` units to the right
  function anchor(i, ahead, side, lift = 0) {
    const u = (i / (SECTION_COUNT - 1)) * PATH_END;
    const p = path.getPointAt(u);
    const t = path.getTangentAt(u);
    const s = new THREE.Vector3().crossVectors(t, UP).normalize();
    return p.addScaledVector(t, ahead).addScaledVector(s, side).addScaledVector(UP, lift);
  }

  // ---------- shared glow texture ----------
  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.3, 'rgba(255,255,255,0.6)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();

  // ---------- stars ----------
  const starCount = isMobile ? 1400 : 3500;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < starCount; i++) {
    starPos[i * 3] = (Math.random() - 0.5) * 260;
    starPos[i * 3 + 1] = (Math.random() - 0.35) * 160;
    starPos[i * 3 + 2] = 30 - Math.random() * 300;
    tint.setHSL(0.55 + Math.random() * 0.25, 0.6, 0.6 + Math.random() * 0.4);
    starCol.set([tint.r, tint.g, tint.b], i * 3);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
  const stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({
      size: 0.45, map: glowTex, vertexColors: true, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending,
    })
  );
  scene.add(stars);

  // ---------- neon grid floor ----------
  const grid = new THREE.GridHelper(600, 150, 0xffffff, 0xffffff);
  grid.material.transparent = true;
  grid.material.opacity = 0.16;
  grid.material.color = accent;
  grid.material.depthWrite = false;
  grid.position.set(0, -7, -100);
  scene.add(grid);

  // ---------- floating shapes along the path ----------
  const shapeGeos = [
    new THREE.IcosahedronGeometry(0.9, 0),
    new THREE.OctahedronGeometry(0.9, 0),
    new THREE.TorusGeometry(0.7, 0.22, 8, 20),
    new THREE.BoxGeometry(1.1, 1.1, 1.1),
    new THREE.TetrahedronGeometry(1, 0),
  ];
  const wireMat = new THREE.MeshBasicMaterial({ color: accent, wireframe: true, transparent: true, opacity: 0.55 });
  const solidMat = new THREE.MeshStandardMaterial({ color: 0x1a2040, roughness: 0.4, metalness: 0.5, flatShading: true });
  const floaters = [];
  const floatCount = isMobile ? 36 : 75;
  for (let i = 0; i < floatCount; i++) {
    const u = Math.random();
    const base = path.getPointAt(u);
    const ang = Math.random() * Math.PI * 2;
    const r = 6 + Math.random() * 14;
    const m = new THREE.Mesh(
      shapeGeos[i % shapeGeos.length],
      Math.random() < 0.55 ? wireMat : solidMat
    );
    m.position.set(base.x + Math.cos(ang) * r, base.y + Math.sin(ang) * r * 0.6, base.z + (Math.random() - 0.5) * 6);
    m.scale.setScalar(0.4 + Math.random() * 1.1);
    m.userData = {
      spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(0.6),
      y: m.position.y,
      phase: Math.random() * 10,
    };
    scene.add(m);
    floaters.push(m);
  }

  // ---------- the jet ----------
  const jet = buildJet(accent);
  camera.add(jet.group);

  // exhaust trail (world space)
  const TRAIL = 50;
  const trailPos = new Float32Array(TRAIL * 3);
  const trailCol = new Float32Array(TRAIL * 3);
  const engineColor = new THREE.Color('#ffb36b');
  for (let i = 0; i < TRAIL; i++) {
    const f = Math.pow(1 - i / TRAIL, 1.6);
    trailCol.set([engineColor.r * f, engineColor.g * f, engineColor.b * f], i * 3);
  }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const trail = new THREE.Points(
    trailGeo,
    new THREE.PointsMaterial({
      size: 0.32, map: glowTex, vertexColors: true, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending,
    })
  );
  trail.frustumCulled = false;
  scene.add(trail);
  let trailInit = false;

  // ---------- section 1: about — rotating knot ----------
  const about = new THREE.Group();
  about.position.copy(anchor(1, 13, isMobile ? 0 : -6, 1));
  const knot = new THREE.Mesh(
    new THREE.TorusKnotGeometry(2.2, 0.55, 160, 16),
    new THREE.MeshBasicMaterial({ color: accent, wireframe: true, transparent: true, opacity: 0.35 })
  );
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.2, 1),
    new THREE.MeshStandardMaterial({ color: 0x2a1f5c, emissive: 0x5a3cff, emissiveIntensity: 0.6, flatShading: true })
  );
  about.add(knot, core);
  scene.add(about);

  // ---------- section 2: skills — orbiting labels ----------
  const skills = new THREE.Group();
  skills.position.copy(anchor(2, 13, isMobile ? 0 : 6.5, 0.5));
  const skillCore = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.5, 1),
    new THREE.MeshBasicMaterial({ color: '#ff4fd8', wireframe: true })
  );
  skills.add(skillCore);
  const orbit = new THREE.Group();
  orbit.rotation.x = 0.35;
  orbit.rotation.z = -0.2;
  skills.add(orbit);
  const SKILL_LABELS = ['Kotlin', 'libGDX', 'Android', 'Java', 'Three.js', 'Linux', 'Networking', 'GLSL', 'GSAP', 'Cloud'];
  SKILL_LABELS.forEach((txt, i) => {
    const sp = makeLabel(txt, '#ff4fd8');
    const a = (i / SKILL_LABELS.length) * Math.PI * 2;
    sp.position.set(Math.cos(a) * 4.2, Math.sin(a * 2) * 0.5, Math.sin(a) * 4.2);
    orbit.add(sp);
  });
  scene.add(skills);

  // ---------- section 3: projects — portal rings you fly through ----------
  const portal = new THREE.Group();
  portal.position.copy(anchor(3, 22, 0, 0));
  portal.lookAt(anchor(3, 30, 0, 0));
  const rings = [];
  for (let i = 0; i < 4; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(5 + i * 1.3, 0.05 + i * 0.015, 8, 120),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.85 - i * 0.15 })
    );
    ring.userData.speed = (i % 2 ? -1 : 1) * (0.2 + i * 0.08);
    ring.rotation.x = i * 0.25;
    portal.add(ring);
    rings.push(ring);
  }
  scene.add(portal);

  // ---------- section 4: contact — breathing particle sphere ----------
  const SPH = isMobile ? 1200 : 2600;
  const sphPos = new Float32Array(SPH * 3);
  const sphRand = new Float32Array(SPH);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < SPH; i++) {
    const y = 1 - (i / (SPH - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = golden * i;
    sphPos.set([Math.cos(th) * rad * 4, y * 4, Math.sin(th) * rad * 4], i * 3);
    sphRand[i] = Math.random();
  }
  const sphGeo = new THREE.BufferGeometry();
  sphGeo.setAttribute('position', new THREE.BufferAttribute(sphPos, 3));
  sphGeo.setAttribute('aRand', new THREE.BufferAttribute(sphRand, 1));
  const sphMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: accent }, uSize: { value: 5 * DPR } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uSize;
      attribute float aRand; varying float vA;
      void main() {
        float wave = sin(uTime * 1.4 + aRand * 6.2831 + position.y * 1.3) * 0.12
                   + sin(uTime * 0.7 + position.x * 0.9) * 0.08;
        vec3 p = position * (1.0 + wave);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uSize * (0.6 + aRand) * (12.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
        vA = 0.35 + 0.65 * aRand;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.0, d) * vA;
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });
  const sphere = new THREE.Points(sphGeo, sphMat);
  sphere.position.copy(path.getPointAt(1)).add(new THREE.Vector3(0, 0.5, 0));
  scene.add(sphere);

  // ---------- post-processing (desktop only) ----------
  let composer = null;
  let bloom = null;
  if (!isMobile) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.75, 0.55, 0.3);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }

  // ---------- input ----------
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  window.addEventListener('pointermove', (e) => {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -((e.clientY / window.innerHeight) * 2 - 1);
  });

  // ---------- jet placement per section (camera space) ----------
  const JET_SPOTS = [
    { pos: [2.5, -0.4, -7], dir: [-0.4, 0.12, -1] },
    { pos: [-2.4, -2.5, -8], dir: [0.7, 0.2, -1] },
    { pos: [1.0, -2.4, -9], dir: [-0.75, 0.25, -1] },
    { pos: [0.2, 2.5, -11], dir: [0.35, 0.05, -1] },
  ];
  if (isMobile) {
    JET_SPOTS[0].pos = [0.6, -4.2, -10];
    JET_SPOTS[1].pos = [-0.6, 2.8, -10];
    JET_SPOTS[2].pos = [0.5, -3.2, -10];
    JET_SPOTS[3].pos = [0, 3.4, -12];
  }
  const spots = JET_SPOTS.map((s) => ({ pos: new THREE.Vector3(...s.pos), dir: new THREE.Vector3(...s.dir).normalize() }));

  // ---------- state ----------
  const clock = new THREE.Clock();
  let u = 0;
  let prevU = 0;
  let sCur = 0;
  let bank = 0;
  let lastAccent = '';
  const jetPos = new THREE.Vector3().copy(spots[0].pos);
  const prevJetPos = new THREE.Vector3().copy(jetPos);
  const jetDir = new THREE.Vector3().copy(spots[0].dir);
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const look = new THREE.Vector3();
  const mtx = new THREE.Matrix4();
  const rollQ = new THREE.Quaternion();
  const Z = new THREE.Vector3(0, 0, 1);
  const colA = new THREE.Color();
  const colB = new THREE.Color();
  const ZERO = new THREE.Vector3();

  measure();
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
    measure();
  });
  window.addEventListener('load', measure);

  function frame() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    // scroll → path position
    const sTarget = sectionFloat();
    sCur = damp(sCur, sTarget, 5, dt);
    u = (sCur / (SECTION_COUNT - 1)) * PATH_END;
    const speed = Math.abs(u - prevU) / Math.max(dt, 1e-4); // path units / sec
    prevU = u;

    // section colours
    const si = Math.min(Math.floor(sCur), SECTION_COUNT - 2);
    const sf = smooth(clamp(sCur - si, 0, 1));
    colA.set(PALETTE[si].accent);
    colB.set(PALETTE[si + 1].accent);
    accent.copy(colA).lerp(colB, sf);
    colA.set(PALETTE[si].bg);
    colB.set(PALETTE[si + 1].bg);
    bgColor.copy(colA).lerp(colB, sf);
    scene.fog.color.copy(bgColor);
    hemi.color.copy(accent);
    const hex = '#' + accent.getHexString();
    if (hex !== lastAccent) {
      document.documentElement.style.setProperty('--accent', hex);
      lastAccent = hex;
    }

    // camera on the path + mouse parallax
    mouse.sx = damp(mouse.sx, mouse.x, 3, dt);
    mouse.sy = damp(mouse.sy, mouse.y, 3, dt);
    path.getPointAt(u, tmpA);
    path.getPointAt(Math.min(u + 0.03, 1), look);
    camera.position.copy(tmpA);
    camera.position.x += mouse.sx * 0.9;
    camera.position.y += mouse.sy * 0.55;
    camera.lookAt(look);
    camera.rotateZ((look.x - tmpA.x) * -0.03 + mouse.sx * -0.03);
    camera.fov = damp(camera.fov, 60 + clamp(speed * 120, 0, 14), 4, dt); // warp kick while scrolling
    camera.updateProjectionMatrix();

    // jet target in camera space
    const loopW = clamp(sCur - 3, 0, 1);
    const ji = Math.min(Math.floor(sCur), spots.length - 1);
    const jn = Math.min(ji + 1, spots.length - 1);
    const jf = smooth(clamp(sCur - ji, 0, 1));
    tmpB.copy(spots[ji].pos).lerp(spots[jn].pos, jf);
    tmpC.copy(spots[ji].dir).lerp(spots[jn].dir, jf);
    if (loopW > 0) {
      // contact: the jet circles the particle sphere
      const a = t * 0.9;
      const R = isMobile ? 3.2 : 5.5;
      const loopPos = new THREE.Vector3(Math.cos(a) * R, Math.sin(a) * R * 0.55 + 0.4, -15);
      const loopDir = new THREE.Vector3(-Math.sin(a) * R, Math.cos(a) * R * 0.55, -1.2).normalize();
      const w = smooth(loopW);
      tmpB.lerp(loopPos, w);
      tmpC.lerp(loopDir, w);
    }
    // idle hover
    tmpB.y += Math.sin(t * 1.6) * 0.18;
    tmpB.x += Math.sin(t * 0.9) * 0.12;
    jetPos.x = damp(jetPos.x, tmpB.x, 3.5, dt);
    jetPos.y = damp(jetPos.y, tmpB.y, 3.5, dt);
    jetPos.z = damp(jetPos.z, tmpB.z, 3.5, dt);
    jetDir.lerp(tmpC, 1 - Math.exp(-4 * dt)).normalize();

    const vx = (jetPos.x - prevJetPos.x) / Math.max(dt, 1e-4);
    prevJetPos.copy(jetPos);
    const bankTarget = clamp(-vx * 0.22, -1.1, 1.1) - mouse.sx * 0.25 + Math.sin(t * 1.3) * 0.08 + loopW * 0.9;
    bank = damp(bank, bankTarget, 4, dt);

    jet.group.position.copy(jetPos);
    mtx.lookAt(jetDir, ZERO, UP);
    jet.group.quaternion.setFromRotationMatrix(mtx);
    rollQ.setFromAxisAngle(Z, bank);
    jet.group.quaternion.multiply(rollQ);

    const boost = 1 + clamp(speed * 25, 0, 2.2);
    jet.flame.scale.set(1, 1, damp(jet.flame.scale.z, boost * (1 + Math.sin(t * 40) * 0.08), 10, dt));
    jet.glow.material.opacity = clamp(0.6 + (boost - 1) * 0.3, 0, 1);
    jet.tips.forEach((m) => m.material.color.copy(accent));

    // trail
    jet.group.updateMatrixWorld(true);
    jet.engine.getWorldPosition(tmpA);
    jet.group.getWorldDirection(tmpC).negate(); // backwards
    if (!trailInit) {
      for (let i = 0; i < TRAIL; i++) trailPos.set([tmpA.x, tmpA.y, tmpA.z], i * 3);
      trailInit = true;
    }
    const step = Math.min((4 + speed * 60) * dt, 0.08); // capped so slow frames don't stretch the trail
    for (let i = TRAIL - 1; i > 0; i--) {
      trailPos[i * 3] = trailPos[(i - 1) * 3] + tmpC.x * step;
      trailPos[i * 3 + 1] = trailPos[(i - 1) * 3 + 1] + tmpC.y * step;
      trailPos[i * 3 + 2] = trailPos[(i - 1) * 3 + 2] + tmpC.z * step;
    }
    trailPos.set([tmpA.x, tmpA.y, tmpA.z], 0);
    trailGeo.attributes.position.needsUpdate = true;

    // ambient motion
    stars.rotation.z = t * 0.004;
    for (const f of floaters) {
      f.rotation.x += f.userData.spin.x * dt;
      f.rotation.y += f.userData.spin.y * dt;
      f.position.y = f.userData.y + Math.sin(t * 0.6 + f.userData.phase) * 0.6;
    }
    knot.rotation.x = t * 0.25;
    knot.rotation.y = t * 0.35;
    core.rotation.y = -t * 0.5;
    skillCore.rotation.y = t * 0.4;
    skillCore.rotation.x = t * 0.2;
    orbit.rotation.y = t * 0.35;
    rings.forEach((r) => {
      r.rotation.z += r.userData.speed * dt;
      r.material.color.copy(accent);
    });
    sphMat.uniforms.uTime.value = t;
    sphere.rotation.y = t * 0.12;

    if (composer) composer.render();
    else renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------
   Low-poly jet (nose points along +Z)
------------------------------------------------------------------ */
function buildJet(accent) {
  const group = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: 0xc8d0e6, metalness: 0.35, roughness: 0.35, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a4260, metalness: 0.4, roughness: 0.5, flatShading: true, side: THREE.DoubleSide });

  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 2.6, 8), body);
  fuselage.rotation.x = Math.PI / 2;
  group.add(fuselage);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.2, 1, 8), body);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = 1.8;
  group.add(nose);

  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0x0b1a2e, emissive: 0x1e8cff, emissiveIntensity: 0.9, metalness: 0.8, roughness: 0.1 })
  );
  cockpit.scale.set(1, 0.75, 2.4);
  cockpit.position.set(0, 0.2, 0.7);
  group.add(cockpit);

  // wings (shape x = span, y = forward)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.2, 0.7);
  wingShape.lineTo(2.1, -0.55);
  wingShape.lineTo(2.1, -0.85);
  wingShape.lineTo(0.2, -0.95);
  wingShape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.06, bevelEnabled: false });
  wingGeo.rotateX(Math.PI / 2);
  const wingR = new THREE.Mesh(wingGeo, dark);
  const wingL = new THREE.Mesh(wingGeo.clone().scale(-1, 1, 1), dark);
  group.add(wingR, wingL);

  // tail stabilisers
  const stabR = wingR.clone();
  stabR.scale.setScalar(0.42);
  stabR.position.z = -1.05;
  const stabL = wingL.clone();
  stabL.scale.setScalar(0.42);
  stabL.position.z = -1.05;
  group.add(stabR, stabL);

  // twin vertical fins (shape x = forward, y = up)
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.55, 0);
  finShape.lineTo(-1.3, 0);
  finShape.lineTo(-1.45, 0.85);
  finShape.lineTo(-1.15, 0.85);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.05, bevelEnabled: false });
  finGeo.rotateY(-Math.PI / 2);
  [-0.26, 0.26].forEach((x) => {
    const fin = new THREE.Mesh(finGeo, dark);
    fin.position.set(x, 0.1, 0);
    fin.rotation.z = x > 0 ? -0.25 : 0.25;
    group.add(fin);
  });

  // wing-tip lights (follow the section accent)
  const tips = [-2.1, 2.1].map((x) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: accent }));
    m.position.set(x, 0, -0.7);
    group.add(m);
    return m;
  });

  // engine flame + glow
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 0.9, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffa45c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  flame.geometry.translate(0, -0.45, 0);
  flame.rotation.x = Math.PI / 2;
  flame.position.z = -1.3;
  const flameHolder = new THREE.Group();
  flameHolder.add(flame);
  group.add(flameHolder);

  const glowC = document.createElement('canvas');
  glowC.width = glowC.height = 64;
  const g = glowC.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,200,140,1)');
  grd.addColorStop(0.4, 'rgba(255,120,40,0.5)');
  grd.addColorStop(1, 'rgba(255,80,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glowC), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  );
  glow.scale.set(1.3, 1.3, 1);
  glow.position.z = -1.45;
  group.add(glow);

  const engine = new THREE.Object3D();
  engine.position.z = -1.5;
  group.add(engine);

  group.scale.setScalar(0.8);
  return { group, flame: flameHolder, glow, tips, engine };
}

/* ------------------------------------------------------------------
   Text sprite for the skills orbit
------------------------------------------------------------------ */
function makeLabel(text, color) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.font = '600 54px "JetBrains Mono", monospace';
  const w = Math.min(g.measureText(text).width + 70, 500);
  const x = (512 - w) / 2;
  g.fillStyle = 'rgba(12, 10, 30, 0.85)';
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.beginPath();
  g.roundRect(x, 14, w, 100, 50);
  g.fill();
  g.stroke();
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(2.6, 0.65, 1);
  return sp;
}

/* ------------------------------------------------------------------
   Page UI: reveals, counters, nav, card tilt, progress
------------------------------------------------------------------ */
function setupUI() {
  measure();

  gsap.utils.toArray('section:not(#hero) .reveal').forEach((el) => {
    gsap.from(el, {
      y: 60, opacity: 0, duration: 1, ease: 'power3.out',
      scrollTrigger: { trigger: el, start: 'top 88%', toggleActions: 'play none none reverse' },
    });
  });

  // hero fades and lifts away as you start flying
  gsap.to('.hero__inner', {
    opacity: 0, y: -120, ease: 'none',
    scrollTrigger: { trigger: '#hero', start: 'top top', end: 'bottom top', scrub: true },
  });
  gsap.to('.scroll-hint', {
    opacity: 0, ease: 'none',
    scrollTrigger: { trigger: '#hero', start: 'top top', end: '20% top', scrub: true },
  });

  // panels drift slightly for depth
  gsap.utils.toArray('.panel').forEach((p) => {
    gsap.fromTo(p, { y: 60 }, {
      y: -60, ease: 'none',
      scrollTrigger: { trigger: p.closest('.section'), start: 'top bottom', end: 'bottom top', scrub: true },
    });
  });

  // number counters
  document.querySelectorAll('[data-count]').forEach((el) => {
    const end = +el.dataset.count;
    ScrollTrigger.create({
      trigger: el, start: 'top 90%', once: true,
      onEnter: () => {
        const o = { v: 0 };
        gsap.to(o, { v: end, duration: 1.6, ease: 'power2.out', onUpdate: () => (el.textContent = Math.round(o.v)) });
      },
    });
  });

  // active nav link
  const links = [...document.querySelectorAll('.nav__links a')];
  sections.forEach((sec) => {
    ScrollTrigger.create({
      trigger: sec, start: 'top 50%', end: 'bottom 50%',
      onToggle: (self) => {
        if (!self.isActive) return;
        links.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === '#' + sec.id));
      },
    });
  });

  // progress bar
  gsap.to('#progressBar', {
    scaleX: 1, ease: 'none',
    scrollTrigger: { trigger: document.body, start: 'top top', end: 'bottom bottom', scrub: true },
  });

  // 3D tilt on project cards (mouse only)
  if (matchMedia('(pointer: fine)').matches && !reduceMotion) {
    document.querySelectorAll('[data-tilt]').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        gsap.to(card, { rotateY: px * 12, rotateX: -py * 12, duration: 0.5, ease: 'power2.out' });
      });
      card.addEventListener('pointerleave', () => {
        gsap.to(card, { rotateY: 0, rotateX: 0, duration: 0.8, ease: 'elastic.out(1, 0.5)' });
      });
    });
  }

  ScrollTrigger.addEventListener('refresh', measure);
}

function intro() {
  if (reduceMotion) return;
  const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
  tl.from('.hero__title .split', { yPercent: 115, duration: 1.2, stagger: 0.12 })
    .from('#hero .reveal', { y: 30, opacity: 0, duration: 0.9, stagger: 0.1 }, '-=0.8')
    .from('.nav', { y: -30, opacity: 0, duration: 0.8 }, '-=0.9');
}
