// Shared visual helpers for GOOFLOW's hand-built 2.5D renderer.
import * as THREE from 'three';

/** Convert #rrggbb to a display-space vec3 (custom shaders write straight to the canvas). */
export function srgb(hex) {
  const c = new THREE.Color();
  c.setStyle(hex, THREE.NoColorSpace);
  return new THREE.Vector3(c.r, c.g, c.b);
}

export function mixVec(a, b, t) {
  return new THREE.Vector3(
    a.x + (b.x - a.x) * t,
    a.y + (b.y - a.y) * t,
    a.z + (b.z - a.z) * t,
  );
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function hash01(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Additive ring used for anchor halos, build previews, cursor and shockwaves.
 * The plane is 2x2 world units at scale 1; the ring itself sits at uRadius of
 * normalised radius (default 0.82 => 0.82 * scale world units).
 */
export class HaloRing {
  constructor(color, opts = {}) {
    const uniforms = {
      uColor: { value: color.clone ? color.clone() : srgb(color) },
      uOpacity: { value: opts.opacity ?? 1 },
      uTime: { value: 0 },
      uRadius: { value: opts.radius ?? 0.82 },
      uThickness: { value: opts.thickness ?? 0.045 },
      uDash: { value: opts.dash ?? 0 },
      uSpin: { value: opts.spin ?? 0 },
      uPhase: { value: opts.phase ?? 0 },
      uOuter: { value: opts.outer ?? 1 },
    };
    this.uniforms = uniforms;
    this.material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uColor;
        uniform float uOpacity, uTime, uRadius, uThickness, uDash, uSpin, uPhase, uOuter;
        varying vec2 vUv;
        void main() {
          vec2 q = (vUv - 0.5) * 2.0;
          float d = length(q);
          float ang = atan(q.y, q.x);
          float ring = exp(-pow((d - uRadius) / uThickness, 2.0));
          float dash = 1.0;
          if (uDash > 0.01) {
            dash = 0.32 + 0.68 * smoothstep(-0.25, 0.35, sin(ang * uDash + uTime * uSpin + uPhase));
          }
          float outer = exp(-pow((d - uRadius - 0.13) / 0.032, 2.0)) * uOuter;
          float glow = exp(-pow((d - uRadius) / 0.24, 2.0)) * 0.22;
          float a = (ring * dash + outer * 0.5 + glow * (0.4 + 0.6 * dash)) * uOpacity;
          a *= smoothstep(1.0, 0.86, d);
          vec3 col = uColor * (0.9 + ring * 0.55 + outer * 0.35);
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.order ?? 33;
    if (opts.scale) this.mesh.scale.setScalar(opts.scale);
    if (opts.position) this.mesh.position.set(opts.position[0], opts.position[1], 0);
  }

  setPosition(x, y) {
    this.mesh.position.set(x, y, 0);
  }

  setScale(s) {
    this.mesh.scale.setScalar(s);
  }

  setOpacity(v) {
    this.uniforms.uOpacity.value = v;
  }

  setColor(color) {
    this.uniforms.uColor.value.copy(color);
  }

  setTime(t) {
    this.uniforms.uTime.value = t;
  }
}

/** GLSL value-noise + fbm snippet shared by several shaders. */
export const GLSL_NOISE = /* glsl */ `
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
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.02 + vec2(17.3, 9.1);
      a *= 0.5;
    }
    return v;
  }
  float fbm1(float x) {
    return fbm(vec2(x, 3.17));
  }
`;