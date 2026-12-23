// Procedural terrain: stylised rock silhouettes with mossy caps + instanced swaying flora + drifting spores.
import * as THREE from 'three';
import { islandPolygon, topYAt } from '../levels.js';
import { mulberry32 } from './common.js';

function makeRockMaterialClean(palette, seed) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uRockDark: { value: new THREE.Color(palette.rockDark) },
      uRockMid: { value: new THREE.Color(palette.rockMid) },
      uRockTop: { value: new THREE.Color(palette.rockTop) },
      uMoss: { value: new THREE.Color(palette.moss) },
      uMossGlow: { value: new THREE.Color(palette.mossGlow) },
      uAccent: { value: new THREE.Color(palette.accent) },
      uSeed: { value: seed },
    },
    vertexShader: /* glsl */ `
      attribute float aTop;
      varying vec2 vPos;
      varying float vTop;
      void main() {
        vPos = position.xy;
        vTop = aTop;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uRockDark, uRockMid, uRockTop, uMoss, uMossGlow, uAccent;
      uniform float uSeed;
      varying vec2 vPos;
      varying float vTop;
      ${GLSL_NOISE_LIB}
      void main() {
        vec2 p = vPos;
        float depth = max(0.0, vTop - p.y);
        float n1 = fbm(p * 1.15 + vec2(uSeed, uSeed * 0.7));
        float n2 = fbm(p * 3.1 - vec2(uSeed * 1.3, 2.0));
        float n3 = fbm(p * 7.0 + 4.0);
        float strata = sin((p.x * 0.55 + p.y * 1.35) + n1 * 3.0) * 0.5 + 0.5;
        vec3 rock = mix(uRockMid, uRockDark, smoothstep(0.05, 3.8, depth));
        rock = mix(uRockTop, rock, smoothstep(0.0, 1.35, depth));
        rock *= 0.86 + 0.22 * n1 + 0.10 * (strata - 0.5);
        rock += uAccent * 0.045 * smoothstep(2.5, 5.0, depth) * n2;
        float crack = smoothstep(0.42, 0.5, abs(n2 - 0.5) + n3 * 0.12);
        rock *= 1.0 - 0.28 * crack * smoothstep(0.2, 2.0, depth);
        // Cliff underside shadow.
        rock *= 1.0 - 0.18 * smoothstep(4.5, 9.0, depth);
        float cap = 0.12 + 0.13 * n2 + 0.05 * n3;
        float mossMask = smoothstep(cap, cap - 0.075, depth);
        float highlight = smoothstep(0.0, cap * 0.75, depth);
        vec3 moss = mix(uMoss, uMossGlow, clamp(0.25 + 0.55 * n2 + 0.45 * highlight, 0.0, 1.0));
        moss *= 0.85 + 0.3 * n3;
        float fleck = smoothstep(0.035, 0.0, abs(n3 - 0.62)) * mossMask;
        moss += uAccent * fleck * 0.9;
        vec3 col = mix(rock, moss, mossMask);
        // Soft rim light on the top lip.
        float lip = smoothstep(0.07, 0.0, depth) * (0.45 + 0.55 * n2);
        col = mix(col, uMossGlow, lip * 0.35);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

const GLSL_NOISE_LIB = /* glsl */ `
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
  float fbm(vec2 p) {
    float s = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      s += amp * vnoise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      amp *= 0.5;
    }
    return s;
  }
`;

function makeFloraMaterial(palette) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uWind: { value: 0 },
      uBladeA: { value: new THREE.Color(palette.bladeA) },
      uBladeB: { value: new THREE.Color(palette.bladeB) },
      uBladeGlow: { value: new THREE.Color(palette.bladeGlow) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aRoot;
      attribute float aHeight;
      attribute float aWidth;
      attribute float aPhase;
      attribute float aLean;
      attribute float aTone;
      uniform float uTime;
      uniform float uWind;
      varying float vT;
      varying float vTone;
      void main() {
        float t = position.y;
        float w = aWidth * (1.0 - t * 0.94);
        float sway = sin(uTime * (1.5 + aTone * 0.9) + aPhase + aRoot.x * 0.35) * 0.55
                   + sin(uTime * 2.7 + aPhase * 1.9) * 0.25;
        float bend = aLean * t * t + (sway * 0.22 + uWind * 0.24) * t * t;
        vec2 local = vec2(position.x * w + bend * aHeight, t * aHeight);
        vec3 world = vec3(aRoot.x + local.x, aRoot.y + local.y, aRoot.z + 0.02);
        vT = t;
        vTone = aTone;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uBladeA, uBladeB, uBladeGlow;
      varying float vT;
      varying float vTone;
      void main() {
        vec3 col = mix(uBladeA, uBladeB, smoothstep(0.0, 0.72, vT) * 0.88 + 0.12 * vTone);
        col = mix(col, uBladeGlow, smoothstep(0.7, 1.0, vT) * (0.35 + 0.45 * vTone));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function makeSporeMaterial(palette) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelScale: { value: 100 },
      uColorA: { value: new THREE.Color(palette.spark ?? palette.accent) },
      uColorB: { value: new THREE.Color(palette.accent) },
      uWind: { value: new THREE.Vector2(1, 0) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      attribute float aTone;
      uniform float uTime;
      uniform float uPixelScale;
      uniform vec2 uWind;
      varying float vAlpha;
      varying float vTone;
      void main() {
        vec3 p = position;
        float t = uTime * 0.32 + aPhase * 6.2831;
        p.x += sin(t * 0.9 + aPhase * 3.0) * 0.55 + sin(uTime * 0.17 + aPhase * 9.0) * 0.35;
        p.y += sin(t * 0.7 + aPhase * 5.0) * 0.32 + uWind.x * 0.18 * sin(t * 0.6);
        p.z += 0.1;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float twinkle = 0.55 + 0.45 * sin(uTime * (1.6 + aTone) + aPhase * 12.0);
        gl_PointSize = aSize * uPixelScale * (0.75 + 0.35 * twinkle);
        vAlpha = 0.35 + 0.5 * twinkle;
        vTone = aTone;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColorA, uColorB;
      varying float vAlpha;
      varying float vTone;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = length(c);
        float core = smoothstep(0.28, 0.0, d);
        float halo = smoothstep(0.5, 0.0, d) * 0.55;
        float a = (core + halo) * vAlpha;
        if (a < 0.01) discard;
        vec3 col = mix(uColorA, uColorB, vTone) + core * 0.6;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

export function createTerrain(level, palette) {
  const group = new THREE.Group();
  const disposables = [];
  const rand = mulberry32(level.floraSeed ?? 7);
  const rockMat = makeRockMaterialClean(palette, level.rockSeed ?? 1.0);
  disposables.push(rockMat);

  const tops = [];
  for (const isl of level.islands) {
    const poly = islandPolygon(isl);
    const shape = new THREE.Shape();
    shape.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], poly[i][1]);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape, 12);
    const pos = geo.attributes.position;
    const topArr = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      topArr[i] = topYAt(isl.top, pos.getX(i));
    }
    geo.setAttribute('aTop', new THREE.BufferAttribute(topArr, 1));
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.z = 0;
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(geo);
    tops.push(isl);
  }

  // ----- grass / reeds on top surfaces ------------------------------------------------------
  const bladeData = [];
  const anchors = level.anchors ?? [];
  for (const isl of level.islands) {
    const top = isl.top;
    const style = isl.style ?? 'cliff';
    for (let i = 0; i < top.length - 1; i++) {
      const [x0, y0] = top[i];
      const [x1, y1] = top[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.05) continue;
      const slope = Math.abs((y1 - y0) / (x1 - x0));
      // Steep faces get fewer/no blades; mossy ledges get dense tufts.
      const density = slope > 0.95 ? 0.0 : Math.min(1, 0.75 + (1 - slope) * 0.5) * (style === 'float' ? 0.95 : 0.85);
      const steps = Math.max(1, Math.floor(len / 0.26));
      for (let s = 0; s < steps; s++) {
        if (rand() > density * 0.72) continue;
        const t = (s + rand() * 0.9) / steps;
        const x = x0 + (x1 - x0) * t;
        const y = topYAt(top, x) - 0.02;
        if (x < -12.6 || x > 12.6) continue;
        if (y < -4.6) continue;
        if (anchors.some((a) => Math.abs(a.x - x) < 0.52)) continue;
        const h = (0.22 + rand() * 0.42) * (style === 'float' ? 0.9 : 1.0);
        bladeData.push({
          x, y, z: 0.01,
          h,
          w: 0.05 + rand() * 0.055,
          phase: rand() * Math.PI * 2,
          lean: (rand() - 0.5) * 0.9,
          tone: rand(),
        });
      }
    }
  }
  // A few taller reeds along the outer rim / basin edges.
  const nBlades = bladeData.length;
  if (nBlades > 0) {
    const base = new Float32Array(nBlades * 4 * 3);
    const uv = new Float32Array(nBlades * 4 * 2);
    const idx = new Uint32Array(nBlades * 6);
    const aRoot = new Float32Array(nBlades * 4 * 3);
    const aHeight = new Float32Array(nBlades * 4);
    const aWidth = new Float32Array(nBlades * 4);
    const aPhase = new Float32Array(nBlades * 4);
    const aLean = new Float32Array(nBlades * 4);
    const aTone = new Float32Array(nBlades * 4);
    bladeData.forEach((b, i) => {
      const v = i * 4;
      const quad = [
        [-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1],
      ];
      for (let k = 0; k < 4; k++) {
        base[(v + k) * 3] = quad[k][0];
        base[(v + k) * 3 + 1] = quad[k][1];
        base[(v + k) * 3 + 2] = 0;
        uv[(v + k) * 2] = k === 0 || k === 3 ? 0 : 1;
        uv[(v + k) * 2 + 1] = quad[k][1];
        aRoot[(v + k) * 3] = b.x;
        aRoot[(v + k) * 3 + 1] = b.y;
        aRoot[(v + k) * 3 + 2] = b.z;
        aHeight[v + k] = b.h;
        aWidth[v + k] = b.w;
        aPhase[v + k] = b.phase;
        aLean[v + k] = b.lean;
        aTone[v + k] = b.tone;
      }
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    });
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setAttribute('aRoot', new THREE.BufferAttribute(aRoot, 3));
    geo.setAttribute('aHeight', new THREE.BufferAttribute(aHeight, 1));
    geo.setAttribute('aWidth', new THREE.BufferAttribute(aWidth, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
    geo.setAttribute('aLean', new THREE.BufferAttribute(aLean, 1));
    geo.setAttribute('aTone', new THREE.BufferAttribute(aTone, 1));
    geo.instanceCount = nBlades;
    const floraMat = makeFloraMaterial(palette);
    const flora = new THREE.Mesh(geo, floraMat);
    flora.frustumCulled = false;
    flora.renderOrder = 2;
    group.add(flora);
    disposables.push(geo, floraMat);
    group.userData.floraMat = floraMat;
  }

  // ----- ambient spores ---------------------------------------------------------------------
  {
    const n = 90;
    const pos = new Float32Array(n * 3);
    const aPhase = new Float32Array(n);
    const aSize = new Float32Array(n);
    const aTone = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let x = -11.5 + rand() * 23;
      let y = -4.5 + rand() * 10.5;
      // Bias toward terrain tops.
      if (rand() < 0.55) {
        const isl = level.islands[Math.floor(rand() * level.islands.length)];
        const xa = Math.max(-11.5, isl.top[0][0]);
        const xb = Math.min(11.5, isl.top[isl.top.length - 1][0]);
        if (xb > xa) {
          x = xa + rand() * (xb - xa);
          y = topYAt(isl.top, x) + 0.15 + rand() * 2.2;
        }
      }
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = 0;
      aPhase[i] = rand();
      aSize[i] = 0.045 + rand() * 0.085;
      aTone[i] = rand();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
    geo.setAttribute('aTone', new THREE.BufferAttribute(aTone, 1));
    const sporeMat = makeSporeMaterial(palette);
    const spores = new THREE.Points(geo, sporeMat);
    spores.frustumCulled = false;
    spores.renderOrder = 30;
    group.add(spores);
    disposables.push(geo, sporeMat);
    group.userData.sporeMat = sporeMat;
  }

  group.userData.update = (time, windDir, pixelScale) => {
    const floraMat = group.userData.floraMat;
    if (floraMat) {
      floraMat.uniforms.uTime.value = time;
      floraMat.uniforms.uWind.value = (windDir ? windDir[0] : 0) * 0.22;
    }
    const sporeMat = group.userData.sporeMat;
    if (sporeMat) {
      sporeMat.uniforms.uTime.value = time;
      sporeMat.uniforms.uPixelScale.value = pixelScale;
      if (windDir) sporeMat.uniforms.uWind.value.set(windDir[0], windDir[1]);
    }
  };

  group.userData.update(0, [0, 0], 100);

  return group;
}