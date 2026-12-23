// Event juice: spark bursts, shockwave rings, wind streaks, and the right-click blower vortex.
import * as THREE from 'three';

const MAX_P = 460;
const MAX_RINGS = 18;
const MAX_STREAKS = 72;

const SPARK_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uPixelScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = aSize * uPixelScale * (0.55 + 0.45 * aAlpha);
    gl_PointSize = max(s, 1.5);
    vColor = aColor;
    vAlpha = aAlpha;
  }
`;

const SPARK_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 13.0);
    float halo = exp(-d * d * 3.4) * 0.55;
    float a = (core + halo) * vAlpha;
    if (a < 0.008) discard;
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.55), a);
  }
`;

const RING_VERT = /* glsl */ `
  attribute vec2 aPos;
  attribute vec3 aColor;
  attribute vec3 aRing; // radius, thickness (normalized), alpha
  varying vec2 vLocal;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vThick;
  void main() {
    vec2 world = aPos + position.xy * aRing.x;
    vLocal = position.xy;
    vColor = aColor;
    vAlpha = aRing.z;
    vThick = aRing.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const RING_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying vec2 vLocal;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vThick;
  void main() {
    float r = length(vLocal);
    float ring = smoothstep(vThick, 0.0, abs(r - 1.0));
    float inner = smoothstep(1.0, 0.72, r) * 0.16;
    float a = (ring + inner) * vAlpha;
    if (a < 0.008) discard;
    gl_FragColor = vec4(mix(vColor, vec3(1.0), ring * 0.28), a);
  }
`;

const BLOWER_VERT = /* glsl */ `
  uniform vec2 uPos;
  uniform float uScale;
  varying vec2 vLocal;
  void main() {
    vLocal = position.xy;
    vec2 world = uPos + position.xy * uScale;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const BLOWER_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uStrength;
  uniform vec3 uColor;
  uniform vec3 uColor2;
  varying vec2 vLocal;
  void main() {
    if (uStrength < 0.02) discard;
    float r = length(vLocal);
    float ang = atan(vLocal.y, vLocal.x);
    float a = 0.0;
    // Three swirling arcs.
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float rr = 0.34 + 0.2 * fi;
      float spiral = sin(ang * 2.0 - uTime * 7.5 + fi * 2.1 + r * 3.0);
      float arc = smoothstep(0.35, 1.0, spiral);
      float band = smoothstep(0.07, 0.015, abs(r - rr - 0.04 * sin(uTime * 3.0 + fi)));
      a += arc * band * (0.85 - fi * 0.18);
    }
    // Central cross draft.
    float cross = smoothstep(0.05, 0.0, abs(vLocal.x)) * smoothstep(0.45, 0.05, abs(vLocal.y))
                + smoothstep(0.05, 0.0, abs(vLocal.y)) * smoothstep(0.45, 0.05, abs(vLocal.x));
    a += cross * 0.35;
    float fade = smoothstep(1.0, 0.78, r);
    a *= fade * uStrength;
    if (a < 0.008) discard;
    vec3 col = mix(uColor, uColor2, 0.5 + 0.5 * sin(ang * 3.0 + uTime * 5.0));
    gl_FragColor = vec4(mix(col, vec3(1.0), 0.25), a);
  }
`;

const STREAK_VERT = /* glsl */ `
  attribute vec2 aUv;
  attribute float aAlpha;
  attribute float aTint;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vTint;
  void main() {
    vUv = aUv;
    vAlpha = aAlpha;
    vTint = aTint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STREAK_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColor, uColor2;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vTint;
  void main() {
    float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float along = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.55, vUv.x);
    float core = pow(across, 2.2);
    float a = core * along * vAlpha;
    if (a < 0.006) discard;
    vec3 col = mix(uColor, uColor2, vTint);
    gl_FragColor = vec4(mix(col, vec3(1.0), core * 0.3), a);
  }
`;

function unitQuad() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export function createFx(palette) {
  const group = new THREE.Group();
  const disposables = [];
  const col = (h) => new THREE.Color(h);

  // ----- sparks ------------------------------------------------------------------------------
  const pPos = new Float32Array(MAX_P * 3);
  const pCol = new Float32Array(MAX_P * 3);
  const pSize = new Float32Array(MAX_P);
  const pAlpha = new Float32Array(MAX_P);
  const pGeo = new THREE.BufferGeometry();
  const pPosAttr = new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage);
  const pColAttr = new THREE.BufferAttribute(pCol, 3).setUsage(THREE.DynamicDrawUsage);
  const pSizeAttr = new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage);
  const pAlphaAttr = new THREE.BufferAttribute(pAlpha, 1).setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('position', pPosAttr);
  pGeo.setAttribute('aColor', pColAttr);
  pGeo.setAttribute('aSize', pSizeAttr);
  pGeo.setAttribute('aAlpha', pAlphaAttr);
  pGeo.setDrawRange(0, 0);
  const sparkMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelScale: { value: 60 } },
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
  });
  const sparks = new THREE.Points(pGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.renderOrder = 42;
  group.add(sparks);
  disposables.push(pGeo, sparkMat);

  // CPU particle structs
  const parts = [];
  for (let i = 0; i < MAX_P; i++) {
    parts.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 0.1, grow: 1, r: 1, g: 1, b: 1, grav: 0, drag: 1, alpha: 1, flicker: 0, seed: Math.random() * 6.28 });
  }
  let activeParts = 0;
  let ringCursor = Math.random();

  function spawnP(x, y, vx, vy, life, size, color, opts = {}) {
    if (activeParts >= MAX_P) return;
    const p = parts[activeParts++];
    p.active = true;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = life; p.max = life;
    p.size = size; p.grow = opts.grow ?? 1.0;
    p.r = color.r; p.g = color.g; p.b = color.b;
    p.grav = opts.grav ?? -2.5;
    p.drag = opts.drag ?? 1.8;
    p.alpha = opts.alpha ?? 1.0;
    p.flicker = opts.flicker ?? 0;
    p.seed = Math.random() * 6.28;
  }

  // ----- shockwave rings ---------------------------------------------------------------------
  const MAX_R = MAX_RINGS;
  const rPos = new Float32Array(MAX_R * 2);
  const rCol = new Float32Array(MAX_R * 3);
  const rRing = new Float32Array(MAX_R * 3);
  const ringBase = unitQuad();
  const rGeo = new THREE.InstancedBufferGeometry();
  rGeo.index = ringBase.index;
  rGeo.setAttribute('position', ringBase.getAttribute('position'));
  const rPosAttr = new THREE.InstancedBufferAttribute(rPos, 2).setUsage(THREE.DynamicDrawUsage);
  const rColAttr = new THREE.InstancedBufferAttribute(rCol, 3).setUsage(THREE.DynamicDrawUsage);
  const rRingAttr = new THREE.InstancedBufferAttribute(rRing, 3).setUsage(THREE.DynamicDrawUsage);
  rGeo.setAttribute('aPos', rPosAttr);
  rGeo.setAttribute('aColor', rColAttr);
  rGeo.setAttribute('aRing', rRingAttr);
  rGeo.instanceCount = 0;
  const ringMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
  });
  const ringMesh = new THREE.Mesh(rGeo, ringMat);
  ringMesh.frustumCulled = false;
  ringMesh.renderOrder = 40;
  group.add(ringMesh);
  disposables.push(ringBase, rGeo, ringMat);
  const rings = [];
  for (let i = 0; i < MAX_R; i++) rings.push({ active: false, x: 0, y: 0, r0: 0.2, r1: 1, life: 0, max: 1, width: 0.14, alpha: 1, r: 1, g: 1, b: 1 });

  function spawnRing(x, y, opts = {}) {
    let ring = rings.find((r) => !r.active) ?? rings[0];
    ring.active = true;
    ring.x = x; ring.y = y;
    ring.r0 = opts.r0 ?? 0.25;
    ring.r1 = opts.r1 ?? 1.5;
    ring.life = opts.life ?? 0.55;
    ring.max = ring.life;
    ring.width = opts.width ?? 0.14;
    ring.alpha = opts.alpha ?? 0.9;
    const c = opts.color ?? col(palette.accent);
    ring.r = c.r; ring.g = c.g; ring.b = c.b;
  }

  // ----- blower vortex -----------------------------------------------------------------------
  const blowerMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPos: { value: new THREE.Vector2() },
      uScale: { value: 1.6 },
      uTime: { value: 0 },
      uStrength: { value: 0 },
      uColor: { value: col(palette.floaty) },
      uColor2: { value: col(palette.pipeGlow) },
    },
    vertexShader: BLOWER_VERT,
    fragmentShader: BLOWER_FRAG,
  });
  const blower = new THREE.Mesh(unitQuad(), blowerMat);
  blower.frustumCulled = false;
  blower.renderOrder = 46;
  group.add(blower);
  disposables.push(blower.geometry, blowerMat);

  // ----- wind streaks ------------------------------------------------------------------------
  const windBase = unitQuad();
  const wPos = new Float32Array(MAX_STREAKS * 4 * 3);
  const wUv = new Float32Array(MAX_STREAKS * 4 * 2);
  const wAlpha = new Float32Array(MAX_STREAKS * 4);
  const wTint = new Float32Array(MAX_STREAKS * 4);
  const wIdx = new Uint16Array(MAX_STREAKS * 6);
  for (let i = 0; i < MAX_STREAKS; i++) {
    wIdx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    wUv.set([0, 0, 0, 1, 1, 1, 1, 0], i * 8);
  }
  const wGeo = new THREE.BufferGeometry();
  const wPosAttr = new THREE.BufferAttribute(wPos, 3).setUsage(THREE.DynamicDrawUsage);
  const wUvAttr = new THREE.BufferAttribute(wUv, 2).setUsage(THREE.DynamicDrawUsage);
  const wAlphaAttr = new THREE.BufferAttribute(wAlpha, 1).setUsage(THREE.DynamicDrawUsage);
  const wTintAttr = new THREE.BufferAttribute(wTint, 1).setUsage(THREE.DynamicDrawUsage);
  wGeo.setAttribute('position', wPosAttr);
  wGeo.setAttribute('aUv', wUvAttr);
  wGeo.setAttribute('aAlpha', wAlphaAttr);
  wGeo.setAttribute('aTint', wTintAttr);
  wGeo.setIndex(new THREE.BufferAttribute(wIdx, 1));
  const windMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: col(palette.accent) },
      uColor2: { value: col(palette.fluidEdge ?? palette.mossGlow) },
    },
    vertexShader: STREAK_VERT,
    fragmentShader: STREAK_FRAG,
  });
  const windMesh = new THREE.Mesh(wGeo, windMat);
  windMesh.frustumCulled = false;
  windMesh.renderOrder = 38;
  group.add(windMesh);
  disposables.push(wGeo, windMat);
  const streaks = [];
  for (let i = 0; i < MAX_STREAKS; i++) {
    streaks.push({
      x: (Math.random() - 0.5) * 30,
      y: (Math.random() - 0.5) * 18,
      len: 0.8 + Math.random() * 2.2,
      width: 0.02 + Math.random() * 0.045,
      speed: 0.75 + Math.random() * 0.9,
      alpha: 0.25 + Math.random() * 0.55,
      tint: Math.random(),
      idle: Math.random(),
    });
  }
  let windInited = false;

  // ----- FX presets --------------------------------------------------------------------------
  const C = {
    goo: col(palette.goo), gooHi: col(palette.gooHi), gooDark: col(palette.gooDark),
    floaty: col(palette.floaty), floatyHi: col(palette.floatyHi),
    accent: col(palette.accent), spark: col(palette.spark ?? palette.fluidHi),
    fluid: col(palette.fluid), fluidHi: col(palette.fluidHi), fluidEdge: col(palette.fluidEdge),
    pipeGlow: col(palette.pipeGlow), hot: col('#ff6a2c'), white: col('#ffffff'),
    acid: col(palette.acid ?? palette.fluid), deep: col(palette.fluidDeep),
  };

  function burst(kind, x, y, extra = {}) {
    switch (kind) {
      case 'build': {
        spawnRing(x, y, { r0: 0.25, r1: 1.25, life: 0.45, width: 0.12, alpha: 0.85, color: C.gooHi });
        const n = 14;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
          const s = 1.2 + Math.random() * 2.4;
          spawnP(x, y, Math.cos(a) * s, Math.sin(a) * s + 0.5, 0.32 + Math.random() * 0.32, 0.075 + Math.random() * 0.075, i % 3 === 0 ? C.accent : C.gooHi, { grav: -3.4, drag: 2.4 });
        }
        break;
      }
      case 'break': {
        spawnRing(x, y, { r0: 0.2, r1: 1.6, life: 0.5, width: 0.16, alpha: 0.9, color: C.hot });
        const n = 20;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const s = 1.8 + Math.random() * 3.6;
          spawnP(x, y, Math.cos(a) * s, Math.sin(a) * s + 1.0, 0.38 + Math.random() * 0.45, 0.08 + Math.random() * 0.08, i % 4 === 0 ? C.accent : i % 3 === 0 ? C.hot : C.goo, { grav: -7.5, drag: 1.2 });
        }
        break;
      }
      case 'collect': {
        spawnRing(x, y, { r0: 0.3, r1: 2.1, life: 0.6, width: 0.11, alpha: 0.95, color: C.pipeGlow });
        spawnRing(x, y, { r0: 0.15, r1: 1.15, life: 0.4, width: 0.16, alpha: 0.8, color: C.white });
        const n = 22;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + Math.random();
          const s = 1.4 + Math.random() * 3.4;
          spawnP(x, y, Math.cos(a) * s, Math.sin(a) * s + 0.8, 0.45 + Math.random() * 0.5, 0.08 + Math.random() * 0.10, i % 2 === 0 ? C.spark : C.pipeGlow, { grav: -1.2, drag: 1.6, grow: 0.8 });
        }
        break;
      }
      case 'connected': {
        spawnRing(x, y, { r0: 0.5, r1: 3.2, life: 0.85, width: 0.09, alpha: 1.0, color: C.pipeGlow });
        spawnRing(x, y, { r0: 0.2, r1: 1.9, life: 0.6, width: 0.13, alpha: 0.85, color: C.accent });
        for (let i = 0; i < 26; i++) {
          const a = (i / 26) * Math.PI * 2;
          const s = 2.2 + Math.random() * 3.8;
          spawnP(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.55 + Math.random() * 0.6, 0.09 + Math.random() * 0.1, i % 2 ? C.pipeGlow : C.white, { grav: 0.4, drag: 1.4 });
        }
        break;
      }
      case 'contact': {
        spawnRing(x, y, { r0: 0.2, r1: 1.2, life: 0.4, width: 0.13, alpha: 0.7, color: C.pipeGlow });
        break;
      }
      case 'disconnected': {
        spawnRing(x, y, { r0: 0.5, r1: 2.0, life: 0.55, width: 0.1, alpha: 0.6, color: C.gooHi });
        break;
      }
      case 'lost': {
        spawnRing(x, y, { r0: 0.3, r1: 2.0, life: 0.7, width: 0.14, alpha: 0.95, color: C.acid });
        for (let i = 0; i < 22; i++) {
          const a = -Math.PI * 0.5 + (Math.random() - 0.5) * 2.2;
          const s = 1.6 + Math.random() * 3.2;
          spawnP(x, y, Math.cos(a) * s, Math.abs(Math.sin(a)) * s + 0.8, 0.5 + Math.random() * 0.5, 0.08 + Math.random() * 0.11, i % 2 ? C.acid : C.goo, { grav: -6.5, drag: 1.0 });
        }
        break;
      }
      case 'drop': {
        spawnRing(x, y, { r0: 0.2, r1: 0.95, life: 0.32, width: 0.15, alpha: 0.55, color: C.gooHi });
        for (let i = 0; i < 7; i++) {
          const a = Math.random() * Math.PI * 2;
          spawnP(x, y, Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0.3, 0.06, C.goo, { grav: -4, drag: 2 });
        }
        break;
      }
      case 'undo': {
        spawnRing(x, y, { r0: 0.7, r1: 0.15, life: 0.35, width: 0.16, alpha: 0.7, color: C.accent });
        break;
      }
      case 'packetfail': {
        spawnRing(x, y, { r0: 0.2, r1: 1.0, life: 0.4, width: 0.15, alpha: 0.6, color: C.hot });
        break;
      }
      default:
        break;
    }
  }

  function update(dt, time, windVec, pixelScale, blowerState) {
    // ----- sparks -----------------------------------------------------------------------------
    let n = 0;
    for (let i = 0; i < activeParts; i++) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += p.grav * dt;
      const damp = Math.exp(-p.drag * dt);
      p.vx *= damp; p.vy *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const frac = p.life / p.max;
      pPos[n * 3] = p.x; pPos[n * 3 + 1] = p.y; pPos[n * 3 + 2] = 0;
      pCol[n * 3] = p.r; pCol[n * 3 + 1] = p.g; pCol[n * 3 + 2] = p.b;
      pSize[n] = p.size * (1.0 + (p.grow - 1.0) * (1 - frac));
      let a = Math.pow(Math.max(frac, 0), 0.75) * p.alpha;
      if (p.flicker > 0) a *= 0.55 + 0.45 * Math.sin(time * 26 + p.seed);
      pAlpha[n] = a;
      n++;
      // compact
      if (n - 1 !== i) {
        parts[i] = parts[n - 1];
        parts[n - 1] = p;
        i--;
      }
    }
    activeParts = n;
    pGeo.setDrawRange(0, n);
    if (n > 0) {
      pPosAttr.needsUpdate = true;
      pColAttr.needsUpdate = true;
      pSizeAttr.needsUpdate = true;
      pAlphaAttr.needsUpdate = true;
    }
    sparkMat.uniforms.uPixelScale.value = pixelScale;

    // ----- rings ------------------------------------------------------------------------------
    let rn = 0;
    ringMat.uniforms.uTime.value = time;
    for (let i = 0; i < MAX_R; i++) {
      const r = rings[i];
      if (!r.active) continue;
      r.life -= dt;
      if (r.life <= 0) { r.active = false; continue; }
      const k = 1 - r.life / r.max;
      const e = 1 - Math.pow(1 - k, 3);
      const radius = r.r0 + (r.r1 - r.r0) * e;
      const alpha = Math.pow(1 - k, 1.5) * r.alpha;
      rPos[rn * 2] = r.x; rPos[rn * 2 + 1] = r.y;
      rCol[rn * 3] = r.r; rCol[rn * 3 + 1] = r.g; rCol[rn * 3 + 2] = r.b;
      rRing[rn * 3] = Math.max(radius, 0.02);
      rRing[rn * 3 + 1] = Math.max(0.02, r.width * (0.6 + 0.4 * (1 - k)));
      rRing[rn * 3 + 2] = alpha;
      rn++;
    }
    rGeo.instanceCount = rn;
    if (rn > 0) {
      rPosAttr.needsUpdate = true;
      rColAttr.needsUpdate = true;
      rRingAttr.needsUpdate = true;
    }

    // ----- blower vortex ----------------------------------------------------------------------
    if (blowerState && blowerState.active) {
      blower.visible = true;
      blowerMat.uniforms.uPos.value.set(blowerState.x, blowerState.y);
      blowerMat.uniforms.uTime.value = time;
      blowerMat.uniforms.uStrength.value = Math.min(1, blowerState.strength ?? 1);
    } else {
      blower.visible = false;
    }

    // ----- wind streaks -----------------------------------------------------------------------
    const wm = Math.hypot(windVec[0], windVec[1]);
    if (wm < 0.22) {
      windMesh.visible = false;
    } else {
      windMesh.visible = true;
      const dx = windVec[0] / wm, dy = windVec[1] / wm;
      const px = -dy, py = dx;
      const strength = Math.min(1, Math.max(0, (wm - 0.25) / 3.0));
      if (!windInited) {
        windInited = true;
        for (const s of streaks) {
          s.x = dx * ((Math.random() - 0.5) * 26) - dy * ((Math.random() - 0.5) * 16);
          s.y = dy * ((Math.random() - 0.5) * 26) + dx * ((Math.random() - 0.5) * 16);
        }
      }
      // Gentle global drift even if wind vector changes direction between levels.
      for (let i = 0; i < MAX_STREAKS; i++) {
        const s = streaks[i];
        const slow = 0.4 + s.speed * 0.8;
        const vx = windVec[0] * slow * 1.5;
        const vy = windVec[1] * slow * 1.5;
        s.x += vx * dt;
        s.y += vy * dt;
        // wrap inside a world-space box using wind-aligned coordinates
        const along = s.x * dx + s.y * dy;
        const across = s.x * px + s.y * py;
        let a2 = along, c2 = across;
        if (a2 > 14) a2 -= 28;
        if (a2 < -14) a2 += 28;
        if (c2 > 9) c2 -= 18;
        if (c2 < -9) c2 += 18;
        s.x = dx * a2 + px * c2;
        s.y = dy * a2 + py * c2;

        const fadeAcross = Math.min(1, (9 - Math.abs(c2)) / 2.2);
        const alpha = s.alpha * strength * 0.72 * Math.max(0, fadeAcross);
        const len = s.len * (0.8 + strength * 0.9) * (0.6 + s.speed * 0.5);
        const hw = s.width * (0.7 + strength * 0.5);
        const hx = s.x + dx * len * 0.5, hy = s.y + dy * len * 0.5;
        const tx = s.x - dx * len * 0.5, ty = s.y - dy * len * 0.5;
        const v = i * 4;
        // head-left, head-right, tail-right, tail-left
        wPos[v * 3] = hx + px * hw; wPos[v * 3 + 1] = hy + py * hw; wPos[v * 3 + 2] = 0;
        wPos[(v + 1) * 3] = hx - px * hw; wPos[(v + 1) * 3 + 1] = hy - py * hw; wPos[(v + 1) * 3 + 2] = 0;
        wPos[(v + 2) * 3] = tx - px * hw * 0.2; wPos[(v + 2) * 3 + 1] = ty - py * hw * 0.2; wPos[(v + 2) * 3 + 2] = 0;
        wPos[(v + 3) * 3] = tx + px * hw * 0.2; wPos[(v + 3) * 3 + 1] = ty + py * hw * 0.2; wPos[(v + 3) * 3 + 2] = 0;
        wAlpha[v] = alpha; wAlpha[v + 1] = alpha; wAlpha[v + 2] = alpha; wAlpha[v + 3] = alpha;
        wTint[v] = s.tint; wTint[v + 1] = s.tint; wTint[v + 2] = s.tint; wTint[v + 3] = s.tint;
      }
      wPosAttr.needsUpdate = true;
      wAlphaAttr.needsUpdate = true;
      wTintAttr.needsUpdate = true;
    }
  }

  function reset() {
    for (let i = 0; i < activeParts; i++) parts[i].active = false;
    activeParts = 0;
    for (const r of rings) r.active = false;
    windInited = false;
  }

  group.userData = {
    update,
    burst,
    ring: spawnRing,
    reset,
    dispose() {
      for (const d of disposables) d.dispose && d.dispose();
    },
  };
  return group;
}