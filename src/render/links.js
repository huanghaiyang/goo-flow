// Dynamic sinew ribbons (XPBD distance constraints made visible), glowing flow packets,
// and the build-target preview (ghost blob + candidate links + candidate rings).
import * as THREE from 'three';

const MAX_LINKS = 140;
const SEG = 20;

const LINK_VERT = /* glsl */ `
  attribute vec2 aUv;
  attribute vec4 aInfo;  // stress, heat, flow, phase
  attribute vec4 aStyle; // restLength, floatyFlag, flowDirSign, age
  attribute vec4 aPulse; // u0, amp0, u1, amp1 — packets squeezing through this strand
  varying vec2 vUv;
  varying vec4 vInfo;
  varying vec4 vStyle;
  varying vec4 vPulse;
  void main() {
    vUv = aUv;
    vInfo = aInfo;
    vStyle = aStyle;
    vPulse = aPulse;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LINK_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uFiberDark, uFiber, uFiberHi;
  uniform vec3 uFloatDark, uFloat, uFloatHi;
  uniform vec3 uFlow, uFlowGlow, uStress;
  varying vec2 vUv;
  varying vec4 vInfo;
  varying vec4 vStyle;
  varying vec4 vPulse;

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
    float across = abs(vUv.y) * 2.0;   // 0 = centre, 1 = body edge, up to 2 = soft gel halo
    float yn = clamp(vUv.y * 2.0, -1.0, 1.0);
    float fFlag = vStyle.y;
    vec3 base = mix(uFiberDark, uFiber, 0.62);
    vec3 hi = uFiberHi;
    vec3 dark = uFiberDark;
    base = mix(base, mix(uFloatDark, uFloat, 0.62), fFlag);
    hi = mix(hi, uFloatHi, fFlag);
    dark = mix(dark, uFloatDark, fFlag);

    float body = smoothstep(1.04, 0.80, across);
    float profile = sqrt(max(0.0, 1.0 - yn * yn));   // cylindrical gel cross-section
    // Sign of the packet travel along this strand (+1 = l.a -> l.b, -1 = l.b -> l.a), so every
    // flow ripple / inner drift / lit wave runs downstream toward the pipe instead of backwards.
    float flowSgn = vStyle.z < 0.0 ? -1.0 : 1.0;

    // Slowly churning inner mucus: noise stretched along the strand, drifting downstream.
    float sw = vnoise(vec2(vUv.x * 2.6 * flowSgn - uTime * 0.28 + vInfo.w, vUv.y * 1.6 + vInfo.w * 1.3));
    float sw2 = vnoise(vec2(vUv.x * 6.2 * flowSgn - uTime * 0.45, vUv.y * 2.4 - vInfo.w));
    vec3 col = mix(dark, base, 0.30 + 0.70 * profile);
    col += mix(base, hi, 0.55) * ((sw - 0.5) * 0.34 - (sw2 - 0.5) * 0.20);

    // Wet specular streak riding the upper flank + soft bounce light on the lower rim.
    float streak = exp(-pow((yn - 0.34) * 3.1, 2.0)) * (0.70 + 0.30 * sin(vUv.x * 9.0 * flowSgn - uTime * 1.4 + vInfo.w));
    col = mix(col, hi, streak * 0.70);
    // Darker belly just under the highlight gives the strand a rounder, tube-like volume.
    float belly = exp(-pow((yn + 0.52) * 3.4, 2.0));
    col = mix(col, dark, belly * 0.14);
    float bounce = smoothstep(-1.0, -0.2, yn) * smoothstep(0.15, 0.95, across);
    col += base * bounce * 0.22;
    col += hi * smoothstep(0.86, 1.0, across) * 0.16;

    // Tension: fibre heats toward orange as stress rises.
    float st = smoothstep(0.5, 1.0, vInfo.x);
    col = mix(col, uStress, st * 0.55);

    // Flow: warm peristaltic light pulses sliding along the strand as packets are swallowed.
    // Keep the amber gel body readable (shading follows the cylinder profile instead of clipping
    // to flat white), so "flowing" reads as lit syrup rather than a neon tube.
    float fl = vInfo.z;
    float wave = 0.5 + 0.5 * sin(vUv.x * 11.0 * flowSgn - uTime * 9.5 + vInfo.w * 3.0);
    float lit = clamp(fl * (0.42 + 0.58 * wave), 0.0, 1.0);
    vec3 flowTint = mix(uFlow, base, 0.42);
    col = mix(col, flowTint, lit * (0.30 + 0.42 * profile));
    col += mix(uFlowGlow, base, 0.35) * lit * (0.08 + 0.20 * wave) * (0.40 + 0.60 * profile);

    // A captured goo physically crawling through this strand: a moving hot spot right where the
    // packet is, plus the local swelling the vertex shader paints around the same u.
    float pl = 0.0;
    if (vPulse.y > 0.01) {
      float dp0 = (vUv.x - vPulse.x) / 0.075;
      pl += vPulse.y * exp(-dp0 * dp0);
    }
    if (vPulse.w > 0.01) {
      float dp1 = (vUv.x - vPulse.z) / 0.075;
      pl += vPulse.w * exp(-dp1 * dp1);
    }
    pl = clamp(pl, 0.0, 1.0);
    col = mix(col, mix(uFlow, hi, 0.30), pl * (0.30 + 0.34 * profile));
    col += uFlowGlow * pl * (0.12 + 0.18 * profile);

    // About to snap: rapid hot flicker.
    float ht = vInfo.y;
    float flick = 0.5 + 0.5 * sin(uTime * 25.0 + vInfo.w * 7.0 + vUv.x * 6.0);
    col += uStress * ht * flick * 0.55;

    // Soft gel halo bleeding outside the strand body (glues fibres visually into the blobs).
    float halo = smoothstep(2.0, 0.80, across) * (1.0 - body);
    vec3 haloCol = mix(mix(base, hi, 0.35), mix(uFlowGlow, base, 0.55), clamp(fl * 0.85 + pl * 0.5, 0.0, 1.0));
    float haloA = halo * (0.17 + 0.11 * fl + 0.10 * ht + 0.12 * pl);
    vec3 outCol = mix(haloCol, col, body);
    float alpha = max(body, haloA);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(outCol, alpha);
  }
`;

const PACKET_VERT = /* glsl */ `
  attribute vec2 aPos;
  attribute vec4 aData;  // radius, variant, seed, progress
  attribute vec2 aExtra; // speedNorm, phase
  uniform float uTime;
  varying vec2 vLocal;
  varying vec4 vData;
  varying float vPhase;
  void main() {
    vec2 local = position.xy; // spans about +-1.45
    float ph = aExtra.y;
    float ang = atan(local.y, local.x);
    float wob = 0.055 * sin(uTime * 9.0 + ph + ang * 3.0) + 0.03 * sin(uTime * 13.0 + ph * 1.7 - ang * 2.0);
    vec2 world = aPos + local * (1.0 + wob) * aData.x;
    vLocal = local;
    vData = aData;
    vPhase = ph;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const PACKET_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uGoo, uGooHi, uGooDark;
  uniform vec3 uFloat, uFloatHi, uFloatDark;
  uniform vec3 uWhite;
  varying vec2 vLocal;
  varying vec4 vData;
  varying float vPhase;
  void main() {
    float r = length(vLocal);
    float ang = atan(vLocal.y, vLocal.x);
    bool isFloaty = vData.y > 0.5;
    vec3 base = isFloaty ? uFloat : uGoo;
    vec3 hi = isFloaty ? uFloatHi : uGooHi;
    vec3 dark = isFloaty ? uFloatDark : uGooDark;
    float edge = 1.0 + 0.06 * sin(ang * 3.0 + uTime * 10.0 + vPhase);
    float bodyA = 1.0 - smoothstep(edge - 0.06, edge + 0.035, r);
    float halo = pow(smoothstep(1.42, 0.85, r), 2.6) * 0.42;
    // trailing wake behind the packet along progress gradient (bright core)
    float pulse = 0.82 + 0.18 * sin(uTime * 8.0 + vPhase * 5.0);
    vec3 col = mix(dark, base, smoothstep(-0.9, 0.3, vLocal.y));
    col = mix(col, hi, smoothstep(0.05, 0.9, vLocal.y) * 0.6);
    float core = smoothstep(0.68, 0.0, r);
    col = mix(col, mix(hi, uWhite, 0.45), core * 0.55 * pulse);
    float hl = smoothstep(0.30, 0.0, length((vLocal - vec2(-0.30, 0.34)) * vec2(1.0, 1.2)));
    col = mix(col, uWhite, hl * 0.75);
    col = mix(col, dark, smoothstep(0.7, 1.02, r) * 0.35);
    vec3 haloCol = mix(base, hi, 0.55);
    vec3 finalCol = mix(haloCol, col, bodyA);
    float alpha = max(bodyA, halo * (1.0 - bodyA));
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

const PREVIEW_VERT = /* glsl */ `
  uniform vec2 uPos;
  uniform float uScale;
  varying vec2 vLocal;
  void main() {
    vLocal = position.xy;
    vec2 world = uPos + position.xy * uScale;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const GHOST_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uInvalid;
  varying vec2 vLocal;
  void main() {
    float r = length(vLocal);
    float ang = atan(vLocal.y, vLocal.x);
    float ringR = 0.70;
    float dash = step(0.42, fract(ang / 6.2831853 * 14.0 - uTime * 0.22));
    float ring = smoothstep(0.075, 0.022, abs(r - ringR)) * dash;
    float fill = smoothstep(ringR, ringR - 0.18, r) * 0.16;
    float mark = 0.0;
    if (uInvalid > 0.5) {
      float d1 = abs(vLocal.x - vLocal.y) * 0.7071;
      float d2 = abs(vLocal.x + vLocal.y) * 0.7071;
      float box = smoothstep(0.42, 0.30, r);
      mark = smoothstep(0.05, 0.015, min(d1, d2)) * box;
    }
    float a = clamp(ring * 0.95 + fill + mark * 0.85, 0.0, 1.0);
    if (a < 0.01) discard;
    vec3 col = mix(uColor, vec3(1.0), 0.25 * ring);
    gl_FragColor = vec4(col, a * 0.9);
  }
`;

const RING_VERT = /* glsl */ `
  uniform vec2 uPos;
  uniform float uScale;
  varying vec2 vLocal;
  void main() {
    vLocal = position.xy;
    vec2 world = uPos + position.xy * uScale;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }
`;

const RING_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uPhase;
  varying vec2 vLocal;
  void main() {
    float r = length(vLocal);
    float pulse = fract(uTime * 1.35 + uPhase);
    float ringR = mix(0.55, 0.82, pulse);
    float ring = smoothstep(0.06, 0.015, abs(r - ringR)) * (1.0 - pulse) * 0.95;
    float steady = smoothstep(0.055, 0.02, abs(r - 0.74)) * 0.55;
    float a = ring + steady;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

const BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BEAM_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    float across = abs(vUv.y - 0.5) * 2.0;
    float edge = smoothstep(1.0, 0.25, across);
    float core = exp(-pow(across * 2.4, 2.0));
    float dash = 0.42 + 0.58 * pow(0.5 + 0.5 * sin(vUv.x * 20.0 - uTime * 7.0), 2.0);
    float ends = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
    float a = (dash * 0.55 + core * 0.5) * edge * ends * uAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), core * 0.35), a);
  }
`;

function createUnitQuad() {
  const g = new THREE.PlaneGeometry(2, 2);
  return g;
}

export function createLinks(palette) {
  const group = new THREE.Group();

  // ----- ribbon geometry buffers -------------------------------------------------------------
  const stations = SEG + 1;
  const vertsPerLink = stations * 2;
  const maxVerts = MAX_LINKS * vertsPerLink;
  const positions = new Float32Array(maxVerts * 3);
  const uvs = new Float32Array(maxVerts * 2);
  const infos = new Float32Array(maxVerts * 4);
  const styles = new Float32Array(maxVerts * 4);
  const pulses = new Float32Array(maxVerts * 4);
  const indices = new Uint32Array(MAX_LINKS * SEG * 6);
  for (let l = 0; l < MAX_LINKS; l++) {
    for (let s = 0; s < SEG; s++) {
      const base = l * vertsPerLink + s * 2;
      const o = (l * SEG + s) * 6;
      indices[o] = base;
      indices[o + 1] = base + 1;
      indices[o + 2] = base + 2;
      indices[o + 3] = base + 1;
      indices[o + 4] = base + 3;
      indices[o + 5] = base + 2;
    }
  }
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const uvAttr = new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage);
  const infoAttr = new THREE.BufferAttribute(infos, 4).setUsage(THREE.DynamicDrawUsage);
  const styleAttr = new THREE.BufferAttribute(styles, 4).setUsage(THREE.DynamicDrawUsage);
  const pulseAttr = new THREE.BufferAttribute(pulses, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aUv', uvAttr);
  geo.setAttribute('aInfo', infoAttr);
  geo.setAttribute('aStyle', styleAttr);
  geo.setAttribute('aPulse', pulseAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);

  const fiberDark = new THREE.Color(palette.gooDark);
  const fiber = new THREE.Color(palette.gooDark).lerp(new THREE.Color(palette.goo), 0.55);
  const fiberHi = new THREE.Color(palette.gooHi);
  const floatDark = new THREE.Color(palette.floatyDark);
  const floatMid = new THREE.Color(palette.floatyDark).lerp(new THREE.Color(palette.floaty), 0.55);
  const floatHi = new THREE.Color(palette.floatyHi);

  const linkMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFiberDark: { value: fiberDark },
      uFiber: { value: fiber },
      uFiberHi: { value: fiberHi },
      uFloatDark: { value: floatDark },
      uFloat: { value: floatMid },
      uFloatHi: { value: floatHi },
      uFlow: { value: new THREE.Color(palette.fluidHi) },
      uFlowGlow: { value: new THREE.Color(palette.accent) },
      uStress: { value: new THREE.Color('#ff6a2c') },
    },
    vertexShader: LINK_VERT,
    fragmentShader: LINK_FRAG,
  });
  const linkMesh = new THREE.Mesh(geo, linkMat);
  linkMesh.frustumCulled = false;
  linkMesh.position.z = 1.55;
  linkMesh.renderOrder = 12;
  group.add(linkMesh);

  // ----- flow packets ------------------------------------------------------------------------
  const MAX_PACKETS = 32;
  const packetBase = createUnitQuad(); // -1..1, override positions to ±1.45 below
  {
    const p = packetBase.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      p.setXY(i, p.getX(i) * 1.45, p.getY(i) * 1.45);
    }
  }
  const pGeo = new THREE.InstancedBufferGeometry();
  pGeo.index = packetBase.index;
  pGeo.setAttribute('position', packetBase.getAttribute('position'));
  const pPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PACKETS * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const pData = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PACKETS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const pExtra = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PACKETS * 2), 2).setUsage(THREE.DynamicDrawUsage);
  pGeo.setAttribute('aPos', pPos);
  pGeo.setAttribute('aData', pData);
  pGeo.setAttribute('aExtra', pExtra);
  pGeo.instanceCount = 0;

  const packetMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uTime: { value: 0 },
      uGoo: { value: new THREE.Color(palette.goo) },
      uGooHi: { value: new THREE.Color(palette.gooHi) },
      uGooDark: { value: new THREE.Color(palette.gooDark) },
      uFloat: { value: new THREE.Color(palette.floaty) },
      uFloatHi: { value: new THREE.Color(palette.floatyHi) },
      uFloatDark: { value: new THREE.Color(palette.floatyDark) },
      uWhite: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: PACKET_VERT,
    fragmentShader: PACKET_FRAG,
  });
  const packetMesh = new THREE.Mesh(pGeo, packetMat);
  packetMesh.frustumCulled = false;
  packetMesh.position.z = 2.1;
  packetMesh.renderOrder = 22;
  group.add(packetMesh);

  let ribbonCount = 0;
  let packetCount = 0;
  // Per-packet previous world position (keyed by seed) to learn which way each strand is flowing.
  const prevPacketPos = new Map();
  // Smoothed signed flow direction per link (+1 = l.a -> l.b, -1 = l.b -> l.a).
  const flowDir = new Float32Array(MAX_LINKS).fill(1);

  function update({ time, memory, linksPtr, linkCount, nodesPtr, nodeCount, flowsPtr, flowCount }) {
    linkMat.uniforms.uTime.value = time;
    packetMat.uniforms.uTime.value = time;

    const linkView = linkCount && linksPtr ? new Float32Array(memory.buffer, linksPtr, linkCount * 16) : null;
    const nodeView = nodeCount && nodesPtr ? new Float32Array(memory.buffer, nodesPtr, nodeCount * 16) : null;

    // Read the active flow packets once: they are drawn as crawling goo beads AND they locally
    // swell / light up whichever strand they are currently squeezing through.
    const pkts = [];
    if (flowCount && flowsPtr) {
      const fv = new Float32Array(memory.buffer, flowsPtr, flowCount * 8);
      const seen = new Set();
      for (let i = 0; i < flowCount && pkts.length < MAX_PACKETS; i++) {
        const o = i * 8;
        const seed = fv[o + 4];
        const prev = prevPacketPos.get(seed);
        const vx = prev ? fv[o] - prev.x : 0;
        const vy = prev ? fv[o + 1] - prev.y : 0;
        prevPacketPos.set(seed, { x: fv[o], y: fv[o + 1] });
        seen.add(seed);
        pkts.push({
          x: fv[o], y: fv[o + 1], r: fv[o + 2], variant: fv[o + 3], seed,
          prog: fv[o + 5], speed: fv[o + 6], phase: fv[o + 7], vx, vy,
        });
      }
      for (const key of prevPacketPos.keys()) {
        if (!seen.has(key)) prevPacketPos.delete(key);
      }
    } else if (prevPacketPos.size) {
      prevPacketPos.clear();
    }

    ribbonCount = 0;
    if (linkView) {
      for (let li = 0; li < linkCount && ribbonCount < MAX_LINKS; li++) {
        const o = li * 16;
        const ax = linkView[o], ay = linkView[o + 1];
        const bx = linkView[o + 2], by = linkView[o + 3];
        const rest = linkView[o + 4];
        const len = linkView[o + 5];
        const stress = linkView[o + 6];
        const strain = linkView[o + 7];
        const heat = linkView[o + 8];
        const flow = linkView[o + 9];
        const age = linkView[o + 10];
        const phase = linkView[o + 12];
        const ida = linkView[o + 13] | 0;
        const idb = linkView[o + 14] | 0;
        if (!Number.isFinite(ax) || !Number.isFinite(bx)) continue;

        let floatyFlag = 0;
        if (nodeView) {
          if (ida * 16 + 6 < nodeView.length && nodeView[ida * 16 + 6] === 1) floatyFlag = 1;
          if (idb * 16 + 6 < nodeView.length && nodeView[idb * 16 + 6] === 1) floatyFlag = 1;
        }

        const dx = bx - ax, dy = by - ay;
        const dist = Math.max(Math.hypot(dx, dy), 0.0001);
        const px = -dy / dist, py = dx / dist;
        // Rust exports both viscoelastic bending modes (world units along the normal):
        // slot 11 = fundamental arch (sin πu), slot 15 = antisymmetric S-curve (sin 2πu).
        const bend = Number.isFinite(linkView[o + 11]) ? linkView[o + 11] : 0;
        const bend2 = Number.isFinite(linkView[o + 15]) ? linkView[o + 15] : 0;
        // anchor links are a bit thicker & calmer
        const isAnchorLink = (nodeView && ((ida * 16 + 5 < nodeView.length && nodeView[ida * 16 + 5] === 3) || (idb * 16 + 5 < nodeView.length && nodeView[idb * 16 + 5] === 3))) ? 1 : 0;
        const baseHalf = isAnchorLink ? 0.102 : 0.086;
        const strainPos = Math.max(0, strain);
        const strainNeg = Math.max(0, -strain);
        const thin = 1.0 / (1.0 + strainPos * 1.25); // stretched -> thin liquid filament
        const fat = 1.0 + strainNeg * 2.6;           // compressed -> squishy bulge
        const flowAmt = Math.min(1, Math.max(0, flow));
        const flowStretch = 1.0 + 0.32 * flowAmt;
        const ageScale = 0.35 + 0.65 * Math.min(1, age * 6.0 + 0.15);
        const bulgeAmp = isAnchorLink ? 1.02 : 0.86;

        // Find up to two packets currently on this strand (projection onto the chord).
        let p0u = 0, p0a = 0, p1u = 0, p1a = 0;
        let dirVote = 0;
        // Idle strands forget their old flow direction so reused link slots start fresh.
        if (flowAmt <= 0.02) flowDir[li] = 1;
        for (let pi = 0; pi < pkts.length; pi++) {
          const pk = pkts[pi];
          const rx = pk.x - ax, ry = pk.y - ay;
          const along = (rx * dx + ry * dy) / (dist * dist);
          if (along < -0.10 || along > 1.10) continue;
          const perp = Math.abs(rx * px + ry * py);
          if (perp > 0.34) continue;
          // Which way is this packet moving relative to the strand's chord (l.a -> l.b)?
          const alongV = (pk.vx * dx + pk.vy * dy) / dist;
          if (alongV > 0.004) dirVote += 1;
          else if (alongV < -0.004) dirVote -= 1;
          const amp = Math.min(1, (1 - perp / 0.34) * 1.18);
          if (amp > p0a) {
            p1u = p0u; p1a = p0a;
            p0u = along; p0a = amp;
          } else if (amp > p1a) {
            p1u = along; p1a = amp;
          }
        }
        if (dirVote !== 0) {
          const target = dirVote > 0 ? 1 : -1;
          flowDir[li] += (target - flowDir[li]) * 0.35;
        }
        const flowSgn = flowDir[li] >= 0 ? 1 : -1;

        // Strand centre-line: both Rust bending modes bow the strand laterally, plus fine
        // traveling shimmers (idle breathing, tension shiver, flow ripple, S-curve flutter).
        const bowAt = (u) => {
          const env = Math.sin(u * Math.PI);
          const s2 = Math.sin(u * Math.PI * 2);
          return (
            bend * env +
            bend2 * s2 * 0.92 +
            0.018 * env * Math.sin(time * 2.2 + phase + u * 3.0) +
            0.026 * s2 * Math.sin(time * 2.9 + phase * 1.4 - u * 2.0) +
            0.060 * flowAmt * env * Math.sin(flowSgn * u * 10.0 - time * 8.0 + phase) +
            0.040 * strainPos * env * Math.sin(time * 5.5 + phase * 1.3 + u * 4.5)
          );
        };
        // Local swelling where a captured goo is being squeezed through the strand.
        const pulseAt = (u) => {
          let v = 0;
          if (p0a > 0.01) {
            const d0 = (u - p0u) / 0.075;
            v += p0a * Math.exp(-d0 * d0);
          }
          if (p1a > 0.01) {
            const d1 = (u - p1u) / 0.075;
            v += p1a * Math.exp(-d1 * d1);
          }
          return v > 1 ? 1 : v;
        };

        const linkBase = ribbonCount * vertsPerLink;
        for (let s = 0; s < stations; s++) {
          const u = s / SEG;
          const env = Math.sin(u * Math.PI);
          const off = bowAt(u);
          const u2 = Math.min(1, u + 0.008);
          const off2 = bowAt(u2);
          const dOff = u2 > u + 1e-4 ? (off2 - off) / (u2 - u) : 0;
          const cx = ax + dx * u + px * off;
          const cy = ay + dy * u + py * off;
          // Local normal from the bowed tangent so strand thickness stays perpendicular.
          const tx = dx + px * dOff;
          const ty = dy + py * dOff;
          const tl = Math.hypot(tx, ty) || 1;
          const nx = -ty / tl;
          const ny = tx / tl;

          // Viscous strand profile: narrow waist mid-span, flared "meniscus" fillets where
          // the strand sinks into each blob, peristaltic bulges while packets are swallowed,
          // and a rounded bead where a packet is physically squeezing through.
          const e = Math.min(u, 1 - u) * dist; // world distance to the nearer blob centre
          const meniscus = Math.exp(-(e * e) / (0.40 * 0.40));
          const waist = 0.80 + 0.20 * env;
          const peristalsis = 1.0 + 0.30 * flowAmt * (0.25 + 0.75 * env) * Math.max(0, Math.sin(flowSgn * u * 9.0 - time * 8.5 + phase));
          const pulse = pulseAt(u);
          let half = baseHalf * waist * thin * fat * flowStretch * ageScale * (1.0 + bulgeAmp * meniscus) * peristalsis;
          half *= 1.0 + 0.62 * pulse;
          half += 0.020 * heat * env * Math.sin(time * 28.0 + phase + u * 11.0);
          // Geometry is twice as wide as the body: the fragment shader paints a soft gel halo
          // in the outer ring (uv.y ∈ ±1 spans 2x half; body edge sits at |uv.y| = 0.5).
          const wx = nx * half * 2.0;
          const wy = ny * half * 2.0;
          const lx = cx + wx, ly = cy + wy;
          const rx = cx - wx, ry = cy - wy;
          const v0 = linkBase + s * 2;
          positions[v0 * 3] = lx;
          positions[v0 * 3 + 1] = ly;
          positions[v0 * 3 + 2] = 0;
          positions[(v0 + 1) * 3] = rx;
          positions[(v0 + 1) * 3 + 1] = ry;
          positions[(v0 + 1) * 3 + 2] = 0;
          uvs[v0 * 2] = u; uvs[v0 * 2 + 1] = 1;
          uvs[(v0 + 1) * 2] = u; uvs[(v0 + 1) * 2 + 1] = -1;
          for (let k = 0; k < 2; k++) {
            const vv = v0 + k;
            infos[vv * 4] = stress;
            infos[vv * 4 + 1] = heat;
            infos[vv * 4 + 2] = flow;
            infos[vv * 4 + 3] = phase;
            styles[vv * 4] = rest;
            styles[vv * 4 + 1] = floatyFlag;
            styles[vv * 4 + 2] = flowSgn;
            styles[vv * 4 + 3] = age;
            pulses[vv * 4] = p0u;
            pulses[vv * 4 + 1] = p0a;
            pulses[vv * 4 + 2] = p1u;
            pulses[vv * 4 + 3] = p1a;
          }
        }
        ribbonCount++;
      }
    }
    geo.setDrawRange(0, ribbonCount * SEG * 6);
    if (ribbonCount > 0) {
      posAttr.needsUpdate = true;
      uvAttr.needsUpdate = true;
      infoAttr.needsUpdate = true;
      styleAttr.needsUpdate = true;
      pulseAttr.needsUpdate = true;
    }

    // ----- packets ---------------------------------------------------------------------------
    packetCount = 0;
    for (let i = 0; i < pkts.length && packetCount < MAX_PACKETS; i++) {
      const pk = pkts[i];
      const p = packetCount;
      pPos.array[p * 2] = pk.x;
      pPos.array[p * 2 + 1] = pk.y;
      pData.array[p * 4] = pk.r;
      pData.array[p * 4 + 1] = pk.variant;
      pData.array[p * 4 + 2] = pk.seed;
      pData.array[p * 4 + 3] = pk.prog;
      pExtra.array[p * 2] = pk.speed;
      pExtra.array[p * 2 + 1] = pk.phase;
      packetCount++;
    }
    pGeo.instanceCount = packetCount;
    if (packetCount > 0) {
      pPos.needsUpdate = true;
      pData.needsUpdate = true;
      pExtra.needsUpdate = true;
    }
  }

  group.userData = {
    update,
    stats: () => ({ ribbons: ribbonCount, packets: packetCount }),
    dispose() {
      geo.dispose();
      linkMat.dispose();
      packetBase.dispose();
      pGeo.dispose();
      packetMat.dispose();
    },
  };
  return group;
}

// ---------------------------------------------------------------------------------------------
// Build preview overlay
// ---------------------------------------------------------------------------------------------

export function createPreviewFx(palette) {
  const group = new THREE.Group();
  group.visible = false;
  const mats = [];

  // Ghost blob at the held target.
  const ghostMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(palette.accent) },
      uInvalid: { value: 0 },
      uPos: { value: new THREE.Vector2() },
      uScale: { value: 1 },
    },
    vertexShader: PREVIEW_VERT,
    fragmentShader: GHOST_FRAG,
  });
  mats.push(ghostMat);
  const ghost = new THREE.Mesh(createUnitQuad(), ghostMat);
  ghost.frustumCulled = false;
  ghost.position.z = 2.4;
  ghost.renderOrder = 26;
  group.add(ghost);

  // Two candidate rings.
  const rings = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(palette.accent) },
        uPhase: { value: i * 0.37 },
        uPos: { value: new THREE.Vector2() },
        uScale: { value: 1 },
      },
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
    });
    mats.push(m);
    const mesh = new THREE.Mesh(createUnitQuad(), m);
    mesh.frustumCulled = false;
    mesh.position.z = 2.35;
    mesh.renderOrder = 25;
    mesh.visible = false;
    group.add(mesh);
    rings.push(mesh);
  }

  // Two beams from target to candidates.
  const beams = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(palette.accent) },
        uAlpha: { value: 0.9 },
      },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
    });
    mats.push(m);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
    mesh.frustumCulled = false;
    mesh.position.z = 2.3;
    mesh.renderOrder = 24;
    mesh.visible = false;
    group.add(mesh);
    beams.push(mesh);
  }

  const validColor = new THREE.Color(palette.accent);
  const invalidColor = new THREE.Color('#ff7d8a').lerp(new THREE.Color(palette.rockMid), 0.35);

  function update({ time, active, x, y, radius, candidates }) {
    group.visible = !!active;
    if (!active) return;
    const valid = candidates && candidates.length > 0;
    ghostMat.uniforms.uTime.value = time;
    ghostMat.uniforms.uPos.value.set(x, y);
    ghostMat.uniforms.uScale.value = radius * 1.55;
    ghostMat.uniforms.uInvalid.value = valid ? 0 : 1;
    ghostMat.uniforms.uColor.value.copy(valid ? validColor : invalidColor);

    for (let i = 0; i < 2; i++) {
      const c = valid ? candidates[i] : null;
      rings[i].visible = !!c;
      beams[i].visible = !!c;
      if (!c) continue;
      rings[i].material.uniforms.uTime.value = time;
      rings[i].material.uniforms.uPos.value.set(c.x, c.y);
      rings[i].material.uniforms.uScale.value = (c.r ?? 0.42) * 2.05;
      rings[i].material.uniforms.uColor.value.copy(validColor);
      beams[i].material.uniforms.uTime.value = time;
      beams[i].material.uniforms.uColor.value.copy(validColor);
      const dx = c.x - x, dy = c.y - y;
      const len = Math.max(Math.hypot(dx, dy), 0.001);
      beams[i].position.set((x + c.x) * 0.5, (y + c.y) * 0.5, 2.3);
      beams[i].rotation.z = Math.atan2(dy, dx);
      beams[i].scale.set(len, 0.24, 1);
    }
  }

  group.userData = {
    update,
    dispose() {
      for (const m of mats) m.dispose();
      ghost.geometry.dispose();
      rings.forEach((r) => r.geometry.dispose());
      beams.forEach((b) => b.geometry.dispose());
    },
  };
  return group;
}