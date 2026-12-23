// Procedural layered twilight sky: gradient, sun/moon, stars, aurora, clouds, three parallax ridges.
import * as THREE from 'three';
import { GLSL_NOISE, srgb } from './common.js';

export class Background {
  constructor(palette) {
    this.palette = palette;
    const U = {
      uTime: { value: 0 },
      uAspect: { value: 16 / 9 },
      uMouse: { value: new THREE.Vector2(0, 0) },
      uSeed: { value: palette.seed ?? 1.7 },
      uSkyTop: { value: srgb(palette.skyTop) },
      uSkyMid: { value: srgb(palette.skyMid) },
      uSkyLow: { value: srgb(palette.skyLow) },
      uHorizon: { value: srgb(palette.horizon) },
      uSun: { value: srgb(palette.sun) },
      uSunGlow: { value: srgb(palette.sunGlow) },
      uCloudLight: { value: srgb(palette.cloud) },
      uCloudDark: { value: srgb(palette.cloudDark) },
      uRidgeFar: { value: srgb(palette.ridgeFar) },
      uRidgeMid: { value: srgb(palette.ridgeMid) },
      uRidgeNear: { value: srgb(palette.ridgeNear) },
      uFog: { value: srgb(palette.fog) },
      uAccent: { value: srgb(palette.accent) },
      uAurora: { value: srgb(palette.aurora ?? palette.mossGlow) },
      uSunPos: { value: new THREE.Vector2(...(palette.sunPos ?? [0.72, 0.76])) },
      uSunSize: { value: palette.sunSize ?? 0.115 },
      uHorizonY: { value: palette.horizonY ?? 0.42 },
      uAuroraStrength: { value: palette.auroraStrength ?? 0.0 },
      uSunRays: { value: palette.sunRays ?? 1.0 },
      uStarDensity: { value: palette.starDensity ?? 1.0 },
    };
    this.uniforms = U;
    this.material = new THREE.ShaderMaterial({
      uniforms: U,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform float uTime, uAspect, uSeed, uSunSize, uHorizonY, uAuroraStrength, uSunRays, uStarDensity;
        uniform vec2 uMouse, uSunPos;
        uniform vec3 uSkyTop, uSkyMid, uSkyLow, uHorizon, uSun, uSunGlow;
        uniform vec3 uCloudLight, uCloudDark, uRidgeFar, uRidgeMid, uRidgeNear, uFog, uAccent, uAurora;
        ${GLSL_NOISE}

        void main() {
          vec2 uv = vUv;
          float h = uv.y;
          float par = uMouse.x * 0.012;
          float vert = uMouse.y * 0.006;

          // --- sky gradient
          vec3 col = mix(uSkyLow, uSkyMid, smoothstep(0.18, 0.50, h));
          col = mix(col, uSkyTop, smoothstep(0.48, 0.98, h));
          float lowGlow = 1.0 - smoothstep(uHorizonY - 0.28, uHorizonY + 0.05, h);
          col = mix(col, uHorizon, lowGlow * 0.82);

          // --- sun / moon geometry
          vec2 sun = uSunPos + vec2(par * 1.4, -vert);
          vec2 ds = (uv - sun) * vec2(uAspect, 1.0);
          float sd = length(ds);
          float glowWide = exp(-sd * 3.6);
          float glowTight = exp(-sd * 10.5);
          col += uSunGlow * (glowWide * 0.46 + glowTight * 0.52);
          col += uSunGlow * 0.24 * exp(-pow((uv.x - sun.x - par * 1.5) * 2.1, 2.0)) * (1.0 - smoothstep(0.12, uHorizonY + 0.06, h));

          // --- stars (rotated slightly, sparse, twinkling)
          vec2 sp = uv * vec2(uAspect, 1.0) * 138.0;
          sp.x += uTime * 0.35;
          vec2 sid = floor(sp);
          vec2 sf = fract(sp) - 0.5;
          float sr = hash21(sid + uSeed * 5.1);
          float sr2 = hash21(sid * 1.7 + 3.3 + uSeed);
          float starOn = step(0.9962, sr);
          vec2 soff = (vec2(hash21(sid + 9.1), hash21(sid + 2.7)) - 0.5) * 0.55;
          float starShape = smoothstep(0.34, 0.02, length(sf - soff));
          float twinkle = 0.55 + 0.45 * sin(uTime * (1.2 + sr2 * 2.4) + sr * 44.0);
          float starMask = smoothstep(0.30, 0.58, h) * smoothstep(0.20, 0.42, sd) * uStarDensity;
          col += mix(vec3(1.0, 0.95, 0.86), uAccent, sr2 * 0.7) * starOn * starShape * twinkle * starMask * (1.2 + sr2);

          // --- aurora curtains
          if (uAuroraStrength > 0.001) {
            float ax = uv.x * uAspect * 1.25 + uTime * 0.012 + uSeed;
            float wave = sin(ax * 2.4 + uTime * 0.25) * 0.055 + sin(ax * 5.7 - uTime * 0.18) * 0.022;
            float band = exp(-pow((h - 0.73 - wave + vert) * 8.5, 2.0));
            float curtain = 0.52 + 0.48 * sin(ax * 21.0 + sin(ax * 3.1 + uTime * 0.33) * 2.2);
            float fold = smoothstep(0.15, 0.85, curtain * (0.6 + 0.5 * fbm(vec2(ax * 3.0 + uTime * 0.05, 2.1))));
            float mask = smoothstep(0.36, 0.52, h) * (1.0 - smoothstep(0.9, 0.99, h));
            vec3 acol = mix(uAurora, mix(uAurora, vec3(1.0, 1.0, 1.0), 0.45), smoothstep(0.5, 0.95, fold));
            col += acol * band * fold * mask * uAuroraStrength * 0.85;
            // secondary lower curtain
            float band2 = exp(-pow((h - 0.60 - wave * 0.6) * 11.0, 2.0));
            col += uAurora * band2 * (0.4 + 0.6 * curtain) * mask * uAuroraStrength * 0.22;
          }

          // --- disc with subtle surface texture
          float disc = 1.0 - smoothstep(uSunSize * 0.94, uSunSize * 1.02, sd);
          float ring = exp(-pow((sd - uSunSize) * 62.0, 2.0)) * 0.35;
          float surf = fbm(ds * 18.0 + uSeed * 2.2);
          vec3 discCol = mix(uSunGlow, uSun, smoothstep(uSunSize, uSunSize * 0.45, sd));
          discCol *= 0.93 + 0.12 * smoothstep(0.35, 0.75, surf);
          // soft planet terminator shading on the lower-right
          float shade = smoothstep(uSunSize * 0.35, uSunSize * 1.07, length(ds - vec2(-uSunSize * 0.24, uSunSize * 0.22)));
          discCol *= 1.0 - shade * 0.22;
          col = mix(col, discCol, disc * 0.97);
          col += uSun * ring;

          // --- sun rays
          float ang = atan(ds.y, ds.x);
          float rays = pow(max(0.0, sin(ang * 11.0 + sin(ang * 3.0) * 2.0 + uSeed * 4.0)), 13.0) * exp(-sd * 2.1);
          col += uSunGlow * rays * 0.115 * uSunRays * smoothstep(uSunSize * 0.9, uSunSize * 2.0, sd);

          // --- clouds
          float cx = (uv.x + par * 1.8) * uAspect;
          float c1 = fbm(vec2(cx * 1.45 + uTime * 0.013 + uSeed * 0.33, h * 3.1 + 1.3));
          float c2 = fbm(vec2(cx * 2.65 - uTime * 0.021 + 4.7, h * 5.8 + 7.4));
          float band = smoothstep(0.17, 0.32, h) * (1.0 - smoothstep(0.65, 0.86, h));
          float mask1 = smoothstep(0.50 + (h - 0.5) * 0.30, 0.77 + (h - 0.5) * 0.30, c1) * band;
          float mask2 = smoothstep(0.57, 0.79, c2) * smoothstep(0.29, 0.42, h) * (1.0 - smoothstep(0.68, 0.82, h));
          float litCloud = smoothstep(0.42, 0.86, c1) * 0.62 + glowWide * 0.68;
          vec3 ccol = mix(uCloudDark, uCloudLight, clamp(litCloud, 0.0, 1.0));
          ccol += uSunGlow * glowTight * 0.35;
          col = mix(col, ccol, mask1 * 0.50);
          col = mix(col, mix(uCloudDark, uFog, 0.34), mask2 * 0.23);

          // --- three parallax mountain/rust-reef ridges
          float rx = (uv.x + par) * uAspect;
          float r1 = 0.405 + 0.058 * fbm(vec2(rx * 0.92 + uSeed * 3.1, 1.7)) + 0.012 * vnoise(vec2(rx * 4.6 + uSeed, 4.0)) - vert * 0.3;
          float m1 = 1.0 - smoothstep(r1 - 0.0025, r1 + 0.0025, h);
          vec3 col1 = mix(uRidgeFar, uFog, 0.26 + 0.18 * (1.0 - smoothstep(0.34, 0.56, h)));
          col1 += uSunGlow * 0.24 * exp(-pow((uv.x - sun.x) * 1.45, 2.0)) * (1.0 - smoothstep(r1, r1 + 0.16, h));
          col = mix(col, col1, m1);

          float rx2 = (uv.x + par * 1.55) * uAspect;
          float r2 = 0.335 + 0.078 * fbm(vec2(rx2 * 1.28 + 7.2 + uSeed, 2.4)) + 0.012 * vnoise(vec2(rx2 * 5.5, 8.0)) - vert * 0.55;
          float m2 = 1.0 - smoothstep(r2 - 0.002, r2 + 0.002, h);
          vec3 col2 = mix(uRidgeMid, uRidgeFar, 0.20 + 0.25 * (1.0 - smoothstep(0.25, 0.52, h)));
          float rim2 = exp(-pow((h - r2) * 52.0, 2.0)) * 0.18;
          col2 += uFog * rim2;
          col = mix(col, col2, m2);

          float rx3 = (uv.x + par * 2.25) * uAspect;
          float r3 = 0.252 + 0.095 * fbm(vec2(rx3 * 1.85 + 13.4 + uSeed, 5.6)) + 0.016 * vnoise(vec2(rx3 * 6.8, 11.0)) - vert * 0.85;
          float m3 = 1.0 - smoothstep(r3 - 0.002, r3 + 0.002, h);
          vec3 col3 = mix(uRidgeNear, uRidgeMid, 0.16 + 0.24 * (1.0 - smoothstep(0.18, 0.45, h)));
          float rim3 = exp(-pow((h - r3) * 62.0, 2.0)) * 0.12;
          col3 += uMossRim(col3, uFog, rim3);
          col = mix(col, col3, m3);

          // --- deep water / canyon floor below the closest ridge (fills gaps between islands)
          float seaWave = 0.010 * sin(rx * 8.0 + uTime * 0.55) + 0.014 * (fbm(vec2(rx * 2.6 + 1.3, h * 7.0 + uTime * 0.06)) - 0.5);
          float seaLine = 0.243 + seaWave;
          float seaMask = 1.0 - smoothstep(seaLine - 0.006, seaLine + 0.006, h);
          vec3 deepCol = mix(mix(uRidgeNear, uSkyTop, 0.40), vec3(0.03, 0.06, 0.09), smoothstep(0.24, 0.02, h) * 0.55);
          vec3 seaCol = mix(deepCol, uFog, 0.16 * (1.0 - smoothstep(0.16, 0.25, h)));
          float sunTrack = exp(-pow((uv.x - sun.x) * 4.5, 2.0)) * (1.0 - smoothstep(seaLine - 0.16, seaLine, h));
          seaCol += uSunGlow * sunTrack * 0.22;
          col = mix(col, seaCol, seaMask * 0.94);
          col += uFog * exp(-pow((h - seaLine) * 90.0, 2.0)) * 0.16 * (0.55 + 0.45 * sin(rx * 5.0 + uTime * 0.2));

          // --- low mist veil over horizon
          float mistNoise = fbm(vec2(rx * 1.25 + uTime * 0.025, h * 5.5 + 3.0));
          float mist = exp(-pow((h - 0.405) * 7.5, 2.0)) * (0.30 + 0.55 * mistNoise);
          col = mix(col, uFog, mist * 0.25);

          // soft top darkening for HUD legibility
          col *= mix(1.0, 0.86, smoothstep(0.80, 1.0, h));
          // subtle film grain
          col += (hash21(gl_FragCoord.xy + fract(uTime) * 133.0) - 0.5) * 0.016;

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `,
    });
    // Small helper function injected into the shader source above.
    this.material.fragmentShader = this.material.fragmentShader.replace(
      'void main() {',
      `vec3 uMossRim(vec3 base, vec3 fog, float rim) { return base + fog * rim; }\nvoid main() {`,
    );
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = -100;
    this.mesh.frustumCulled = false;
  }

  setSize(viewW, viewH, aspect) {
    this.mesh.scale.set(viewW, viewH, 1);
    this.uniforms.uAspect.value = aspect;
  }

  setMouse(nx, ny) {
    this.uniforms.uMouse.value.set(nx, ny);
  }

  update(time) {
    this.uniforms.uTime.value = time;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}