// Procedural terrain: layered painterly rock silhouettes with mossy caps + hanging moss drips,
// instanced swaying flora (grass / seed-heads), dangling vines under floating islands, drifting
// spores, and warm-air updraft columns (soft glow + rising embers).
import * as THREE from 'three';
import { islandPolygon, topYAt } from '../levels.js';
import { mulberry32 } from './common.js';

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

// ---------------------------------------------------------------------------------------------
// Rock: warped strata, painterly facets, hairline cracks, glowing mineral veins, moss drips,
// wet rim light, animated moss sparkle.
// ---------------------------------------------------------------------------------------------

function makeRockMaterial(palette, seed) {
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
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aTop;
      attribute float aKind;
      varying vec2 vPos;
      varying float vTop;
      varying float vKind;
      void main() {
        vPos = position.xy;
        vTop = aTop;
        vKind = aKind;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uRockDark, uRockMid, uRockTop, uMoss, uMossGlow, uAccent;
      uniform float uSeed, uTime;
      varying vec2 vPos;
      varying float vTop;
      varying float vKind;
      ${GLSL_NOISE_LIB}
      void main() {
        vec2 p = vPos;
        float depth = max(0.0, vTop - p.y);
        float n1 = fbm(p * 1.05 + vec2(uSeed, uSeed * 0.7));
        float n2 = fbm(p * 2.9 - vec2(uSeed * 1.3, 2.0));
        float n3 = fbm(p * 7.2 + 4.0);
        float n4 = vnoise(p * 24.0 + uSeed);

        // Tilted, warped sedimentary strata running through the whole cliff.
        float warp = n1 * 2.4 + sin(p.x * 0.6 + uSeed) * 0.35;
        float strata = sin((p.x * 0.42 + p.y * 1.55) * 3.1 + warp * 2.4) * 0.5 + 0.5;
        float fineStrata = sin((p.y * 4.6 - p.x * 0.8) + warp * 5.0) * 0.5 + 0.5;

        vec3 rock = mix(uRockMid, uRockDark, smoothstep(0.05, 3.6, depth));
        rock = mix(uRockTop, rock, smoothstep(0.0, 1.3, depth));
        // Painted facets: posterised noise planes catch slightly different light.
        float facet = vnoise(floor(p * 2.3 + n1 * 1.8));
        rock *= 0.88 + 0.13 * facet + 0.10 * n1;
        rock *= 0.93 + 0.12 * (strata - 0.5) + 0.05 * (fineStrata - 0.5);
        // Side light sweep so wide cliffs are not uniformly lit.
        rock *= 0.92 + 0.10 * sin(p.x * 0.42 + uSeed * 1.7);
        // Floating islands sit a little cooler / deeper.
        rock *= mix(1.0, 0.9, vKind);

        // Mineral veins glowing faintly deep in the rock.
        float vein = smoothstep(0.045, 0.0, abs(n2 - 0.5 + 0.07 * sin(p.x * 1.4 + uSeed)));
        vein *= smoothstep(1.5, 4.2, depth);
        float veinPulse = 0.65 + 0.35 * sin(uTime * 1.3 + p.x * 1.9 + p.y * 0.7);
        rock += uAccent * vein * 0.17 * veinPulse;

        // Cracks: broad faults + hairline fractures.
        float crack = smoothstep(0.42, 0.5, abs(n2 - 0.5) + n3 * 0.12);
        rock *= 1.0 - 0.34 * crack * smoothstep(0.2, 2.0, depth);
        float hairline = smoothstep(0.46, 0.5, abs(n3 - 0.5) + n4 * 0.08);
        rock *= 1.0 - 0.18 * hairline * smoothstep(0.15, 1.2, depth);

        // Deep underside falls into shadow; fine grain keeps it from banding.
        rock *= 1.0 - 0.44 * smoothstep(3.6, 8.5, depth);
        rock *= 0.95 + 0.09 * n4;

        // Mossy cap with hanging drips (curtains of moss stalactites).
        float cap = 0.13 + 0.12 * n2 + 0.05 * n3;
        float dripSeed = vnoise(vec2(p.x * 4.3 + uSeed * 3.1, 1.7));
        float dripFine = vnoise(vec2(p.x * 13.0 + uSeed, 4.2));
        float drip = smoothstep(0.5, 0.86, dripSeed) * smoothstep(0.32, 0.8, dripFine);
        cap += drip * 0.4 * (0.55 + 0.45 * vnoise(vec2(p.x * 6.5, 9.0)));
        float mossMask = smoothstep(cap, cap - 0.075, depth);
        float highlight = smoothstep(0.0, cap * 0.8, depth);
        vec3 moss = mix(uMoss, uMossGlow, clamp(0.2 + 0.55 * n2 + 0.5 * highlight, 0.0, 1.0));
        moss *= 0.84 + 0.30 * n3;
        float fleck = smoothstep(0.04, 0.0, abs(n3 - 0.62)) * mossMask;
        moss += uAccent * fleck * 0.8;
        float sparkle = pow(vnoise(p * 15.0 + uTime * 0.4), 7.0);
        moss += uMossGlow * sparkle * 0.65 * mossMask;

        vec3 col = mix(rock, moss, mossMask);
        // Wet rim light on the top lip.
        float lip = smoothstep(0.07, 0.0, depth) * (0.45 + 0.55 * n2);
        col = mix(col, mix(uMossGlow, vec3(1.0), 0.28), lip * 0.55);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// ---------------------------------------------------------------------------------------------
// Flora: grass blades + seed-heads, wind-coupled bend, center vein + glowing tips.
// ---------------------------------------------------------------------------------------------

function makeFloraMaterial(palette) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uWind: { value: new THREE.Vector2(0, 0) },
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
      attribute float aKind;
      uniform float uTime;
      uniform vec2 uWind;
      varying float vT;
      varying float vTone;
      varying float vSide;
      varying float vKind;
      void main() {
        float t = position.y;
        float head = step(0.5, aKind) * smoothstep(0.72, 0.86, t) * (1.0 - smoothstep(0.9, 1.0, t));
        float w = aWidth * (1.0 - t * 0.94) + head * 0.085;
        float sway = sin(uTime * (1.5 + aTone * 0.9) + aPhase + aRoot.x * 0.35) * 0.55
                   + sin(uTime * 2.7 + aPhase * 1.9 + aRoot.x * 0.6) * 0.25;
        // Push from the live wind vector: downwind lean + a travelling gust ripple.
        float gust = sin(uTime * 1.15 + aRoot.x * 0.85 + aPhase * 0.25) * 0.35 + 0.65;
        float kick = uWind.x * 0.105 * gust + uWind.y * 0.03;
        float bend = aLean * t * t + (sway * 0.22 + kick) * t * t;
        vec2 local = vec2(position.x * w + bend * aHeight, t * aHeight);
        vec3 world = vec3(aRoot.x + local.x, aRoot.y + local.y, aRoot.z + 0.02);
        vT = t;
        vTone = aTone;
        vSide = uv.x;
        vKind = aKind;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uBladeA, uBladeB, uBladeGlow;
      varying float vT;
      varying float vTone;
      varying float vSide;
      varying float vKind;
      void main() {
        float mid = 1.0 - abs(vSide * 2.0 - 1.0);
        vec3 col = mix(uBladeA, uBladeB, smoothstep(0.0, 0.72, vT) * 0.88 + 0.12 * vTone);
        col = mix(col, uBladeGlow, smoothstep(0.7, 1.0, vT) * (0.32 + 0.45 * vTone));
        col += uBladeGlow * pow(mid, 4.0) * 0.12 * vT;
        if (vKind > 0.5) {
          float bulb = smoothstep(0.78, 0.86, vT) * (1.0 - smoothstep(0.93, 1.0, vT));
          col = mix(col, uBladeGlow, bulb * 0.55);
          col += uBladeGlow * bulb * 0.35;
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// ---------------------------------------------------------------------------------------------
// Vines hanging under floating islands.
// ---------------------------------------------------------------------------------------------

function makeVineMaterial(palette) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uWind: { value: new THREE.Vector2(0, 0) },
      uVineDark: { value: new THREE.Color(palette.rockDark) },
      uVineMid: { value: new THREE.Color(palette.bladeB) },
      uVineGlow: { value: new THREE.Color(palette.mossGlow) },
      uAccent: { value: new THREE.Color(palette.accent) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aRoot;
      attribute float aLen;
      attribute float aWidth;
      attribute float aPhase;
      attribute float aTone;
      uniform float uTime;
      uniform vec2 uWind;
      varying float vT;
      varying float vTone;
      varying float vSide;
      void main() {
        float t = uv.y;
        vT = t;
        vTone = aTone;
        vSide = uv.x;
        float sway = sin(uTime * 1.35 + aPhase + t * 2.6) * 0.34
                   + sin(uTime * 2.3 + aPhase * 1.7 + t * 4.1) * 0.12;
        float windBend = uWind.x * 0.055;
        float xoff = (sway + windBend) * t * t * aLen * 0.55
                   + sin(aPhase * 3.1 + t * 3.2) * 0.18 * t * aLen;
        float taper = aWidth * (1.0 - 0.72 * t) * (1.0 - 0.22 * sin(t * 3.3 + aPhase));
        vec2 local = vec2((uv.x - 0.5) * 2.0 * taper + xoff, -t * aLen);
        vec3 world = vec3(aRoot.x + local.x, aRoot.y + local.y, aRoot.z);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uVineDark, uVineMid, uVineGlow, uAccent;
      uniform float uTime;
      varying float vT;
      varying float vTone;
      varying float vSide;
      void main() {
        vec3 col = mix(uVineDark, uVineMid, smoothstep(0.0, 0.75, vT) * (0.7 + 0.3 * vTone));
        float edge = 1.0 - abs(vSide * 2.0 - 1.0);
        col *= 0.78 + 0.38 * edge;
        float bead = smoothstep(0.84, 0.95, vT);
        float pulse = 0.7 + 0.3 * sin(uTime * 2.1 + vTone * 12.0);
        col = mix(col, uVineGlow, bead * 0.8);
        col += uAccent * bead * 0.35 * pulse;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// ---------------------------------------------------------------------------------------------
// Drifting spores.
// ---------------------------------------------------------------------------------------------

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
        p.x += sin(t * 0.9 + aPhase * 3.0) * 0.55 + sin(uTime * 0.17 + aPhase * 9.0) * 0.35 + uWind.x * 0.16 * sin(t * 0.45);
        p.y += sin(t * 0.7 + aPhase * 5.0) * 0.32 + uWind.y * 0.10 * sin(t * 0.6) + uWind.x * 0.05 * sin(t * 0.8);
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

// ---------------------------------------------------------------------------------------------
// Warm-air updraft columns: soft rising glow sheet + rising ember particles.
// ---------------------------------------------------------------------------------------------

function makeUpdraftGlowMaterial(palette) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color(palette.updraft ?? palette.mossGlow) },
      uColorB: { value: new THREE.Color(palette.updraftGlow ?? palette.accent) },
      uSeed: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColorA, uColorB;
      uniform float uTime, uSeed;
      varying vec2 vUv;
      void main() {
        vec2 q = (vUv - 0.5) * 2.0;
        float r = length(q * vec2(1.0, 0.96));
        float body = smoothstep(1.0, 0.2, r);
        // Rising ribbons: soft vertical lanes that wobble and scroll upward.
        float x = vUv.x + sin(vUv.y * 7.0 - uTime * 1.4 + uSeed) * 0.055;
        float l1 = abs(fract(x * 4.0 + 0.13 * sin(uSeed)) - 0.5);
        float l2 = abs(fract(x * 4.0 + 0.5 + 0.21) - 0.5);
        float ribbon = smoothstep(0.30, 0.07, l1) + 0.72 * smoothstep(0.25, 0.05, l2);
        float dash = 0.55 + 0.45 * sin((vUv.y * 15.0 - uTime * 1.9 + x * 9.0 + uSeed) * 2.0);
        dash = smoothstep(0.25, 0.95, dash);
        float vertical = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.68, vUv.y);
        // Soft elliptical boundary so the warm-air zone reads as a defined column.
        float ring = smoothstep(0.085, 0.0, abs(r - 0.86));
        float a = body * vertical * (0.075 + ribbon * (0.26 + 0.46 * dash));
        a += ring * vertical * 0.34;
        vec3 col = mix(uColorA, uColorB, clamp(vUv.y * 0.4 + 0.55 * dash + 0.25 * ring, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(a * 0.7, 0.0, 0.9));
      }
    `,
  });
}

function makeUpdraftMoteMaterial(palette, cx, cy, rx, ry) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelScale: { value: 100 },
      uCx: { value: cx },
      uCy: { value: cy },
      uRx: { value: rx },
      uRy: { value: ry },
      uColorA: { value: new THREE.Color(palette.updraft ?? palette.accent) },
      uColorB: { value: new THREE.Color(palette.updraftGlow ?? palette.mossGlow) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSeedX;
      attribute float aSpeed;
      attribute float aSize;
      uniform float uTime, uPixelScale, uCx, uCy, uRx, uRy;
      varying float vAlpha;
      varying float vTone;
      void main() {
        float yy = fract(aPhase + uTime * aSpeed);
        float prof = 0.42 + 0.58 * sin(yy * 3.14159);
        float x = uCx + (aSeedX * 2.0 - 1.0) * uRx * 0.86 * prof
                + sin(uTime * 1.7 + aPhase * 19.0 + yy * 6.0) * 0.16;
        float y = uCy - uRy + yy * 2.0 * uRy;
        vec4 mv = modelViewMatrix * vec4(x, y, 0.3, 1.0);
        gl_Position = projectionMatrix * mv;
        float tw = 0.55 + 0.45 * sin(uTime * (2.2 + aSeedX) + aPhase * 23.0);
        gl_PointSize = aSize * uPixelScale * (0.75 + 0.55 * tw) * (0.65 + 0.45 * prof);
        vAlpha = smoothstep(0.0, 0.1, yy) * smoothstep(1.0, 0.66, yy) * (0.5 + 0.45 * tw);
        vTone = aSeedX;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColorA, uColorB;
      varying float vAlpha;
      varying float vTone;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        // Vertically stretched soft streak (a rising ember, not a round mote).
        float d = length(c * vec2(2.5, 1.05));
        float core = smoothstep(0.30, 0.0, d);
        float halo = smoothstep(0.5, 0.0, d) * 0.6;
        float a = clamp((core + halo) * vAlpha, 0.0, 1.0);
        if (a < 0.01) discard;
        vec3 col = mix(uColorA, uColorB, vTone);
        col = mix(col, vec3(1.0, 0.97, 0.86), core * 0.6);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

// ---------------------------------------------------------------------------------------------
// Terrain assembly
// ---------------------------------------------------------------------------------------------

export function createTerrain(level, palette) {
  const group = new THREE.Group();
  const disposables = [];
  const rand = mulberry32(level.floraSeed ?? 7);
  const rockMat = makeRockMaterial(palette, level.rockSeed ?? 1.0);
  disposables.push(rockMat);

  for (const isl of level.islands) {
    const poly = islandPolygon(isl);
    const shape = new THREE.Shape();
    shape.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) shape.lineTo(poly[i][0], poly[i][1]);
    shape.closePath();
    const geo = new THREE.ShapeGeometry(shape, 12);
    const pos = geo.attributes.position;
    const topArr = new Float32Array(pos.count);
    const kindArr = new Float32Array(pos.count);
    const kind = (isl.style ?? 'cliff') === 'float' ? 1 : 0;
    for (let i = 0; i < pos.count; i++) {
      topArr[i] = topYAt(isl.top, pos.getX(i));
      kindArr[i] = kind;
    }
    geo.setAttribute('aTop', new THREE.BufferAttribute(topArr, 1));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kindArr, 1));
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.z = 0;
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(geo);
  }

  // ----- grass / reeds / seed-heads on top surfaces ------------------------------------------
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
      const density = slope > 0.95 ? 0.0 : Math.min(1, 0.78 + (1 - slope) * 0.5) * (style === 'float' ? 0.98 : 0.9);
      const steps = Math.max(1, Math.floor(len / 0.19));
      for (let s = 0; s < steps; s++) {
        if (rand() > density * 1.02) continue;
        const t = (s + rand() * 0.9) / steps;
        const x = x0 + (x1 - x0) * t;
        const y = topYAt(top, x) - 0.02;
        if (x < -12.6 || x > 12.6) continue;
        if (y < -4.6) continue;
        if (anchors.some((a) => Math.abs(a.x - x) < 0.52)) continue;
        const seedy = rand() < 0.26;
        const h = (0.26 + rand() * 0.46) * (style === 'float' ? 0.92 : 1.0) * (seedy ? 1.16 : 1.0);
        bladeData.push({
          x, y, z: 0.01,
          h,
          w: (seedy ? 0.04 : 0.05) + rand() * 0.055,
          phase: rand() * Math.PI * 2,
          lean: (rand() - 0.5) * 0.9,
          tone: rand(),
          kind: seedy ? 1 : 0,
        });
      }
    }
  }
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
    const aKind = new Float32Array(nBlades * 4);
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
        aKind[v + k] = b.kind;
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
    geo.setAttribute('aKind', new THREE.BufferAttribute(aKind, 1));
    geo.instanceCount = nBlades;
    const floraMat = makeFloraMaterial(palette);
    const flora = new THREE.Mesh(geo, floraMat);
    flora.frustumCulled = false;
    flora.renderOrder = 2;
    group.add(flora);
    disposables.push(geo, floraMat);
    group.userData.floraMat = floraMat;
  }

  // ----- hanging vines under floating islands ------------------------------------------------
  const vineData = [];
  for (const isl of level.islands) {
    if ((isl.style ?? 'cliff') !== 'float') continue;
    const poly = islandPolygon(isl);
    const under = poly.slice(isl.top.length - 1); // right lip -> underside -> left lip
    if (under.length < 3) continue;
    // Cumulative length along the underside polyline.
    const segLen = [];
    let total = 0;
    for (let i = 0; i < under.length - 1; i++) {
      const l = Math.hypot(under[i + 1][0] - under[i][0], under[i + 1][1] - under[i][1]);
      segLen.push(l);
      total += l;
    }
    if (total < 0.4) continue;
    const th = isl.thickness ?? 1.6;
    const wanted = Math.max(2, Math.min(7, Math.round(total * 0.55)));
    for (let k = 0; k < wanted; k++) {
      // Bias toward the belly of the island (skip the very ends of the underside).
      const u = 0.1 + rand() * 0.8;
      let want = u * total;
      let seg = 0;
      while (seg < segLen.length - 1 && want > segLen[seg]) {
        want -= segLen[seg];
        seg++;
      }
      const a = under[seg];
      const b = under[seg + 1];
      const tt = segLen[seg] > 1e-4 ? want / segLen[seg] : 0;
      const rx = a[0] + (b[0] - a[0]) * tt;
      const ry = a[1] + (b[1] - a[1]) * tt;
      if (rx < -12.4 || rx > 12.4) continue;
      vineData.push({
        x: rx,
        y: ry + 0.04,
        z: 0.005,
        len: (0.35 + rand() * 0.65) * (0.8 + th * 0.22) + Math.min(0.55, Math.abs(tt - 0.5) * 0.5),
        width: 0.035 + rand() * 0.03,
        phase: rand() * Math.PI * 2,
        tone: rand(),
      });
    }
  }
  const nVines = vineData.length;
  if (nVines > 0) {
    const SEG = 4;
    const vPer = (SEG + 1) * 2;
    const base = new Float32Array(vPer * 3);
    const uv = new Float32Array(vPer * 2);
    const idx = new Uint16Array(SEG * 6);
    const aRoot = new Float32Array(nVines * vPer * 3);
    const aLen = new Float32Array(nVines * vPer);
    const aWidth = new Float32Array(nVines * vPer);
    const aPhase = new Float32Array(nVines * vPer);
    const aTone = new Float32Array(nVines * vPer);
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      for (let side = 0; side < 2; side++) {
        const vi = s * 2 + side;
        base[vi * 3] = 0; // across coordinate comes from uv.x
        base[vi * 3 + 1] = t;
        base[vi * 3 + 2] = 0;
        uv[vi * 2] = side;
        uv[vi * 2 + 1] = t;
      }
      if (s < SEG) {
        const v = s * 2;
        idx.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], s * 6);
      }
    }
    vineData.forEach((vd, i) => {
      for (let k = 0; k < vPer; k++) {
        const o = i * vPer + k;
        aRoot[o * 3] = vd.x;
        aRoot[o * 3 + 1] = vd.y;
        aRoot[o * 3 + 2] = vd.z;
        aLen[o] = vd.len;
        aWidth[o] = vd.width;
        aPhase[o] = vd.phase;
        aTone[o] = vd.tone;
      }
    });
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setAttribute('aRoot', new THREE.BufferAttribute(aRoot, 3));
    geo.setAttribute('aLen', new THREE.BufferAttribute(aLen, 1));
    geo.setAttribute('aWidth', new THREE.BufferAttribute(aWidth, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
    geo.setAttribute('aTone', new THREE.BufferAttribute(aTone, 1));
    geo.instanceCount = nVines;
    const vineMat = makeVineMaterial(palette);
    const vines = new THREE.Mesh(geo, vineMat);
    vines.frustumCulled = false;
    vines.renderOrder = 2;
    group.add(vines);
    disposables.push(geo, vineMat);
    group.userData.vineMat = vineMat;
  }

  // ----- ambient spores ---------------------------------------------------------------------
  {
    const n = 110;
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

  // ----- updraft columns (warm air) ----------------------------------------------------------
  const updrafts = level.updrafts ?? [];
  if (updrafts.length > 0) {
    group.userData.updraftGlow = [];
    group.userData.updraftMotes = [];
    updrafts.forEach((up, ui) => {
      const rx = up.rx ?? 2.2;
      const ry = up.ry ?? 3.0;
      const glowMat = makeUpdraftGlowMaterial(palette);
      glowMat.uniforms.uSeed.value = ui * 3.7 + 1.3;
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(rx * 2, ry * 2), glowMat);
      quad.position.set(up.x, up.y, 0.4);
      quad.renderOrder = 3;
      group.add(quad);
      disposables.push(quad.geometry, glowMat);
      group.userData.updraftGlow.push(glowMat);

      const count = 64;
      const p = new Float32Array(count * 3);
      const aPhase = new Float32Array(count);
      const aSeedX = new Float32Array(count);
      const aSpeed = new Float32Array(count);
      const aSize = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        p[i * 3] = up.x;
        p[i * 3 + 1] = up.y;
        p[i * 3 + 2] = 0;
        aPhase[i] = rand();
        aSeedX[i] = rand();
        aSpeed[i] = 0.09 + rand() * 0.09;
        aSize[i] = 0.1 + rand() * 0.1;
      }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(p, 3));
      pg.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
      pg.setAttribute('aSeedX', new THREE.BufferAttribute(aSeedX, 1));
      pg.setAttribute('aSpeed', new THREE.BufferAttribute(aSpeed, 1));
      pg.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
      const moteMat = makeUpdraftMoteMaterial(palette, up.x, up.y, rx, ry);
      const motes = new THREE.Points(pg, moteMat);
      motes.frustumCulled = false;
      motes.renderOrder = 29;
      group.add(motes);
      disposables.push(pg, moteMat);
      group.userData.updraftMotes.push(moteMat);
    });
  }
  void disposables;

  group.userData.update = (time, windVec, pixelScale) => {
    const wx = windVec ? windVec[0] : 0;
    const wy = windVec ? windVec[1] : 0;
    rockMat.uniforms.uTime.value = time;
    const floraMat = group.userData.floraMat;
    if (floraMat) {
      floraMat.uniforms.uTime.value = time;
      floraMat.uniforms.uWind.value.set(wx, wy);
    }
    const vineMat = group.userData.vineMat;
    if (vineMat) {
      vineMat.uniforms.uTime.value = time;
      vineMat.uniforms.uWind.value.set(wx, wy);
    }
    const sporeMat = group.userData.sporeMat;
    if (sporeMat) {
      sporeMat.uniforms.uTime.value = time;
      sporeMat.uniforms.uPixelScale.value = pixelScale;
      sporeMat.uniforms.uWind.value.set(wx, wy);
    }
    if (group.userData.updraftGlow) {
      for (const m of group.userData.updraftGlow) m.uniforms.uTime.value = time;
      for (const m of group.userData.updraftMotes) {
        m.uniforms.uTime.value = time;
        m.uniforms.uPixelScale.value = pixelScale;
      }
    }
  };

  group.userData.update(0, [0, 0], 100);

  return group;
}