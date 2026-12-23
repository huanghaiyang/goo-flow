// Instanced goo blobs: one draw call for every free / held / built / anchor goo.
// The CPU physics exports a 2x2 deformation gradient per node (F = R(theta) * diag(sx, sy)),
// and the vertex shader applies it to the unit blob, so squash & stretch and rigid rotation
// come straight from the Rust solver.
import * as THREE from 'three';

const MAX_INST = 192;

const BLOB_VERT = /* glsl */ `
  attribute vec2 aPos;
  attribute vec4 aF;
  attribute vec4 aParams; // radius, state, variant, seed
  attribute vec4 aExtra;  // stress, impact, phase, order
  uniform float uTime;
  varying vec2 vLocal;
  varying vec4 vParams;
  varying vec4 vExtra;
  void main() {
    vec2 local = position.xy;
    float variant = aParams.z;
    float ph = aExtra.z;
    float ang = atan(local.y, local.x);
    float wob = 0.030 * sin(uTime * 2.0 + ph + ang * 3.0)
              + 0.016 * sin(uTime * 3.2 + ph * 1.7 - ang * 5.0);
    wob += aExtra.y * 0.10 * sin(uTime * 15.0 + ph * 2.0 + ang * 4.0);
    wob += aExtra.x * 0.035 * sin(uTime * 5.5 + ph + ang * 2.0);
    if (variant > 1.5) wob *= 0.3;
    vec2 lp = local * (1.0 + wob * 0.5);
    mat2 F = mat2(aF.x, aF.y, aF.z, aF.w);
    vec2 world = aPos + F * (lp * aParams.x);
    vLocal = local;
    vParams = aParams;
    vExtra = aExtra;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const BLOB_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uGoo, uGooHi, uGooDark;
  uniform vec3 uFloat, uFloatHi, uFloatDark;
  uniform vec3 uAnchorBase, uAnchorHi, uAccent, uPipeGlow;
  varying vec2 vLocal;
  varying vec4 vParams;
  varying vec4 vExtra;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    float r = length(vLocal);
    float ang = atan(vLocal.y, vLocal.x);
    float state = vParams.y;
    float variant = vParams.z;
    float stress = vExtra.x;
    float impact = vExtra.y;
    float ph = vExtra.z;
    float t = uTime;

    float edge = 1.0 + 0.028 * sin(ang * 3.0 + t * 2.1 + ph)
                     + 0.016 * sin(ang * 5.0 - t * 2.9 + ph * 2.0);
    edge += impact * 0.08 * sin(ang * 5.0 + t * 21.0);
    float d = r - edge;
    float aa = fwidth(d) * 1.15 + 0.0005;
    float alpha = 1.0 - smoothstep(-aa, aa, d);
    if (alpha < 0.015) discard;

    bool isAnchor = variant > 1.5;
    bool isFloaty = variant > 0.5 && variant < 1.5;

    if (isAnchor) {
      bool isSource = variant > 2.5;
      vec3 base = mix(uAnchorBase, uAnchorHi, smoothstep(-0.9, 0.65, vLocal.y));
      float sph = smoothstep(0.15, 0.95, r);
      base = mix(base, uAnchorBase * 0.42, sph * 0.8);
      float hl = smoothstep(0.32, 0.0, length((vLocal - vec2(-0.3, 0.34)) * vec2(1.0, 1.15)));
      base = mix(base, uAnchorHi, hl * 0.45);
      float pulse = 0.62 + 0.38 * sin(t * 2.4 + ph);
      // Rotating mechanical ring + rune ticks.
      float ring = smoothstep(0.075, 0.025, abs(r - 0.84));
      float tickA = fract((ang + t * 0.32) / 6.2831853 * (isSource ? 10.0 : 8.0) + 0.15);
      float ticks = smoothstep(0.42, 0.5, tickA) * smoothstep(0.86, 0.92, r) * smoothstep(1.0, 0.95, r);
      float innerRing = smoothstep(0.045, 0.015, abs(r - 0.58)) * (isSource ? 1.0 : 0.45);
      vec3 gc = isSource ? uPipeGlow : uAccent;
      float glow = ring * (isSource ? 0.85 : 0.6) + ticks * 0.62 + innerRing * 0.5;
      vec3 col = base + gc * glow * (0.65 + 0.35 * pulse);
      // Source anchors keep a brighter heart.
      if (isSource) {
        float heart = smoothstep(0.34, 0.0, r) * (0.5 + 0.5 * pulse);
        col += gc * heart * 0.34;
      }
      gl_FragColor = vec4(col, alpha);
      return;
    }

    vec3 base = isFloaty ? uFloat : uGoo;
    vec3 hi = isFloaty ? uFloatHi : uGooHi;
    vec3 dark = isFloaty ? uFloatDark : uGooDark;

    float y = clamp(vLocal.y, -1.0, 1.0);
    vec3 body = mix(dark, base, smoothstep(-0.95, 0.25, y));
    body = mix(body, mix(base, hi, 0.42), smoothstep(0.12, 0.95, y));

    // Inner mottled jelly swirls (slowly churning viscous interior).
    float n = vnoise(vLocal * 2.6 + vec2(ph * 2.0, ph - t * 0.30));
    float n2 = vnoise(vLocal * 4.6 - vec2(t * 0.24, ph * 1.3));
    body += mix(base, hi, 0.5) * (0.12 * smoothstep(0.45, 0.8, n) - 0.11 * smoothstep(0.55, 0.85, n2));

    // Wandering wet sheen band across the belly.
    float sheen = smoothstep(0.55, 0.0, abs(vLocal.y + 0.16 - 0.08 * sin(t * 1.3 + ph) + 0.22 * vLocal.x));
    body += hi * sheen * 0.075 * (0.55 + 0.45 * sin(t * 0.9 + ph * 1.7));

    // Subsurface bounce along the lower rim.
    float bounce = smoothstep(0.35, 0.95, r) * smoothstep(0.15, -0.9, y);
    body += (isFloaty ? uFloatHi : base) * bounce * 0.30;

    // Main specular highlight + tiny glint.
    float hl = smoothstep(0.36, 0.02, length((vLocal - vec2(-0.32, 0.36)) * vec2(1.0, 1.25)));
    body = mix(body, hi, hl * (isFloaty ? 0.88 : 0.78));
    float gl2 = smoothstep(0.10, 0.0, length(vLocal - vec2(0.26, 0.52)));
    body += hi * gl2 * 0.36;

    if (isFloaty) {
      // Trapped luminous bubbles drifting upward.
      float bsp = vnoise(vLocal * 3.4 + vec2(ph * 3.1, t * 0.55));
      float bubbles = smoothstep(0.70, 0.86, bsp) * smoothstep(0.95, 0.4, r);
      body = mix(body, uFloatHi, bubbles * 0.78);
      float aura = smoothstep(0.25, 1.0, r);
      body += uFloat * 0.12 * aura;
      float wisp = smoothstep(0.5, 0.9, vnoise(vLocal * 2.0 + vec2(t * 0.35, ph * 4.0)));
      body += uFloatHi * wisp * 0.08;
    }

    // Volume shading at the silhouette.
    float rim = smoothstep(0.62, 1.02, r);
    body = mix(body, dark, rim * 0.36);
    body += hi * smoothstep(0.88, 1.0, r) * 0.14;

    // Tension heat tint (from the Rust solver's node stress).
    body = mix(body, vec3(1.0, 0.36, 0.16), smoothstep(0.5, 1.0, stress) * 0.30);

    // Built goo is a little denser than free goo.
    if (state > 1.5 && state < 2.5) {
      body *= 0.94;
    }

    // Held goo gets a pulsing bright rim.
    if (state > 0.5 && state < 1.5) {
      float sel = smoothstep(0.80, 1.0, r) * (0.65 + 0.35 * sin(t * 6.0));
      body = mix(body, hi, sel * 0.55);
      body += uAccent * sel * 0.40;
    }

    gl_FragColor = vec4(body, alpha);
  }
`;

const GLOW_VERT = /* glsl */ `
  attribute vec2 aPos;
  attribute vec3 aColor;
  attribute vec2 aGlow; // radius, intensity
  attribute float aPhase;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vInt;
  varying float vPulse;
  void main() {
    vec2 world = aPos + position.xy * aGlow.x;
    vUv = position.xy;
    vColor = aColor;
    vInt = aGlow.y;
    vPulse = 0.78 + 0.22 * sin(uTime * 2.3 + aPhase);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const GLOW_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uWhite;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vInt;
  varying float vPulse;
  void main() {
    float d = length(vUv);
    float halo = pow(smoothstep(1.0, 0.0, d), 2.7);
    float ring = smoothstep(0.055, 0.0, abs(d - 0.42));
    float a = (halo * 0.82 + ring * 0.55) * vInt * vPulse;
    if (a < 0.004) discard;
    vec3 c = mix(vColor, uWhite, 0.22);
    gl_FragColor = vec4(c, a);
  }
`;

function unitQuad(half) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array([
    -half, -half, 0,
    half, -half, 0,
    half, half, 0,
    -half, half, 0,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

export function createBlobs(palette) {
  const group = new THREE.Group();
  const baseGeo = unitQuad(1.16);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseGeo.index;
  geo.setAttribute('position', baseGeo.getAttribute('position'));
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 2), 2);
  const aF = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 4), 4);
  const aParams = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 4), 4);
  const aExtra = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 4), 4);
  for (const a of [aPos, aF, aParams, aExtra]) a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPos', aPos);
  geo.setAttribute('aF', aF);
  geo.setAttribute('aParams', aParams);
  geo.setAttribute('aExtra', aExtra);
  geo.instanceCount = 0;

  const anchorBase = new THREE.Color(palette.rockDark).lerp(new THREE.Color(palette.pipeBase), 0.42);
  const anchorHi = new THREE.Color(palette.pipeHi).lerp(new THREE.Color(palette.pipeBase), 0.35);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uGoo: { value: new THREE.Color(palette.goo) },
      uGooHi: { value: new THREE.Color(palette.gooHi) },
      uGooDark: { value: new THREE.Color(palette.gooDark) },
      uFloat: { value: new THREE.Color(palette.floaty) },
      uFloatHi: { value: new THREE.Color(palette.floatyHi) },
      uFloatDark: { value: new THREE.Color(palette.floatyDark) },
      uAnchorBase: { value: anchorBase },
      uAnchorHi: { value: anchorHi },
      uAccent: { value: new THREE.Color(palette.accent) },
      uPipeGlow: { value: new THREE.Color(palette.pipeGlow) },
    },
    vertexShader: BLOB_VERT,
    fragmentShader: BLOB_FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.position.z = 2.0;
  mesh.renderOrder = 20;
  group.add(mesh);

  // ----- additive aura layer -----------------------------------------------------------------
  const glowBase = unitQuad(1.0);
  const glowGeo = new THREE.InstancedBufferGeometry();
  glowGeo.index = glowBase.index;
  glowGeo.setAttribute('position', glowBase.getAttribute('position'));
  const gPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 2), 2);
  const gColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 3), 3);
  const gGlow = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST * 2), 2);
  const gPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INST), 1);
  for (const a of [gPos, gColor, gGlow, gPhase]) a.setUsage(THREE.DynamicDrawUsage);
  glowGeo.setAttribute('aPos', gPos);
  glowGeo.setAttribute('aColor', gColor);
  glowGeo.setAttribute('aGlow', gGlow);
  glowGeo.setAttribute('aPhase', gPhase);
  glowGeo.instanceCount = 0;

  const glowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uWhite: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: GLOW_VERT,
    fragmentShader: GLOW_FRAG,
  });
  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.frustumCulled = false;
  glowMesh.position.z = 1.72;
  glowMesh.renderOrder = 8;
  group.add(glowMesh);

  let blobCount = 0;
  let glowCount = 0;

  function update(memory, nodesPtr, nodeCount, time) {
    mat.uniforms.uTime.value = time;
    glowMat.uniforms.uTime.value = time;
    blobCount = 0;
    glowCount = 0;
    if (!nodeCount || !nodesPtr) {
      geo.instanceCount = 0;
      glowGeo.instanceCount = 0;
      return;
    }
    const f = new Float32Array(memory.buffer, nodesPtr, nodeCount * 16);
    const P = aPos.array;
    const F = aF.array;
    const Q = aParams.array;
    const X = aExtra.array;
    const GP = gPos.array;
    const GC = gColor.array;
    const GG = gGlow.array;
    const GPH = gPhase.array;

    for (let i = 0; i < nodeCount; i++) {
      const o = i * 16;
      const state = f[o + 5];
      const variant = f[o + 6];
      if (state === 6 || state === 5 || state === 4) continue; // lost / saved / transit
      const x = f[o];
      const y = f[o + 1];
      const radius = f[o + 4];
      const seed = f[o + 7];
      const stress = f[o + 12];
      const impact = f[o + 14];
      const phase = f[o + 15];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

      const isAnchor = variant === 2 || variant === 3;
      const isFloaty = variant === 1;

      if (blobCount < MAX_INST) {
        const b = blobCount;
        P[b * 2] = x;
        P[b * 2 + 1] = y;
        F[b * 4] = f[o + 8];
        F[b * 4 + 1] = f[o + 9];
        F[b * 4 + 2] = f[o + 10];
        F[b * 4 + 3] = f[o + 11];
        Q[b * 4] = radius;
        Q[b * 4 + 1] = state;
        Q[b * 4 + 2] = variant;
        Q[b * 4 + 3] = seed;
        X[b * 4] = stress;
        X[b * 4 + 1] = impact;
        X[b * 4 + 2] = phase;
        X[b * 4 + 3] = 0;
        blobCount++;
      }

      // Aura layer: anchors, floaties, held goo, and highly stressed goo.
      let aura = 0;
      let ar = radius, ag = radius, ab = radius, intensity = 0;
      if (isAnchor) {
        const src = variant === 3;
        if (src) { ar = 0.32; ag = 1.0; ab = 1.0; intensity = 0.72; }
        else { ar = 0.85; ag = 0.92; ab = 0.6; intensity = 0.42; }
        // use palette accent/pipe glow converted to rgb via colors below
        aura = 2;
      } else if (state === 1) {
        ar = 1.0; ag = 0.92; ab = 0.66; intensity = 0.62; aura = 1;
      } else if (isFloaty) {
        ar = 0.42; ag = 0.95; ab = 1.0; intensity = 0.48; aura = 1;
      } else if (stress > 0.72) {
        ar = 1.0; ag = 0.42; ab = 0.2; intensity = Math.min(0.5, (stress - 0.72) * 1.6); aura = 1;
      }
      if (aura && glowCount < MAX_INST) {
        const g = glowCount;
        GP[g * 2] = x;
        GP[g * 2 + 1] = y;
        if (aura === 2) {
          const c = variant === 3 ? glowMat.userData.sourceColor : glowMat.userData.anchorColor;
          GC[g * 3] = c.r; GC[g * 3 + 1] = c.g; GC[g * 3 + 2] = c.b;
        } else {
          GC[g * 3] = ar; GC[g * 3 + 1] = ag; GC[g * 3 + 2] = ab;
        }
        GG[g * 2] = radius * (variant === 3 ? 3.6 : isAnchor ? 2.6 : state === 1 ? 2.9 : isFloaty ? 2.5 : 2.2);
        GG[g * 2 + 1] = intensity;
        GPH[g] = phase;
        glowCount++;
      }
    }

    geo.instanceCount = blobCount;
    glowGeo.instanceCount = glowCount;
    aPos.needsUpdate = true;
    aF.needsUpdate = true;
    aParams.needsUpdate = true;
    aExtra.needsUpdate = true;
    gPos.needsUpdate = true;
    gColor.needsUpdate = true;
    gGlow.needsUpdate = true;
    gPhase.needsUpdate = true;
  }

  // Stash palette colours for the aura path.
  glowMat.userData.sourceColor = new THREE.Color(palette.pipeGlow);
  glowMat.userData.anchorColor = new THREE.Color(palette.accent);

  group.userData = {
    update,
    stats: () => ({ blobs: blobCount, glows: glowCount }),
    dispose() {
      baseGeo.dispose();
      geo.dispose();
      mat.dispose();
      glowBase.dispose();
      glowGeo.dispose();
      glowMat.dispose();
    },
  };

  return group;
}