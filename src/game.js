// Game orchestrator: loads levels into the Rust/WASM world, drives the fixed-step simulation,
// handles pointer / keyboard interaction, event juice, HUD, progress and win flow.
import * as THREE from 'three';
import { LEVELS, BOUNDS, islandPolygon } from './levels.js';
import { Background } from './render/background.js';
import { createTerrain } from './render/terrain.js';
import { createPipe } from './render/pipe.js';
import { createBlobs } from './render/blobs.js';
import { createLinks, createPreviewFx } from './render/links.js';
import { createFluidRenderer, createAcid } from './render/fluid.js';
import { createFx } from './render/particles.js';
import { HaloRing } from './render/common.js';
import { loadProgress, saveProgress } from './ui.js';

const FIXED = 1 / 60;
const PICK_RADIUS = 1.32;
const EV_BUILD = 1;
const EV_BREAK = 2;
const EV_COLLECT = 3;
const EV_LOST = 4;
const EV_CONNECTED = 5;
const EV_DISCONNECTED = 6;
const EV_CONTACT = 7;
const EV_PACKET_FAIL = 8;
const EV_UNDO = 10;
const EV_DROP = 11;

function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose?.();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) m?.dispose?.();
    }
  });
}

export class Game {
  constructor({ renderer, camera, scene, wasm, memory, GooWorld, ui, audio }) {
    this.renderer = renderer;
    this.camera = camera;
    this.scene = scene;
    this.wasm = wasm;
    this.memory = memory;
    this.ui = ui;
    this.audio = audio;

    this.world = new GooWorld();
    this.progress = loadProgress();

    this.levelGroup = new THREE.Group();
    this.scene.add(this.levelGroup);

    this.viewW = 24;
    this.viewH = 13.5;
    this.aspect = 16 / 9;
    this.pixelScale = 60;

    this.mode = 'boot';
    this.levelIndex = 0;
    this.level = null;
    this.palette = null;
    this.attract = true;

    this.background = null;
    this.terrain = null;
    this.mainPipe = null;
    this.spouts = [];
    this.acid = null;
    this.anchorRings = [];
    this.blobs = null;
    this.links = null;
    this.preview = null;
    this.fx = null;

    this.fluid = createFluidRenderer(renderer, LEVELS[0].palette);

    this.acc = 0;
    this.fps = 60;
    this.lastStats = null;
    this.hudTimer = 0;
    this.windTimer = 0;
    this.liveTimer = 0;
    this.clock = 0;

    this.winPending = 0;
    this.won = false;
    this.lastBreakToast = -10;
    this.lastLostToast = -10;

    this.pointer = { x: 0, y: 0, nx: 0, ny: 0, inside: false };
    this.held = false;
    this.heldPointerId = null;
    this.rightDown = false;
    this.keyBlow = false;
    this.touchBlowing = false;
    this.touchBlow = false;
    this.blowPointerId = null;
    this.blowing = false;

    this.tmpSize = new THREE.Vector2();
    this.tmpVec = new THREE.Vector3();

    this.bindInput();
  }

  // ================================================================ setup / layout

  resize(w, h) {
    const aspect = Math.max(0.3, w / Math.max(1, h));
    let viewW, viewH;
    const target = 24 / 13.5;
    if (aspect >= target) {
      viewH = 13.5;
      viewW = viewH * aspect;
    } else {
      viewW = 24;
      viewH = 24 / aspect;
    }
    this.camera.left = -viewW / 2;
    this.camera.right = viewW / 2;
    this.camera.top = viewH / 2;
    this.camera.bottom = -viewH / 2;
    this.camera.updateProjectionMatrix();
    this.viewW = viewW;
    this.viewH = viewH;
    this.aspect = aspect;
    if (this.background) this.background.setSize(viewW, viewH, aspect);
    this.renderer.getDrawingBufferSize(this.tmpSize);
    this.pixelScale = this.tmpSize.y / viewH;
    this.fluid.resize();
  }

  worldToClient(x, y) {
    this.tmpVec.set(x, y, 0).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (this.tmpVec.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this.tmpVec.y * 0.5 + 0.5) * rect.height,
    };
  }

  clientToWorld(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    this.tmpVec.set(nx, ny, 0).unproject(this.camera);
    return { x: this.tmpVec.x, y: this.tmpVec.y, nx, ny };
  }

  // ================================================================ level loading

  disposeLevelVisuals() {
    for (const child of [...this.levelGroup.children]) {
      this.levelGroup.remove(child);
      disposeTree(child);
    }
    if (this.background) {
      this.scene.remove(this.background.mesh);
      this.background.dispose();
      this.background = null;
    }
    this.terrain = null;
    this.mainPipe = null;
    this.spouts = [];
    this.acid = null;
    this.anchorRings = [];
    this.blobs = null;
    this.links = null;
    this.preview = null;
    this.fx = null;
  }

  loadLevel(index, { attract = false } = {}) {
    const lv = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, index))];
    this.levelIndex = LEVELS.indexOf(lv);
    this.level = lv;
    this.palette = lv.palette;
    this.attract = attract;
    this.won = false;
    this.winPending = 0;
    this.acc = 0;
    this.hudTimer = 0;
    this.windTimer = 0;
    this.lastStats = null;
    this.disposeLevelVisuals();
    this.fluid.setPalette(lv.palette);

    // ---------- Rust world ----------
    const w = this.world;
    w.reset(BOUNDS.minX, BOUNDS.minY, BOUNDS.maxX, BOUNDS.maxY);
    w.set_gravity(lv.gravity ?? 15.5);
    w.set_compliance(0.0002);
    w.set_build_range(lv.buildRange ?? 4.0, 0.92);
    w.set_packet_speed(lv.packetSpeed ?? 4.2, lv.emitInterval ?? 0.3);
    if (lv.wind) {
      const [dx, dy] = lv.wind.dir;
      w.set_wind(dx, dy, lv.wind.base, lv.wind.gust, lv.wind.period);
    } else {
      w.set_wind(1, 0, 0, 0, 4);
    }
    w.set_hazard(lv.hazard?.y ?? -99, !!lv.hazard?.enabled);

    for (const isl of lv.islands) {
      const poly = islandPolygon(isl);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        w.add_terrain_segment(a[0], a[1], b[0], b[1], 0.85, 0.025);
      }
    }
    for (const a of lv.anchors) {
      w.add_anchor(a.x, a.y, !!a.source);
    }
    // Moving anchors: pendulums (swing) and elevator / glider patrols.
    for (let i = 0; i < lv.anchors.length; i++) {
      const a = lv.anchors[i];
      if (a.swing) {
        const sw = a.swing;
        w.set_anchor_swing(i, sw.pivot[0], sw.pivot[1], sw.amp ?? 0.3, sw.period ?? 4.0, sw.phase ?? 0);
      } else if (a.patrol) {
        const pt = a.patrol;
        w.set_anchor_patrol(i, pt.from[0], pt.from[1], pt.to[0], pt.to[1], pt.period ?? 5.0, pt.phase ?? 0);
      }
    }
    // Warm-air columns (updrafts).
    for (const up of lv.updrafts ?? []) {
      w.add_updraft(up.x, up.y, up.rx ?? 2.2, up.ry ?? 3.0, up.strength ?? 12.0);
    }
    const sourceIdx = lv.anchors.findIndex((a) => a.source);
    w.set_goal(lv.pipe.x, lv.pipe.y, lv.pipe.r, sourceIdx, lv.required);
    w.set_spawn_point((lv.pool.minX + lv.pool.maxX) * 0.5, lv.pool.floorY + 1.4);
    for (const g of lv.freeGoos) {
      w.add_free(g.x, g.y, g.floaty ? 1 : 0);
    }
    const p = lv.pool;
    w.spawn_pool(p.minX, p.maxX, p.floorY, p.rows, p.spacing, p.visRadius);
    w.finalize_fluid();

    // Let the pool and goo puddles settle before the first visible frame.
    for (let i = 0; i < 42; i++) w.step(FIXED);
    w.clear_events();

    // ---------- visuals ----------
    this.background = new Background(lv.palette);
    this.scene.add(this.background.mesh);
    this.background.setSize(this.viewW, this.viewH, this.aspect);

    this.terrain = createTerrain(lv, lv.palette);
    this.levelGroup.add(this.terrain);

    this.mainPipe = createPipe({
      x: lv.pipe.x,
      y: lv.pipe.y,
      r: lv.pipe.r,
      angle: lv.pipe.angle,
      palette: lv.palette,
      bodyLength: 18,
    });
    this.levelGroup.add(this.mainPipe);

    this.spouts = [];
    for (const def of lv.spouts ?? []) {
      const grp = createPipe({
        x: def.x,
        y: def.y,
        r: 0.42,
        angle: Math.PI / 2,
        palette: lv.palette,
        bodyLength: 18,
        spout: true,
      });
      this.levelGroup.add(grp);
      this.spouts.push({ def, group: grp, wait: def.startDelay ?? 0.8 });
    }

    if (lv.hazard?.enabled && lv.hazard.type === 'acid') {
      this.acid = createAcid(lv.palette, lv.hazard.y);
      this.levelGroup.add(this.acid);
    }

    for (let i = 0; i < lv.anchors.length; i++) {
      const a = lv.anchors[i];
      const isSource = !!a.source;
      const ring = new HaloRing(isSource ? lv.palette.pipeGlow : lv.palette.accent, {
        radius: 0.82,
        thickness: isSource ? 0.032 : 0.024,
        dash: isSource ? 11 : 7,
        spin: isSource ? 1.25 : 0.7,
        outer: isSource ? 1.0 : 0.5,
        opacity: isSource ? 0.92 : 0.42,
        phase: i * 1.7,
        order: 9,
      });
      ring.setPosition(a.x, a.y);
      ring.mesh.position.z = 1.9;
      ring.setScale(isSource ? 2.15 : 1.72);
      this.levelGroup.add(ring.mesh);
      this.anchorRings.push({ ring, isSource, base: isSource ? 0.92 : 0.42 });
    }

    this.blobs = createBlobs(lv.palette);
    this.links = createLinks(lv.palette);
    this.preview = createPreviewFx(lv.palette);
    this.fx = createFx(lv.palette);
    this.levelGroup.add(this.links, this.blobs, this.preview, this.fx);
  }

  // ================================================================ mode transitions

  setMode(mode) {
    this.mode = mode;
    document.body.dataset.mode = mode;
  }

  showTitle() {
    this.releaseInputs();
    const idx = Math.max(0, Math.min(LEVELS.length - 1, this.progress.unlocked - 1));
    this.loadLevel(idx, { attract: true });
    this.setMode('title');
    this.ui.hideWin();
    this.ui.hidePause();
    this.ui.showTitle();
    this.ui.updateTitleCopy(this.progress);
    this.ui.setMuted(this.audio.muted);
    document.documentElement.style.setProperty('--accent', this.palette.hudAccent ?? this.palette.accent);
    document.documentElement.style.setProperty('--hud-accent', this.palette.hudAccent ?? this.palette.accent);
    this.updateLiveStats(0);
  }

  showLevels() {
    this.releaseInputs();
    this.setMode('levels');
    this.ui.showLevels(this.progress);
    document.documentElement.style.setProperty('--accent', this.palette?.hudAccent ?? '#ffd277');
  }

  onStart() {
    this.audio.unlock();
    let target = 0;
    let found = false;
    for (let i = 0; i < this.progress.unlocked; i++) {
      if (!this.progress.best[LEVELS[i].id]) {
        target = i;
        found = true;
        break;
      }
    }
    if (!found) target = 0;
    this.startLevel(target);
  }

  startLevel(index) {
    this.audio.unlock();
    this.releaseInputs();
    this.touchBlow = false;
    this.ui.el.btnBlow.classList.remove('active');
    this.loadLevel(index, { attract: false });
    this.setMode('playing');
    this.ui.hideWin();
    this.ui.hidePause();
    this.ui.showGame(this.level, this.levelIndex, LEVELS.length, this.progress);
    this.ui.setHud(this.level, this.levelIndex);
    this.ui.showHint(this.level);
    this.ui.setMuted(this.audio.muted);
    const stats = JSON.parse(this.world.stats_json());
    this.lastStats = stats;
    this.ui.updateHud(stats, this.level);
    this.updateWindUi(this.world.time());
    document.documentElement.style.setProperty('--accent', this.palette.hudAccent ?? this.palette.accent);
    document.documentElement.style.setProperty('--hud-accent', this.palette.hudAccent ?? this.palette.accent);
    this.audio.setWind(0);
  }

  onHome() {
    this.releaseInputs();
    this.showTitle();
  }

  onPause() {
    if (this.mode !== 'playing' || this.won || this.winPending > 0) return;
    this.releaseInputs();
    this.setMode('paused');
    this.ui.showPause();
  }

  onResume() {
    if (this.mode !== 'paused') return;
    this.ui.hidePause();
    this.setMode('playing');
    this.acc = 0;
    this.audio.unlock();
  }

  onUndo() {
    if (this.mode !== 'playing' || this.won || this.winPending > 0) return;
    if (this.held) {
      this.world.cancel_hold();
      this.held = false;
      this.heldPointerId = null;
      document.body.classList.remove('is-dragging');
    }
    this.world.undo();
    this.audio.unlock();
  }

  onReset() {
    if (this.mode !== 'playing' && this.mode !== 'paused' && this.mode !== 'won') return;
    this.ui.hideWin();
    this.ui.hidePause();
    this.startLevel(this.levelIndex);
    this.ui.toast('本关已重置', '');
  }

  onNext() {
    if (this.levelIndex + 1 < LEVELS.length) {
      this.startLevel(this.levelIndex + 1);
    } else {
      this.showTitle();
    }
  }

  onReplay() {
    this.startLevel(this.levelIndex);
  }

  onBlowToggle(active) {
    this.touchBlow = !!active;
    document.body.classList.toggle('blow-mode', this.touchBlow);
    if (!active) {
      this.touchBlowing = false;
      if (this.blowPointerId != null) this.blowPointerId = null;
      this.updateBlowState();
    }
  }

  handleEscape() {
    if (this.mode === 'levels') {
      this.showTitle();
    } else if (this.mode === 'playing') {
      this.onPause();
    } else if (this.mode === 'paused') {
      this.onResume();
    } else if (this.mode === 'won') {
      this.ui.hideWin();
      this.showTitle();
    }
  }

  // ================================================================ input

  bindInput() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      const p = this.clientToWorld(e.clientX, e.clientY);
      this.pointer.x = p.x; this.pointer.y = p.y;
      this.pointer.nx = p.nx; this.pointer.ny = p.ny;
      this.pointer.inside = true;

      if (e.button === 2) {
        e.preventDefault();
        this.rightDown = true;
        this.blowPointerId = e.pointerId;
        this.updateBlowState();
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.mode !== 'playing' || this.won || this.winPending > 0) return;

      if (e.pointerType !== 'mouse' && this.touchBlow) {
        this.touchBlowing = true;
        this.blowPointerId = e.pointerId;
        this.updateBlowState();
        return;
      }

      const id = this.world.start_hold(p.x, p.y, PICK_RADIUS);
      if (id >= 0) {
        this.held = true;
        this.heldPointerId = e.pointerId;
        this.world.set_held_target(p.x, p.y);
        document.body.classList.add('is-dragging');
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        this.audio.pick();
      }
    });

    window.addEventListener('pointermove', (e) => {
      const p = this.clientToWorld(e.clientX, e.clientY);
      this.pointer.x = p.x; this.pointer.y = p.y;
      this.pointer.nx = p.nx; this.pointer.ny = p.ny;
      this.pointer.inside = true;
      if (this.held && e.pointerId === this.heldPointerId) {
        this.world.set_held_target(p.x, p.y);
      }
    });

    const endPointer = (e, cancelled) => {
      if (this.held && e.pointerId === this.heldPointerId) {
        const p = this.clientToWorld(e.clientX, e.clientY);
        this.pointer.x = p.x; this.pointer.y = p.y;
        if (cancelled) {
          this.world.cancel_hold();
        } else {
          this.world.set_held_target(p.x, p.y);
          const created = this.world.commit_held();
          if (created === 0) this.audio.drop();
        }
        this.held = false;
        this.heldPointerId = null;
        document.body.classList.remove('is-dragging');
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
      if (e.button === 2 || e.pointerId === this.blowPointerId) {
        if (e.button === 2) this.rightDown = false;
        this.touchBlowing = false;
        this.blowPointerId = null;
        this.updateBlowState();
      }
    };
    window.addEventListener('pointerup', (e) => endPointer(e, false));
    window.addEventListener('pointercancel', (e) => endPointer(e, true));

    window.addEventListener('blur', () => {
      this.rightDown = false;
      this.keyBlow = false;
      this.touchBlowing = false;
      if (this.held) {
        this.world.cancel_hold();
        this.held = false;
        this.heldPointerId = null;
        document.body.classList.remove('is-dragging');
      }
      this.updateBlowState();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'playing') this.onPause();
    });

    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.repeat && key !== 'b') {
        if (['z', 'r', 'm', 'p', 'Escape', 'Enter'].includes(key)) e.preventDefault();
        return;
      }
      if (key === 'Escape') {
        e.preventDefault();
        this.handleEscape();
      } else if (key === 'z') {
        if (this.mode === 'playing') {
          e.preventDefault();
          this.onUndo();
        }
      } else if (key === 'r') {
        if (this.mode === 'playing' || this.mode === 'paused' || this.mode === 'won') {
          e.preventDefault();
          this.onReset();
        }
      } else if (key === 'm') {
        const m = this.audio.toggleMute();
        this.ui.setMuted(m);
      } else if (key === 'p') {
        e.preventDefault();
        if (this.mode === 'playing') this.onPause();
        else if (this.mode === 'paused') this.onResume();
      } else if (key === 'b') {
        this.audio.unlock();
        this.keyBlow = true;
        this.updateBlowState();
      } else if (key === 'Enter') {
        if (this.mode === 'title') {
          e.preventDefault();
          this.onStart();
        } else if (this.mode === 'won') {
          e.preventDefault();
          if (this.levelIndex + 1 < LEVELS.length) this.onNext();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === 'b') {
        this.keyBlow = false;
        this.updateBlowState();
      }
    });
  }

  updateBlowState() {
    this.blowing = this.mode === 'playing' && (this.rightDown || this.keyBlow || this.touchBlowing);
    document.body.classList.toggle('blow-mode', this.touchBlow || this.blowing);
    if (!this.blowing) {
      this.world.set_blower(false, this.pointer.x, this.pointer.y);
    }
  }

  releaseInputs() {
    if (this.held) {
      try {
        this.world.cancel_hold();
      } catch {
        /* ignore */
      }
    }
    this.held = false;
    this.heldPointerId = null;
    this.rightDown = false;
    this.keyBlow = false;
    this.touchBlowing = false;
    this.blowPointerId = null;
    this.blowing = false;
    document.body.classList.remove('is-dragging', 'blow-mode');
    try {
      this.world.set_blower(false, 0, 0);
    } catch {
      /* ignore */
    }
  }

  // ================================================================ simulation

  windAt(t) {
    const w = this.level.wind;
    if (!w) return { x: 0, y: 0, mag: 0, nx: 1, ny: 0, max: 0 };
    const len = Math.hypot(w.dir[0], w.dir[1]) || 1;
    const nx = w.dir[0] / len;
    const ny = w.dir[1] / len;
    const phase = (t * Math.PI * 2) / Math.max(0.5, w.period);
    const g = Math.pow(0.5 + 0.5 * Math.sin(phase), 1.6);
    const mag = w.base + w.gust * g;
    return { x: nx * mag, y: ny * mag, mag, nx, ny, max: w.base + w.gust };
  }

  updateWindUi(simTime) {
    const w = this.windAt(simTime);
    this.ui.updateWind(w.nx, w.ny, w.mag, w.max);
    return w;
  }

  stepSim() {
    const w = this.world;
    const lv = this.level;

    // Hanging feed pipes drip new goo into the basin.
    for (const sp of this.spouts) {
      sp.wait -= FIXED;
      if (sp.wait <= 0) {
        sp.wait += sp.def.interval;
        const d = sp.def;
        const jitter = (Math.random() - 0.5) * 0.12;
        w.spawn_fluid(
          d.x + jitter,
          d.y - 0.62,
          (d.vx ?? 0) + (Math.random() - 0.5) * 0.2,
          d.vy ?? -0.35,
          d.radius ?? 0.26,
        );
      }
    }

    w.set_blower(this.blowing && this.mode === 'playing', this.pointer.x, this.pointer.y);
    w.step(FIXED);
    this.processEvents();

    if (this.mode === 'playing' && !this.won) {
      if (this.winPending <= 0 && w.is_complete()) {
        this.winPending = 0.9;
      }
      if (this.winPending > 0) {
        this.winPending -= FIXED;
        if (this.winPending <= 0) {
          this.triggerWin();
        }
      }
    }
  }

  processEvents() {
    const w = this.world;
    const n = w.events_count();
    if (!n) return;
    const ev = new Float32Array(this.memory.buffer, w.events_ptr(), n * 4);
    const playing = this.mode === 'playing';
    const lv = this.level;
    const now = this.clock;
    for (let i = 0; i < n; i++) {
      const code = ev[i * 4];
      const x = ev[i * 4 + 1];
      const y = ev[i * 4 + 2];
      const v = ev[i * 4 + 3];
      if (code === EV_BUILD) {
        this.fx.userData.burst('build', x, y);
        if (playing) this.audio.build(v);
      } else if (code === EV_BREAK) {
        this.fx.userData.burst('break', x, y);
        if (playing) {
          this.audio.snap();
          if (now - this.lastBreakToast > 2.8) {
            this.lastBreakToast = now;
            this.ui.toast('纤维承受不住拉力，绷断了', 'warn');
          }
        }
      } else if (code === EV_COLLECT) {
        this.fx.userData.burst('collect', lv.pipe.x, lv.pipe.y);
        if (playing) this.audio.collect(v);
      } else if (code === EV_LOST) {
        this.fx.userData.burst('lost', x, y);
        if (playing) {
          this.audio.lost();
          if (now - this.lastLostToast > 2.8) {
            this.lastLostToast = now;
            this.ui.toast('结构跌进危险区，溶解了', 'warn');
          }
        }
      } else if (code === EV_CONNECTED) {
        this.fx.userData.burst('connected', x, y);
        if (playing) {
          this.audio.connected();
          this.ui.toast('吸管已连通 · 粘粘开始沿纤维流动', 'good');
        }
      } else if (code === EV_DISCONNECTED) {
        this.fx.userData.burst('disconnected', x, y);
        if (playing) this.ui.toast('支架与吸管断开', 'warn');
      } else if (code === EV_CONTACT) {
        this.fx.userData.burst('contact', x, y);
      } else if (code === EV_PACKET_FAIL) {
        this.fx.userData.burst('packetfail', x, y);
      } else if (code === EV_UNDO) {
        this.fx.userData.burst('undo', x, y);
        if (playing) this.audio.undo();
      } else if (code === EV_DROP) {
        this.fx.userData.burst('drop', x, y);
        if (playing) this.audio.drop();
      }
    }
    w.clear_events();
  }

  triggerWin() {
    if (this.won) return;
    this.won = true;
    this.releaseInputs();
    this.setMode('won');
    const stats = JSON.parse(this.world.stats_json());
    this.lastStats = stats;
    const lv = this.level;
    const prev = this.progress.best[lv.id];
    this.progress.best[lv.id] = {
      collected: Math.max(stats.collected, prev?.collected ?? 0),
      required: lv.required,
      time: prev?.time != null ? Math.min(prev.time, stats.time) : stats.time,
      built: prev?.built != null ? Math.max(prev.built, stats.built) : stats.built,
      broken: stats.broken,
    };
    this.progress.unlocked = Math.max(this.progress.unlocked, Math.min(LEVELS.length, this.levelIndex + 2));
    saveProgress(this.progress);
    const isLast = this.levelIndex === LEVELS.length - 1;
    const isFinalJourney = isLast && LEVELS.every((l) => !!this.progress.best[l.id]);
    this.ui.updateTitleCopy(this.progress);
    this.ui.updateHud({ ...stats, complete: 1 }, lv);
    this.ui.showWin({ level: lv, stats, isLast, isFinalJourney });
    this.fx.userData.burst('connected', lv.pipe.x, lv.pipe.y);
    this.audio.win();
  }

  // ================================================================ per-frame update

  update(dt, time) {
    this.clock = time;
    this.fps += (1 / Math.max(dt, 0.0005) - this.fps) * 0.06;
    if (!this.level) return;

    // ---- fixed-step simulation ----
    if (this.mode !== 'paused') {
      this.acc += Math.min(dt, 0.05);
      let steps = 0;
      while (this.acc >= FIXED && steps < 5 && this.mode !== 'paused') {
        this.stepSim();
        this.acc -= FIXED;
        steps++;
      }
      if (steps >= 5) this.acc = Math.min(this.acc, FIXED);
    }

    const w = this.world;
    const lv = this.level;
    const simTime = w.time();

    // ---- raw views ----
    this.memory = this.wasm.memory;
    const nodeCount = w.node_count();
    const nodesPtr = w.nodes_ptr();
    const linkCount = w.link_count();
    const linksPtr = w.links_ptr();
    const flowCount = w.flows_count();
    const flowsPtr = w.flows_ptr();
    const fluidLen = w.fluid_len();
    const fluidPtr = w.fluid_ptr();

    const stats = JSON.parse(w.stats_json());
    this.lastStats = stats;

    // ---- wind & background ----
    const wind = this.windAt(simTime);
    if (this.background) {
      this.background.update(time);
      this.background.setMouse(this.pointer.nx, this.pointer.ny);
    }

    // ---- terrain ----
    if (this.terrain) {
      this.terrain.userData.update(time, [wind.x, wind.y], this.pixelScale);
    }

    // ---- pipes ----
    if (this.mainPipe) this.mainPipe.userData.update(time);
    for (const sp of this.spouts) sp.group.userData.update(time);
    if (this.acid) this.acid.userData.update(time);

    // ---- anchor rings ----
    // Anchor nodes are always added first, so node i is anchor i. Rings follow live node
    // positions so swinging pendulums and patrol elevators keep their halo attached.
    if (nodeCount >= this.anchorRings.length && this.anchorRings.length > 0) {
      const anchorView = new Float32Array(this.memory.buffer, nodesPtr, nodeCount * 16);
      for (let i = 0; i < this.anchorRings.length; i++) {
        this.anchorRings[i].ring.setPosition(anchorView[i * 16], anchorView[i * 16 + 1]);
      }
    }
    const holdBoost = this.held && this.mode === 'playing' ? 0.22 : 0;
    for (const r of this.anchorRings) {
      r.ring.setTime(time);
      const pulse = 0.5 + 0.5 * Math.sin(time * (r.isSource ? 2.2 : 3.6) + (r.isSource ? 0.0 : 1.4));
      r.ring.setOpacity(Math.min(1, r.base * (0.86 + 0.16 * pulse) + holdBoost * (0.55 + 0.45 * pulse)));
    }

    // ---- goo blobs ----
    if (this.blobs) this.blobs.userData.update(this.memory, nodesPtr, nodeCount, time);

    // ---- tethers & flow packets ----
    if (this.links) {
      this.links.userData.update({
        time,
        memory: this.memory,
        linksPtr,
        linkCount,
        nodesPtr,
        nodeCount,
        flowsPtr,
        flowCount,
      });
    }

    // ---- build preview ----
    if (this.preview) {
      if (this.held && this.world.held_id() >= 0 && (this.mode === 'playing') && !this.won) {
        const id = this.world.held_id();
        const target = this.world.held_target();
        const nodeView = new Float32Array(this.memory.buffer, nodesPtr, nodeCount * 16);
        const heldRadius = id >= 0 && id * 16 + 6 < nodeView.length ? nodeView[id * 16 + 4] : 0.42;
        const pc = this.world.preview_count();
        const candidates = [];
        if (pc > 0) {
          const pv = new Uint32Array(this.memory.buffer, this.world.preview_ptr(), pc);
          for (let i = 0; i < pc && i < 2; i++) {
            const cid = pv[i];
            if (cid * 16 + 6 < nodeView.length) {
              candidates.push({
                x: nodeView[cid * 16],
                y: nodeView[cid * 16 + 1],
                r: nodeView[cid * 16 + 4],
              });
            }
          }
        }
        this.preview.userData.update({
          time,
          active: true,
          x: target[0],
          y: target[1],
          radius: heldRadius,
          candidates,
        });
      } else {
        this.preview.userData.update({ time, active: false });
      }
    }

    // ---- fluid field upload ----
    this.fluid.updateField(this.memory, fluidPtr, fluidLen, time);

    // ---- particles / rings / wind streaks / blower ----
    if (this.fx) {
      const dtFx = this.mode === 'paused' || this.mode === 'won' ? (this.mode === 'won' ? dt : 0) : dt;
      const blowerState = {
        active: this.mode === 'playing' && this.blowing && !this.won,
        x: this.pointer.x,
        y: this.pointer.y,
        strength: 1,
      };
      this.fx.userData.update(dtFx, time, [wind.x, wind.y], this.pixelScale, blowerState);
    }

    // ---- audio wind bed ----
    this.audio.setWind(wind.mag * (this.mode === 'playing' || this.mode === 'won' ? 1 : 0.55));

    // ---- HUD / UI ----
    if (this.mode === 'playing') {
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.ui.updateHud(stats, lv);
        this.hudTimer = 0.06;
      }
      this.windTimer -= dt;
      if (this.windTimer <= 0) {
        this.ui.updateWind(wind.nx, wind.ny, wind.mag, wind.max);
        this.windTimer = 0.07;
      }
    }
    if (this.mode === 'title' || this.mode === 'levels') {
      this.liveTimer -= dt;
      if (this.liveTimer <= 0) {
        this.liveTimer = 0.22;
        this.updateLiveStats(time);
      }
    }
  }

  updateLiveStats() {
    const w = this.world;
    this.ui.updateLive({
      nodes: w.node_count(),
      links: w.link_count(),
      fluid: w.fluid_len(),
      fps: this.fps,
    });
  }

  // ================================================================ rendering

  render(time) {
    this.fluid.renderField(this.camera, time);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x05090f, 1);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.fluid.composite(this.camera, time);
  }

  // ================================================================ automation helpers

  /** Fast-forward the simulation without waiting for real-time frames (used by automated tests). */
  advance(seconds) {
    const steps = Math.min(60 * 90, Math.max(1, Math.round(seconds / FIXED)));
    for (let i = 0; i < steps; i++) {
      if (this.mode === 'paused') break;
      this.stepSim();
      if (this.mode !== 'playing') break;
    }
    const stats = JSON.parse(this.world.stats_json());
    this.lastStats = stats;
    return this.debugState();
  }

  debugState() {
    return {
      mode: this.mode,
      level: this.levelIndex,
      levelId: this.level?.id,
      won: this.won,
      winPending: this.winPending,
      held: this.held,
      stats: this.lastStats,
      progress: this.progress,
      fluidFloatField: this.fluid.floatField,
    };
  }

  debugFreeGoos() {
    const view = new Float32Array(this.memory.buffer, this.world.nodes_ptr(), this.world.node_count() * 16);
    const out = [];
    for (let i = 0; i < this.world.node_count(); i++) {
      const o = i * 16;
      if (view[o + 5] === 0) {
        out.push({ id: i, x: view[o], y: view[o + 1], variant: view[o + 6] });
      }
    }
    return out;
  }
}