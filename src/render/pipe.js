// Industrial fleshy-metal pipes. Local space: mouth at origin opening toward -x, body runs toward +x.
// Rotate the group by `angle` (radians, CCW): angle 0 -> opens left, angle PI/2 -> opens downward.
import * as THREE from 'three';

function shapeGeometry(shape, curveSegments = 10) {
  return new THREE.ShapeGeometry(shape, curveSegments);
}

function tubeGeometry(xs, yFn, curveSegments = 8) {
  const s = new THREE.Shape();
  s.moveTo(xs[0], yFn(xs[0]));
  for (let i = 1; i < xs.length; i++) s.lineTo(xs[i], yFn(xs[i]));
  for (let i = xs.length - 1; i >= 0; i--) s.lineTo(xs[i], -yFn(xs[i]));
  s.closePath();
  return shapeGeometry(s, curveSegments);
}

function ellipseGeometry(cx, cy, rx, ry) {
  const s = new THREE.Shape();
  s.absellipse(cx, cy, rx, ry, 0, Math.PI * 2, false, 0);
  return shapeGeometry(s, 24);
}

const METAL_VERT = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const METAL_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBase, uHi, uDark, uGlow;
  uniform float uR, uSeam, uTime;
  varying vec2 vPos;
  void main() {
    float t = clamp(vPos.y / (uR * 0.96) * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uDark, uBase, smoothstep(0.02, 0.55, t));
    col = mix(col, uHi, smoothstep(0.58, 0.86, t) * 0.82);
    col = mix(col, uDark, smoothstep(0.93, 1.0, t) * 0.5);
    col += uHi * 0.26 * smoothstep(0.06, 0.0, abs(t - 0.72));
    float brush = sin(vPos.x * 31.0 + sin(vPos.x * 2.7) * 3.0) * 0.5 + 0.5;
    col *= 0.93 + 0.10 * brush;
    if (uSeam > 0.5) {
      float p = fract((vPos.x - 0.4) / 2.2);
      float line = smoothstep(0.04, 0.0, min(p, 1.0 - p));
      col *= 1.0 - 0.30 * line;
      col *= 1.0 - 0.16 * smoothstep(0.55, 0.72, vPos.y / uR) * 0.0;
    }
    // Inner glow spilling out of the mouth.
    float spill = exp(-max(vPos.x, 0.0) * 1.25) * (0.35 + 0.65 * smoothstep(0.15, 0.65, t));
    col += uGlow * spill * 0.20;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const HOLE_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uHole, uGlow, uRim;
  uniform float uCx, uRx, uRy, uTime;
  varying vec2 vPos;
  void main() {
    vec2 e = vec2((vPos.x - uCx) / uRx, vPos.y / uRy);
    float d = length(e);
    if (d > 1.03) discard;
    float ang = atan(e.y, e.x);
    float swirl = 0.5 + 0.5 * sin(ang * 3.0 - uTime * 2.1 + d * 7.0);
    float inner = smoothstep(0.95, 0.15, d);
    float pulse = 0.85 + 0.15 * sin(uTime * 2.4);
    vec3 col = mix(uHole, uGlow, 0.10 + 0.38 * inner * pulse + 0.14 * swirl * (0.4 + inner));
    float rim = smoothstep(0.84, 0.98, d);
    col = mix(col, uRim, rim * 0.72);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const RIM_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uBase, uHi, uDark;
  uniform float uRy;
  varying vec2 vPos;
  void main() {
    float t = clamp(vPos.y / uRy * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uDark, uBase, smoothstep(0.0, 0.4, t));
    col = mix(col, uHi, smoothstep(0.35, 0.9, t) * 0.9);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const STRIPE_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uAccent, uDark, uHi;
  uniform float uTime;
  varying vec2 vPos;
  void main() {
    float s = step(0.5, fract((vPos.x * 0.95 + vPos.y * 0.75) * 1.45));
    vec3 col = mix(uAccent, uDark, s);
    col += uHi * 0.12 * smoothstep(0.5, 0.9, fract(vPos.y * 0.5 + 0.2));
    col *= 0.92 + 0.08 * sin(uTime * 1.5 + vPos.x * 3.0);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HALO_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    vec2 c = (vUv - 0.5) * 2.0;
    float d = length(c);
    float a = smoothstep(1.0, 0.1, d);
    a = pow(a, 2.4) * (0.72 + 0.28 * sin(uTime * 2.2));
    gl_FragColor = vec4(uColor, a * 0.34);
  }
`;

export function createPipe({ x, y, r = 1.3, angle = 0, palette, bodyLength = 18, spout = false }) {
  const group = new THREE.Group();
  group.position.set(x, y, 3.2);
  group.rotation.z = angle;
  const mats = [];

  const col = {
    base: new THREE.Color(palette.pipeBase),
    hi: new THREE.Color(palette.pipeHi),
    dark: new THREE.Color(palette.pipeDark),
    glow: new THREE.Color(palette.pipeGlow),
    accent: new THREE.Color(palette.accent),
  };

  const metalMat = new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: col.base },
      uHi: { value: col.hi },
      uDark: { value: col.dark },
      uGlow: { value: col.glow },
      uR: { value: r },
      uSeam: { value: spout ? 0.0 : 1.0 },
      uTime: { value: 0 },
    },
    vertexShader: METAL_VERT,
    fragmentShader: METAL_FRAG,
  });
  mats.push(metalMat);

  // ----- main tube body ----------------------------------------------------------------------
  const bodyTop = (xx) => r * (0.80 + 0.17 * Math.exp(-(xx - 0.62) * 0.55));
  const bodyXs = [0.58, 1.2, 2.2, 3.6, 5.4, 7.8, 10.6, 13.8, bodyLength];
  const bodyGeo = tubeGeometry(bodyXs, bodyTop);
  const body = new THREE.Mesh(bodyGeo, metalMat);
  body.position.z = 0.0;
  group.add(body);

  // Slightly fatter dark silhouette behind the tube for a soft outline.
  const outlineMat = new THREE.MeshBasicMaterial({ color: palette.pipeDark, side: THREE.DoubleSide });
  mats.push(outlineMat);
  {
    const s = new THREE.Shape();
    const pts = [0.52, 1.2, 2.2, 3.6, 5.4, 7.8, 10.6, 13.8, bodyLength];
    const f = (xx) => bodyTop(xx) + 0.045 * (spout ? 0.6 : 1.0);
    s.moveTo(pts[0], f(pts[0]));
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i], f(pts[i]));
    for (let i = pts.length - 1; i >= 0; i--) s.lineTo(pts[i], -f(pts[i]));
    s.closePath();
    const g = shapeGeometry(s, 6);
    const m = new THREE.Mesh(g, outlineMat);
    m.position.z = -0.03;
    group.add(m);
  }

  // ----- mouth bell --------------------------------------------------------------------------
  const bellLen = 1.28;
  const bellTop = (xx) => r * (0.86 + 0.46 * Math.pow(Math.max(0, 1 - xx / bellLen), 2.1));
  const bellXs = [0.0, 0.14, 0.32, 0.54, 0.78, 1.02, 1.28];
  const bellGeo = tubeGeometry(bellXs, bellTop);
  const bell = new THREE.Mesh(bellGeo, metalMat);
  bell.position.z = 0.04;
  group.add(bell);

  // Dark outline slab at the very front of the bell.
  {
    const g = tubeGeometry(bellXs, (xx) => bellTop(xx) + 0.05);
    const m = new THREE.Mesh(g, outlineMat);
    m.position.z = 0.035;
    group.add(m);
  }

  // ----- mouth opening: metallic outer rim ring, hole, additive halo --------------------------
  const openCx = 0.10;
  const openRx = 0.46 * (spout ? 0.8 : 1.0);
  const openRy = r * 1.02;

  const rimMat = new THREE.ShaderMaterial({
    uniforms: { uBase: { value: col.base }, uHi: { value: col.hi }, uDark: { value: col.dark }, uRy: { value: openRy } },
    vertexShader: METAL_VERT,
    fragmentShader: RIM_FRAG,
  });
  mats.push(rimMat);
  const rimGeo = ellipseGeometry(openCx, 0, openRx + 0.17, openRy + 0.17);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.position.z = 0.06;
  group.add(rim);

  const holeMat = new THREE.ShaderMaterial({
    uniforms: {
      uHole: { value: col.dark },
      uGlow: { value: col.glow },
      uRim: { value: col.base },
      uCx: { value: openCx },
      uRx: { value: openRx },
      uRy: { value: openRy },
      uTime: { value: 0 },
    },
    vertexShader: METAL_VERT,
    fragmentShader: HOLE_FRAG,
  });
  mats.push(holeMat);
  const holeGeo = ellipseGeometry(openCx, 0, openRx, openRy);
  const hole = new THREE.Mesh(holeGeo, holeMat);
  hole.position.z = 0.07;
  group.add(hole);

  // Thin dark inner lip for definition.
  {
    const g = ellipseGeometry(openCx, 0, openRx * 0.86, openRy * 0.86);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: palette.pipeDark, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    mats.push(m.material);
    m.position.z = 0.075;
    group.add(m);
  }

  const haloMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: col.glow }, uTime: { value: 0 } },
    vertexShader: HALO_VERT,
    fragmentShader: HALO_FRAG,
  });
  mats.push(haloMat);
  const haloSize = r * (spout ? 2.6 : 5.4);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(haloSize, haloSize), haloMat);
  halo.position.set(openCx, 0, 0.08);
  halo.renderOrder = 5;
  group.add(halo);

  // ----- rivets around the collar --------------------------------------------------------------
  {
    const rivetMat = new THREE.MeshBasicMaterial({ color: palette.pipeHi, side: THREE.DoubleSide });
    mats.push(rivetMat);
    const boltXs = spout ? [0.42, 0.86] : [0.34, 0.68, 1.0];
    for (const bx of boltXs) {
      const y = bellTop(bx) * 0.78;
      for (const s of [-1, 1]) {
        const bg = new THREE.CircleGeometry(Math.max(0.028, r * 0.036), 8);
        const bm = new THREE.Mesh(bg, rivetMat);
        bm.position.set(bx, s * y, 0.09);
        group.add(bm);
      }
    }
  }

  // ----- coupling flanges along the body -------------------------------------------------------
  {
    const flangeXs = [];
    const step = spout ? 2.3 : 2.15;
    for (let fx = 1.72; fx < bodyLength - 0.6; fx += step) {
      if (fx < 1.95) continue;
      flangeXs.push(fx);
    }
    if (flangeXs.length === 0) flangeXs.push(1.6);
    const w = spout ? 0.15 : 0.17;
    for (const fx of flangeXs) {
      const hy = bodyTop(fx) + (spout ? 0.05 : 0.085);
      const g = tubeGeometry([fx - w, fx - w * 0.3, fx + w * 0.3, fx + w], (xx) => {
        const t = 1 - Math.abs(xx - fx) / w;
        return hy - 0.02 * (1 - Math.max(0, t));
      });
      const m = new THREE.Mesh(g, metalMat);
      m.position.z = 0.035;
      group.add(m);
      const og = tubeGeometry([fx - w - 0.035, fx - w * 0.3, fx + w * 0.3, fx + w + 0.035], () => hy + 0.04);
      const om = new THREE.Mesh(og, outlineMat);
      om.position.z = 0.028;
      group.add(om);
    }
  }

  // ----- hazard stripe band ---------------------------------------------------------------------
  if (!spout) {
    const bx0 = 2.78;
    const bx1 = 3.62;
    const bandXs = [bx0, bx0 + 0.2, bx0 + 0.42, bx0 + 0.62, bx1];
    const bandGeo = tubeGeometry(bandXs, (xx) => bodyTop(xx) * 0.9);
    const stripeMat = new THREE.ShaderMaterial({
      uniforms: {
        uAccent: { value: col.accent },
        uDark: { value: col.dark },
        uHi: { value: col.hi },
        uTime: { value: 0 },
      },
      vertexShader: METAL_VERT,
      fragmentShader: STRIPE_FRAG,
    });
    mats.push(stripeMat);
    const band = new THREE.Mesh(bandGeo, stripeMat);
    band.position.z = 0.045;
    group.add(band);
  }

  // A tiny leaking droplet hanging under the spout mouth.
  let spoutDrop = null;
  if (spout) {
    const dropMat = new THREE.MeshBasicMaterial({ color: palette.fluidEdge, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    mats.push(dropMat);
    spoutDrop = new THREE.Mesh(new THREE.CircleGeometry(Math.max(0.05, r * 0.16), 10), dropMat);
    spoutDrop.position.set(0.03, -openRy * 1.28, 0.09);
    spoutDrop.scale.set(0.8, 1.35, 1);
    group.add(spoutDrop);
  }

  group.userData = {
    r,
    spout,
    mats,
    drop: spoutDrop,
    update(time) {
      metalMat.uniforms.uTime.value = time;
      holeMat.uniforms.uTime.value = time;
      haloMat.uniforms.uTime.value = time;
      for (const m of mats) if (m.uniforms && m.uniforms.uTime) m.uniforms.uTime.value = time;
      if (spoutDrop) {
        const bob = 0.92 + 0.08 * Math.sin(time * 2.6);
        spoutDrop.scale.set(0.8 * bob, 1.35 * bob, 1);
      }
    },
  };

  return group;
}