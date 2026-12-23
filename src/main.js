// Entry point — boots WASM, renderer, camera, UI and the game loop.
import * as THREE from 'three';
// Critical boot CSS is inlined in index.html; the full stylesheet is linked non-blocking
// (media="print" → "all") so the first paint is always the dark boot screen, never white.
// `stylesReady` lets the boot hand-off wait for the full sheet before revealing the menu.
import init, { GooWorld } from './wasm/goo_core.js';
import { UI } from './ui.js';
import { GooAudio } from './audio.js';
import { Game } from './game.js';
import { LEVELS } from './levels.js';

const fullCssLink = document.getElementById('main-css');
const stylesReady = new Promise((resolve) => {
  if (!fullCssLink || fullCssLink.dataset.loaded === '1' || fullCssLink.media === 'all') {
    resolve();
    return;
  }
  const done = () => resolve();
  fullCssLink.addEventListener('load', done, { once: true });
  fullCssLink.addEventListener('error', done, { once: true });
  setTimeout(done, 4000); // never hold the game hostage to a missing stylesheet
});

// All shaders in this project author colours directly in sRGB display space and avoid
// three's automatic colour-space conversion, so every layer agrees on what a hex value means.
THREE.ColorManagement.enabled = false;

const bootEl = document.getElementById('boot-screen');
const bootText = document.getElementById('boot-text');
const setBoot = (msg) => {
  if (bootText) bootText.textContent = msg;
};

async function boot() {
  const canvas = document.getElementById('stage');
  if (!canvas) throw new Error('找不到画布 #stage');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
  } catch (err) {
    setBoot('当前浏览器无法创建 WebGL 上下文，请启用硬件加速或换用新版 Edge / Chrome。');
    bootEl?.classList.add('error');
    throw err;
  }
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = true;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-12, 12, 6.75, -6.75, 0.1, 200);
  camera.position.set(0, 0, 20);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();

  const ui = new UI(LEVELS);
  const audio = new GooAudio();

  // ---- WASM (Rust CPU physics core) ----
  setBoot('正在唤醒 CPU 物理核心（Rust → WebAssembly）…');
  let wasm;
  try {
    wasm = await init();
  } catch (err) {
    ui.showBootError('物理核心加载失败：请确认已运行 scripts/build-wasm.ps1 生成 src/wasm/goo_core_bg.wasm。');
    throw err;
  }
  if (!wasm || !wasm.memory) throw new Error('WASM 导出缺少 memory');

  // ---- game ----
  const game = new Game({
    renderer,
    camera,
    scene,
    wasm,
    memory: wasm.memory,
    GooWorld,
    ui,
    audio,
  });

  const onResize = () => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    game.resize(w, h);
  };
  window.addEventListener('resize', onResize);
  onResize();

  ui.bind({
    onUiSound: () => {
      audio.unlock();
      audio.click();
    },
    onStart: () => game.onStart(),
    onOpenLevels: () => game.showLevels(),
    onBackTitle: () => game.showTitle(),
    onHome: () => game.onHome(),
    onUndo: () => game.onUndo(),
    onReset: () => game.onReset(),
    onMute: () => {
      const muted = audio.toggleMute();
      ui.setMuted(muted);
    },
    onPause: () => game.onPause(),
    onResume: () => game.onResume(),
    onNext: () => game.onNext(),
    onReplay: () => game.onReplay(),
    onSelectLevel: (idx) => game.startLevel(idx),
    onBlowToggle: (active) => game.onBlowToggle(active),
  });
  ui.setMuted(audio.muted);

  // First gesture unlocks WebAudio.
  window.addEventListener('keydown', () => audio.unlock(), { capture: true, passive: true });
  document.addEventListener('pointerdown', () => audio.unlock(), { capture: true, passive: true });

  // Title screen diorama (uses the newest unlocked level as a living backdrop).
  game.showTitle();

  // ---- main loop ----
  let last = performance.now();
  let time = 0;
  let frameCount = 0;
  let slowTime = 0;

  const debug = {
    ready: false,
    game,
    renderer,
    camera,
    scene,
    wasm,
    ui,
    audio,
    LEVELS,
    THREE,
    frames: 0,
    avgMs: 0,
  };
  window.__gooflow = debug;

  const frame = (now) => {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 0.1) dt = 0.1;
    const clamped = Math.min(dt, 0.05);
    time += clamped;
    frameCount++;
    slowTime += dt;
    if (slowTime > 0.5) {
      debug.avgMs = (slowTime / frameCount) * 1000;
      debug.frames = frameCount;
      slowTime = 0;
      frameCount = 0;
    }
    try {
      game.update(clamped, time);
      game.render(time);
    } catch (err) {
      if (!debug.lastError) {
        debug.lastError = String(err && err.stack ? err.stack : err);
        console.error('gooflow frame error:', err);
      }
    }
  };

  requestAnimationFrame(frame);

  // Fade out the boot screen once the first real frame has been submitted AND the full stylesheet
// is in place, so the hand-off is always "dark boot screen → fully styled title" with no flash.
  requestAnimationFrame(() => {
    requestAnimationFrame(async () => {
      await stylesReady;
      debug.ready = true;
      ui.hideBoot();
    });
  });
}

boot().catch((err) => {
  console.error('gooflow boot failed:', err);
  if (bootEl && !bootEl.classList.contains('error')) {
    bootEl.classList.add('error');
    setBoot('启动失败：' + (err && err.message ? err.message : String(err)));
  }
});