// Soft-body goo liquid: CPU double-density-relaxation particles (Rust) are splatted as
// Gaussian metaballs into a half-resolution field, then composited as a shaded, glossy,
// pulsating liquid body with surface normals derived from the metaball gradient.
import * as THREE from 'three';

const MAX_FLUID = 640;

const SPLAT_VERT = /* glsl */ `
  attribute float aRadius;
  attribute float aSeed;
  uniform float uPxPerWorld;
  uniform float uTime;
  varying float vSeed;
  void main() {
    vec4 mv = viewMatrix * vec4(position.xy, 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
    float breathe = 1.0 + 0.06 * sin(uTime * 2.2 + aSeed * 6.28);
    float size = aRadius * 2.0 * 2.6 * breathe * uPxPerWorld;
    gl_PointSize = max(size, 1.5);
    vSeed = aSeed;
  }
`;

const SPLAT_FRAG = /* glsl */ `
  precision highp float;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 4.2);
    float broad = exp(-d * d * 1.75);
    // R = metaball density, G = wide halo, B = tiny seed shimmer, A = 1
    gl_FragColor = vec4(core * 1.0, broad * 0.55, 0.5 + 0.5 * sin(vSeed * 37.0), 1.0);
  }
`;

const COMP_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const COMP_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uField;
  uniform vec2 uFieldTexel;
  uniform float uTime;
  uniform float uThreshold;
  uniform float uNormalScale;
  uniform float uAspect;
  uniform vec3 uFluid, uFluidDeep, uFluidHi, uFluidEdge, uSpark, uAccent;
  varying vec2 vUv;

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
      p = p * 2.03 + vec2(13.7, 7.1);
      amp *= 0.5;
    }
    return s;
  }

  void main() {
    vec2 texel = uFieldTexel;
    vec4 fc = texture2D(uField, vUv);
    float c = fc.r;
    float g = fc.g;

    // Central-difference gradient of the density field -> fake 3D liquid normal.
    vec2 e = texel * 1.6;
    float cl = texture2D(uField, vUv - vec2(e.x, 0.0)).r;
    float cr = texture2D(uField, vUv + vec2(e.x, 0.0)).r;
    float cb = texture2D(uField, vUv - vec2(0.0, e.y)).r;
    float ct = texture2D(uField, vUv + vec2(0.0, e.y)).r;
    vec2 grad = vec2(cr - cl, ct - cb) * 0.5;
    // Slight temporal wobble of the surface normal sells the jiggly liquid feel.
    grad += 0.012 * vec2(sin(uTime * 2.3 + vUv.y * 24.0), cos(uTime * 2.0 + vUv.x * 19.0));
    vec3 n = normalize(vec3(-grad * uNormalScale, 1.0));

    float th = uThreshold;
    float aa = 0.035;
    float inside = smoothstep(th - aa, th + aa, c);
    float t = clamp((c - th) / (1.0 - th), 0.0, 1.0);

    vec3 L = normalize(vec3(-0.48, 0.62, 0.62));
    float diff = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 42.0);
    float fres = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.2);

    // Body gradient: deep tones in dense pools, brighter at the thinner edges.
    vec3 body = mix(uFluid, uFluidDeep, smoothstep(0.0, 0.75, t) * 0.72);
    body = mix(body, uFluidDeep * 0.82, smoothstep(0.55, 1.0, t) * 0.30);

    // Slow interior caustic veins.
    vec2 w = vec2(vUv.x * uAspect, vUv.y);
    float ca = fbm(w * 6.5 + vec2(uTime * 0.16, -uTime * 0.21));
    float ca2 = fbm(w * 11.0 - vec2(uTime * 0.28, uTime * 0.12) + ca * 1.7);
    float veins = smoothstep(0.52, 0.78, ca * 0.6 + ca2 * 0.5) * (1.0 - smoothstep(0.6, 1.0, t));
    body += mix(uFluid, uFluidHi, 0.55) * veins * 0.30;

    // Directional shading and glossy highlights.
    body *= 0.80 + 0.42 * diff;
    body += uFluidEdge * fres * 0.34;
    body += uSpark * spec * 0.85;

    // Bright gel rim right at the surface.
    float rim = smoothstep(th - 0.20, th + 0.02, c) * (1.0 - smoothstep(th + 0.04, th + 0.45, c));
    body = mix(body, uFluidHi, rim * 0.30);
    body += uFluidEdge * rim * 0.22;

    // Tiny twinkling bubbles / sparkles near the surface.
    float sp = vnoise(w * 26.0 + vec2(uTime * 0.3, 0.0));
    float sparkle = smoothstep(0.86, 0.98, sp) * smoothstep(0.02, 0.25, t) * (1.0 - smoothstep(0.5, 0.9, t));
    body += uSpark * sparkle * 0.55;

    // Soft glowing aura outside the liquid.
    float halo = smoothstep(0.06, 0.52, g) * 0.42 + pow(max(g - 0.35, 0.0), 2.0) * 0.35;
    halo *= 1.0 - inside;
    vec3 haloCol = mix(uFluid, uFluidEdge, 0.55) + uAccent * 0.08;

    float alpha = inside;
    vec3 col = body;
    if (inside < 0.999) {
      float hmix = clamp(halo * (1.0 - inside), 0.0, 1.0);
      alpha = clamp(inside + hmix, 0.0, 1.0);
      col = mix(haloCol, body, inside / max(inside + hmix, 0.0001));
    }
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const ACID_VERT = /* glsl */ `
  varying vec2 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xy;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ACID_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uSurfaceY;
  uniform vec3 uAcid, uAcidDeep, uAcidHi, uAccent;
  varying vec2 vWorld;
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
    float s = 0.0, amp = 0.5;
    for (int i = 0; i < 4; i++) { s += amp * vnoise(p); p = p * 2.03 + vec2(11.3, 5.7); amp *= 0.5; }
    return s;
  }
  void main() {
    float surf = uSurfaceY + 0.045 * sin(vWorld.x * 1.35 + uTime * 1.25) + 0.025 * sin(vWorld.x * 3.4 - uTime * 2.0);
    float depth = surf - vWorld.y;
    if (depth < -0.06) discard;
    float line = smoothstep(0.11, 0.0, abs(depth)) * (0.72 + 0.28 * sin(vWorld.x * 2.2 - uTime * 2.6));
    float bodyMask = smoothstep(0.02, -0.03, depth);
    float dn = clamp(depth / 3.8, 0.0, 1.0);
    float n = fbm(vec2(vWorld.x * 2.1 + uTime * 0.16, vWorld.y * 2.4 - uTime * 0.22));
    float n2 = fbm(vec2(vWorld.x * 5.2 - uTime * 0.3, vWorld.y * 5.0 + uTime * 0.18));
    vec3 col = mix(uAcid, uAcidDeep, smoothstep(0.0, 0.55, dn));
    col = mix(col, uAcidDeep * 0.6, smoothstep(0.45, 1.0, dn));
    col += uAcid * (0.09 + 0.20 * smoothstep(0.5, 0.8, n) * (1.0 - dn * 0.5));
    // Rising bubbles.
    float bub = smoothstep(0.72, 0.9, n2) * (1.0 - smoothstep(0.35, 0.95, dn));
    col = mix(col, uAcidHi, bub * 0.45);
    // Bright meniscus line at the surface.
    col = mix(col, uAcidHi, line * 0.8);
    col += uAccent * line * 0.18;
    float alpha = max(bodyMask, line * 0.95);
    // Soft glow above the surface.
    float glow = smoothstep(0.46, 0.0, depth) * smoothstep(-0.06, 0.0, depth) * 0.0; // reserved
    if (alpha < 0.012) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createFluidRenderer(renderer, palette) {
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  const canFloat =
    renderer.capabilities.isWebGL2 &&
    (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));

  const fieldRT = new THREE.WebGLRenderTarget(Math.max(2, Math.floor(size.x * 0.5)), Math.max(2, Math.floor(size.y * 0.5)), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    type: canFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
  });
  fieldRT.texture.generateMipmaps = false;
  fieldRT.texture.wrapS = THREE.ClampToEdgeWrapping;
  fieldRT.texture.wrapT = THREE.ClampToEdgeWrapping;

  // ----- splat pass --------------------------------------------------------------------------
  const positions = new Float32Array(MAX_FLUID * 3);
  const radii = new Float32Array(MAX_FLUID);
  const seeds = new Float32Array(MAX_FLUID);
  const ptGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const radAttr = new THREE.BufferAttribute(radii, 1).setUsage(THREE.DynamicDrawUsage);
  const seedAttr = new THREE.BufferAttribute(seeds, 1).setUsage(THREE.DynamicDrawUsage);
  ptGeo.setAttribute('position', posAttr);
  ptGeo.setAttribute('aRadius', radAttr);
  ptGeo.setAttribute('aSeed', seedAttr);
  ptGeo.setDrawRange(0, 0);

  const splatMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPxPerWorld: { value: 40 },
      uTime: { value: 0 },
    },
    vertexShader: SPLAT_VERT,
    fragmentShader: SPLAT_FRAG,
  });
  const points = new THREE.Points(ptGeo, splatMat);
  points.frustumCulled = false;
  const splatScene = new THREE.Scene();
  splatScene.add(points);
  const splatCam = new THREE.OrthographicCamera(-12, 12, 6.75, -6.75, 0.1, 50);
  splatCam.position.set(0, 0, 10);

  // ----- composite pass ---------------------------------------------------------------------
  const compMat = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uField: { value: fieldRT.texture },
      uFieldTexel: { value: new THREE.Vector2(1 / fieldRT.width, 1 / fieldRT.height) },
      uTime: { value: 0 },
      uThreshold: { value: 0.52 },
      uNormalScale: { value: 2.6 },
      uAspect: { value: 16 / 9 },
      uFluid: { value: new THREE.Color(palette.fluid) },
      uFluidDeep: { value: new THREE.Color(palette.fluidDeep) },
      uFluidHi: { value: new THREE.Color(palette.fluidHi) },
      uFluidEdge: { value: new THREE.Color(palette.fluidEdge) },
      uSpark: { value: new THREE.Color(palette.spark ?? palette.fluidHi) },
      uAccent: { value: new THREE.Color(palette.accent) },
    },
    vertexShader: COMP_VERT,
    fragmentShader: COMP_FRAG,
  });
  const compScene = new THREE.Scene();
  const compMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compMat);
  compMesh.frustumCulled = false;
  compScene.add(compMesh);
  const compCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let particleCount = 0;

  function resize() {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.floor(size.x * 0.5));
    const h = Math.max(2, Math.floor(size.y * 0.5));
    fieldRT.setSize(w, h);
    compMat.uniforms.uFieldTexel.value.set(1 / w, 1 / h);
  }

  function updateField(memory, fluidPtr, fluidLen, time) {
    particleCount = Math.min(fluidLen | 0, MAX_FLUID);
    if (particleCount > 0 && fluidPtr) {
      const fv = new Float32Array(memory.buffer, fluidPtr, particleCount * 4);
      for (let i = 0; i < particleCount; i++) {
        const o = i * 4;
        positions[i * 3] = fv[o];
        positions[i * 3 + 1] = fv[o + 1];
        positions[i * 3 + 2] = 0;
        radii[i] = fv[o + 2];
        seeds[i] = fv[o + 3];
      }
      posAttr.needsUpdate = true;
      radAttr.needsUpdate = true;
      seedAttr.needsUpdate = true;
    }
    ptGeo.setDrawRange(0, particleCount);
    splatMat.uniforms.uTime.value = time;
    compMat.uniforms.uTime.value = time;
    return particleCount;
  }

  /** Render the Gaussian splats into the half-res density field. Call before rendering the main scene. */
  function renderField(camera, time) {
    if (particleCount === 0) return;
    splatCam.left = camera.left;
    splatCam.right = camera.right;
    splatCam.top = camera.top;
    splatCam.bottom = camera.bottom;
    splatCam.zoom = camera.zoom;
    splatCam.updateProjectionMatrix();
    const visibleH = (camera.top - camera.bottom) / Math.max(camera.zoom, 0.0001);
    splatMat.uniforms.uPxPerWorld.value = fieldRT.height / visibleH;
    splatMat.uniforms.uTime.value = time;
    compMat.uniforms.uTime.value = time;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevColor = new THREE.Color();
    renderer.getClearColor(prevColor);
    const prevAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(fieldRT);
    renderer.setClearColor(0x000000, 1);
    renderer.autoClear = true;
    renderer.clear(true, false, false);
    renderer.render(splatScene, splatCam);
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevColor, prevAlpha);
    renderer.autoClear = prevAutoClear;
  }

  /** Blend the shaded liquid over the already-rendered main scene. */
  function composite(camera, time) {
    if (particleCount === 0) return;
    compMat.uniforms.uTime.value = time;
    compMat.uniforms.uAspect.value = fieldRT.width / Math.max(1, fieldRT.height);
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(compScene, compCam);
    renderer.autoClear = prevAutoClear;
  }

  function dispose() {
    fieldRT.dispose();
    ptGeo.dispose();
    splatMat.dispose();
    compMat.dispose();
    compMesh.geometry.dispose();
  }

  function setPalette(palette) {
    compMat.uniforms.uFluid.value.set(palette.fluid);
    compMat.uniforms.uFluidDeep.value.set(palette.fluidDeep);
    compMat.uniforms.uFluidHi.value.set(palette.fluidHi);
    compMat.uniforms.uFluidEdge.value.set(palette.fluidEdge);
    compMat.uniforms.uSpark.value.set(palette.spark ?? palette.fluidHi);
    compMat.uniforms.uAccent.value.set(palette.accent);
  }

  return { renderField, composite, updateField, resize, dispose, setPalette, get count() { return particleCount; }, get floatField() { return canFloat; } };
}

export function createAcid(palette, hazardY) {
  const geo = new THREE.PlaneGeometry(46, 8.4, 1, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: {
      uTime: { value: 0 },
      uSurfaceY: { value: hazardY },
      uAcid: { value: new THREE.Color(palette.acid ?? palette.fluid) },
      uAcidDeep: { value: new THREE.Color(palette.acidDeep ?? palette.fluidDeep) },
      uAcidHi: { value: new THREE.Color(palette.acidHi ?? palette.fluidHi) },
      uAccent: { value: new THREE.Color(palette.accent) },
    },
    vertexShader: ACID_VERT,
    fragmentShader: ACID_FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  // Plane top edge sits slightly above the hazard line so wave glints cover it.
  mesh.position.set(0, hazardY + 0.10 - 8.4 / 2, 0.55);
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  mesh.userData.update = (time) => {
    mat.uniforms.uTime.value = time;
  };
  mesh.userData.dispose = () => {
    geo.dispose();
    mat.dispose();
  };
  return mesh;
}