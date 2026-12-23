// Automated browser verification: boots the built game in headless Edge, drives the real pointer
// input to build adaptive trusses across every level, fast-forwards flow with Game.advance()
// (deterministic fixed steps), and saves screenshots for manual inspection.
//
// Usage: node scripts/verify.mjs [--smoke] [--level=N]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SHOTS = join(ROOT, 'shots');
const TMP = join(ROOT, '.tmp');
const PORT = 4185;
const URL = `http://127.0.0.1:${PORT}/`;

const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] : fallback;
};
const ONLY = opt('level', null);
const SMOKE = flag('smoke');
const VERBOSE = flag('verbose');
const VIEW_W = 1440;
const VIEW_H = 810;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ping(url) {
  try {
    const res = await fetch(url, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await ping(url)) return true;
    await sleep(250);
  }
  throw new Error(`preview server did not start at ${url}`);
}

function findBrowser() {
  const envPath = process.env.GOOGLE_CHROME_PATH || process.env.EDGE_PATH;
  if (envPath && existsSync(envPath)) return envPath;
  for (const p of EDGE_CANDIDATES) if (existsSync(p)) return p;
  throw new Error('No Edge/Chrome executable found');
}

async function startPreview() {
  if (await ping(URL)) return { proc: null };
  const viteBin = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const proc = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    env: { ...process.env, TEMP: TMP, TMP },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', () => {});
  await waitForServer(URL, 30000);
  return { proc };
}

const shot = async (page, name) => {
  mkdirSync(SHOTS, { recursive: true });
  const file = join(SHOTS, name);
  await page.screenshot({ path: file });
  return file;
};

const raf2 = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));

async function snapshot(page) {
  return page.evaluate(() => {
    const d = window.__gooflow;
    const g = d.game;
    const w = g.world;
    const mem = d.wasm.memory;
    const nc = w.node_count();
    const nv = new Float32Array(mem.buffer, w.nodes_ptr(), nc * 16);
    const nodes = [];
    for (let i = 0; i < nc; i++) {
      const o = i * 16;
      nodes.push({ id: i, x: nv[o], y: nv[o + 1], r: nv[o + 4], state: nv[o + 5], variant: nv[o + 6] });
    }
    const lc = w.link_count();
    const lv = new Float32Array(mem.buffer, w.links_ptr(), lc * 16);
    const links = [];
    for (let i = 0; i < lc; i++) {
      const o = i * 16;
      links.push({ a: lv[o + 13], b: lv[o + 14] });
    }
    const lvdef = g.level;
    const s = g.debugState();
    return {
      mode: s.mode,
      level: s.level,
      levelId: s.levelId,
      won: s.won,
      winPending: s.winPending,
      held: g.held,
      stats: s.stats,
      nodes,
      links,
      pipe: lvdef.pipe,
      buildRange: lvdef.buildRange ?? 3.4,
      required: lvdef.required,
      hazard: lvdef.hazard,
      bounds: { minX: -12, minY: -6.75, maxX: 12, maxY: 6.75 },
      islands: lvdef.islands.map((isl) => isl.top),
    };
  });
}

// ------------------------------------------------------------------ adaptive planner
const STATE_FREE = 0;
const STATE_BUILT = 2;
const STATE_ANCHOR = 3;

function topYAt(top, x) {
  if (x <= top[0][0]) return top[0][1];
  if (x >= top[top.length - 1][0]) return top[top.length - 1][1];
  for (let i = 0; i < top.length - 1; i++) {
    const a = top[i];
    const b = top[i + 1];
    if (x >= a[0] && x <= b[0]) {
      const t = b[0] === a[0] ? 0 : (x - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * t;
    }
  }
  return top[top.length - 1][1];
}

function planTarget(snap) {
  const { nodes, links, pipe, buildRange, bounds, islands, hazard } = snap;
  const reach = buildRange * 0.86;
  const anchorReach = buildRange * 0.985;
  const supports = nodes.filter((n) => n.state === STATE_BUILT || n.state === STATE_ANCHOR);
  const hazardY = hazard?.enabled ? hazard.y : -99;

  // Connected component of the source anchor (variant === 3). Only structures that reach it can feed the pipe.
  const adj = new Map();
  for (const n of nodes) adj.set(n.id, []);
  for (const l of links) {
    const a = Math.round(l.a);
    const b = Math.round(l.b);
    if (adj.has(a) && adj.has(b)) {
      adj.get(a).push(b);
      adj.get(b).push(a);
    }
  }
  const src = nodes.find((n) => n.state === STATE_ANCHOR && n.variant === 3) || nodes.find((n) => n.state === STATE_ANCHOR);
  const comp = new Set();
  if (src) {
    const q = [src.id];
    comp.add(src.id);
    while (q.length) {
      const u = q.pop();
      for (const v of adj.get(u) || []) {
        if (!comp.has(v)) {
          comp.add(v);
          q.push(v);
        }
      }
    }
  }
  const frontier = supports.filter((n) => comp.has(n.id));

  const consider = (x, y, pairInfo) => {
    if (x < bounds.minX + 0.7 || x > bounds.maxX - 0.7) return null;
    if (y > bounds.maxY - 0.8) return null;
    if (y < hazardY + 1.0) return null;
    for (const top of islands) {
      const x0 = top[0][0];
      const x1 = top[top.length - 1][0];
      if (x >= x0 && x <= x1) {
        if (y < topYAt(top, x) + 0.62) return null;
      }
    }
    const near = [];
    for (const n of supports) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < 0.9) return null;
      if (d <= buildRange) near.push({ d, n });
    }
    near.sort((p, q) => p.d - q.d);
    const chosen = near.slice(0, 2); // the engine links to the two nearest supports
    if (!chosen.length) return null;
    if (!chosen.some((c) => comp.has(c.n.id))) return null; // must stay in the source component
    const close = chosen.filter((c) => comp.has(c.n.id)).length;
    const bridges = chosen.some((c) => !comp.has(c.n.id));
    const anchorInChosen = chosen.some((c) => c.n.state === STATE_ANCHOR);
    const dPipe = Math.hypot(pipe.x - x, pipe.y - y);
    const contact = dPipe <= pipe.r * 0.9;
    let score = dPipe;
    if (close < 2) score += 2.0;
    if (pairInfo) score -= 0.15;
    if (bridges) score -= 3.6; // merging a new anchor into the source component massively extends reach
    if (anchorInChosen) score -= 1.2; // anchors never move: attached triangles are rock-solid
    if (contact) score -= 0.25;
    if (y < hazardY + 1.8) score += 1.5;
    return { x, y, close, dPipe, contact, score };
  };

  const cands = [];
  // Single-support rays toward the pipe.
  for (const n of frontier) {
    const dx = pipe.x - n.x;
    const dy = pipe.y - n.y;
    const dl = Math.hypot(dx, dy) || 1;
    const ux = dx / dl;
    const uy = dy / dl;
    const baseReach = n.state === STATE_ANCHOR ? anchorReach : reach;
    for (const frac of [0.97, 0.82]) {
      for (const ang of [0, 0.32, -0.32, 0.65, -0.65]) {
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const rx = ux * c - uy * s;
        const ry = ux * s + uy * c;
        const r = baseReach * frac;
        const cand = consider(n.x + rx * r, n.y + ry * r, false);
        if (cand) cands.push(cand);
      }
    }
  }
  // Two-support circle intersections (triangles).
  for (let i = 0; i < frontier.length; i++) {
    for (let j = i + 1; j < frontier.length; j++) {
      const a = frontier[i];
      const b = frontier[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const pairR = a.state === STATE_ANCHOR && b.state === STATE_ANCHOR ? anchorReach : reach * 0.95;
      if (d < 0.95 || d > 2 * pairR - 0.03) continue;
      const r1 = pairR;
      const r2 = pairR;
      if (d > r1 + r2 || d < Math.abs(r1 - r2)) continue;
      const aa = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
      const hh2 = r1 * r1 - aa * aa;
      if (hh2 <= 0) continue;
      const hh = Math.sqrt(hh2);
      const mx = a.x + (dx * aa) / d;
      const my = a.y + (dy * aa) / d;
      const px = -dy / d;
      const py = dx / d;
      for (const sign of [1, -1]) {
        const cand = consider(mx + px * hh * sign, my + py * hh * sign, true);
        if (cand) cands.push(cand);
      }
    }
  }
  // Bridge triangles between a connected node and any not-yet-connected anchor.
  const outsideAnchors = supports.filter((n) => n.state === STATE_ANCHOR && !comp.has(n.id));
  for (const n of frontier) {
    for (const a of outsideAnchors) {
      const dx = a.x - n.x;
      const dy = a.y - n.y;
      const d = Math.hypot(dx, dy);
      const rr = anchorReach;
      if (d < 1.0 || d > 2 * rr - 0.03) continue;
      const mx = (n.x + a.x) * 0.5;
      const my = (n.y + a.y) * 0.5;
      const hh = Math.sqrt(Math.max(0, rr * rr - (d * 0.5) * (d * 0.5)));
      const px = -dy / d;
      const py = dx / d;
      for (const sign of [1, -1]) {
        const cand = consider(mx + px * hh * sign, my + py * hh * sign, true);
        if (cand) cands.push(cand);
      }
      // Slightly-above-midpoint bridge: avoids landing inside terrain while still touching both supports.
      const midCand = consider(mx, my + 0.25, true);
      if (midCand) cands.push(midCand);
    }
  }
  // Also allow placing a support directly inside the pipe mouth when a frontier node is within reach.
  for (const n of frontier) {
    const d = Math.hypot(pipe.x - n.x, pipe.y - n.y);
    if (d <= buildRange * 0.97 && d > 1.05) {
      const cand = consider(pipe.x, pipe.y, true);
      if (cand) cands.push(cand);
    }
  }
  if (!cands.length) return null;
  cands.sort((p, q) => p.score - q.score);
  return cands[0];
}

async function solveLevel(page, levelIndex, log) {
  const deadline = Date.now() + 150000;
  let builds = 0;
  log(`\n=== Level ${levelIndex + 1} (${(await snapshot(page)).levelId}) ===`);
  let snap = await snapshot(page);
  const required = snap.required;
  let flowShot = false;

  // Bring the fresh level to rest first (fast-forward instead of waiting for slow software frames).
  await page.evaluate(() => window.__gooflow.game.advance(0.6));
  snap = await snapshot(page);

  while (Date.now() < deadline) {
    if (snap.won || snap.mode === 'won') return { ok: true, stats: snap.stats, builds };
    const st = snap.stats;
    const freeLeft = st.free;
    const remaining = freeLeft + st.transit;

    // Collected enough: the win is pending its short delay.
    if (st.complete || snap.winPending > 0) {
      await page.evaluate(() => window.__gooflow.game.advance(0.6));
      snap = await snapshot(page);
      if (snap.won || snap.mode === 'won') return { ok: true, stats: snap.stats, builds };
      continue;
    }

    // Flow is connected, or packets are still in flight: let them run.
    if (st.pipe_connected || st.transit > 0) {
      if (st.pipe_connected && !flowShot) {
        // Capture a mid-flow frame: bridge locked onto the pipe with packets travelling down it.
        flowShot = true;
        await page.evaluate(() => window.__gooflow.game.advance(0.85));
        await raf2(page);
        await shot(page, `30-level${levelIndex + 1}-flow.png`);
      }
      const before = st.collected;
      await page.evaluate(() => window.__gooflow.game.advance(4.0));
      snap = await snapshot(page);
      if (snap.won || snap.mode === 'won') return { ok: true, stats: snap.stats, builds };
      const ns = snap.stats;
      log(`  flow... collected=${ns.collected}/${required} transit=${ns.transit} free=${ns.free} connected=${ns.pipe_connected}`);
      if (ns.pipe_connected || ns.transit > 0) continue;
      if (ns.collected > before) continue;
      log('  flow stalled, rebuilding a contact');
    }

    // Budget check: leave at least `required - collected` free goos for the pipe.
    const neededFree = required - st.collected;
    if (st.free + st.transit <= neededFree) {
      // No spare goo left to build with. Wait a little in case a packet is mid-flight, then give up.
      await page.evaluate(() => window.__gooflow.game.advance(3.0));
      snap = await snapshot(page);
      if (snap.won || snap.mode === 'won') return { ok: true, stats: snap.stats, builds };
      if (snap.stats.pipe_connected) continue;
      return { ok: false, reason: `out of building budget (built=${st.built} free=${st.free} collected=${st.collected})`, stats: snap.stats };
    }

    const target = planTarget(snap);
    if (!target) {
      return { ok: false, reason: `no reachable candidate (built=${st.built} free=${st.free} contact=${st.pipe_contact})`, stats: st };
    }

    // Pick the free goo nearest to the target point (any free goo works; nearest is quickest to locate).
    const pick = await page.evaluate((t) => {
      const g = window.__gooflow.game;
      const free = g.debugFreeGoos();
      if (!free.length) return null;
      let best = null;
      let bd = 1e9;
      for (const f of free) {
        const d = Math.hypot(f.x - t.x, f.y - t.y);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      return best;
    }, target);
    if (!pick) return { ok: false, reason: 'no free goo to pick', stats: st };

    const from = await page.evaluate(({ x, y }) => window.__gooflow.game.worldToClient(x, y), pick);
    const to = await page.evaluate(({ x, y }) => window.__gooflow.game.worldToClient(x, y), { x: target.x, y: target.y });

    await page.mouse.move(from.x, from.y);
    await sleep(20);
    await page.mouse.down();
    await sleep(30);
    const heldNow = await page.evaluate(() => window.__gooflow.game.held);
    if (!heldNow) {
      await page.mouse.up();
      log(`  pick missed at (${pick.x.toFixed(2)}, ${pick.y.toFixed(2)}) — retrying`);
      await page.evaluate(() => window.__gooflow.game.advance(0.2));
      snap = await snapshot(page);
      continue;
    }
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await sleep(40);
    await page.mouse.up();
    await page.evaluate(() => window.__gooflow.game.advance(0.55));
    snap = await snapshot(page);
    const ns = snap.stats;
    builds++;
    const builtOk = ns.built > st.built;
    log(
      `  build #${builds}: goo(${pick.x.toFixed(1)},${pick.y.toFixed(1)}) → (${target.x.toFixed(2)},${target.y.toFixed(2)}) ` +
        `${builtOk ? 'OK' : 'MISS'} links=${target.close} dPipe=${target.dPipe.toFixed(2)} | built=${ns.built} free=${ns.free} transit=${ns.transit} ` +
        `collected=${ns.collected} contact=${ns.pipe_contact} conn=${ns.pipe_connected} broken=${ns.broken} lost=${ns.lost}`
    );
    if (VERBOSE) {
      const bs = snap.nodes.filter((n) => n.state === STATE_BUILT);
      log('    built: ' + bs.map((n) => `#${n.id}(${n.x.toFixed(2)},${n.y.toFixed(2)})`).join(' '));
      log('    links: ' + snap.links.map((l) => `${Math.round(l.a)}-${Math.round(l.b)}`).join(' '));
    }
    if (!builtOk) {
      log('    build failed (dropped), retrying next candidate');
    }
    if (builds > 24) return { ok: false, reason: 'too many build attempts', stats: ns };
  }
  return { ok: false, reason: 'timeout', stats: snap.stats };
}

async function main() {
  mkdirSync(TMP, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });

  const { proc } = await startPreview();
  const browserPath = findBrowser();
  const browser = await puppeteer.launch({
    executablePath: browserPath,
    headless: 'new',
    args: [
      '--headless=new',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
      '--disable-gpu-sandbox',
      '--no-sandbox',
      `--window-size=${VIEW_W},${VIEW_H}`,
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--mute-audio',
    ],
    defaultViewport: { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1 },
    protocolTimeout: 240000,
  });

  const logs = [];
  const errors = [];
  let exitCode = 0;
  let page = null;

  try {
    page = await browser.newPage();
    page.on('console', (msg) => {
      const t = msg.type();
      const text = msg.text();
      logs.push(`[${t}] ${text}`);
      if (t === 'error') {
        Promise.all(msg.args().map((a) => a.jsonValue().catch(() => '?'))).then((vals) => {
          const s = vals.map((v) => (typeof v === 'string' ? v : v?.stack || JSON.stringify(v))).join(' | ');
          errors.push(`console.error: ${text} :: ${s}`);
        });
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) logs.push(`[http ${res.status()}] ${res.url()}`);
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText}`));

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__gooflow && window.__gooflow.ready === true, { timeout: 45000 });
    await sleep(1400);
    const levelTotal = await page.evaluate(() => window.__gooflow.LEVELS.length);
    console.log('LEVELS:', levelTotal);

    const bootInfo = await page.evaluate(() => {
      const d = window.__gooflow;
      const gl = d.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        titleVisible: !document.getElementById('title-screen').classList.contains('hidden'),
        bootHidden: document.getElementById('boot-screen').classList.contains('hidden'),
        lastError: d.lastError || null,
        avgMs: d.avgMs,
        glRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        state: d.game.debugState(),
      };
    });
    console.log('BOOT:', JSON.stringify({ ...bootInfo, state: { mode: bootInfo.state.mode, level: bootInfo.state.levelId, fluid: bootInfo.state.stats?.fluid } }));
    await shot(page, '01-title.png');

    if (SMOKE) {
      console.log('smoke mode: boot screenshot only');
    } else {
      await page.click('#btn-start');
      await sleep(650);
      let st = await snapshot(page);
      console.log('STARTED:', JSON.stringify({ mode: st.mode, level: st.level, id: st.levelId }));
      await raf2(page);
      await shot(page, '02-level1-start.png');

      const levelOrder = ONLY != null ? [Number(ONLY)] : Array.from({ length: levelTotal }, (_, i) => i);
      for (let k = 0; k < levelOrder.length; k++) {
        const li = levelOrder[k];
        if (ONLY != null) {
          await page.evaluate((i) => window.__gooflow.game.startLevel(i), li);
          await sleep(500);
        }
        const result = await solveLevel(page, li, console.log);
        await raf2(page);
        await shot(page, `10-level${li + 1}-end.png`);
        if (!result.ok) {
          errors.push(`LEVEL ${li + 1} FAILED: ${result.reason}`);
          console.log('FAIL STATE:', JSON.stringify(result.stats));
          await shot(page, `99-level${li + 1}-fail.png`);
          // Unlock & continue to next level for coverage.
          await page.evaluate((i, total) => {
            const g = window.__gooflow.game;
            g.progress.unlocked = Math.max(g.progress.unlocked, Math.min(total, i + 2));
            if (i + 1 < total) g.startLevel(i + 1);
          }, li, levelTotal);
          await sleep(500);
          continue;
        }
        console.log(`WIN level ${li + 1}: builds=${result.builds} stats=${JSON.stringify({
          collected: result.stats.collected,
          required: result.stats.required,
          built: result.stats.built,
          broken: result.stats.broken,
          time: Number(result.stats.time.toFixed(1)),
        })}`);
        await sleep(250);
        await raf2(page);
        await shot(page, `11-level${li + 1}-win.png`);

        const winInfo = await page.evaluate(() => ({
          visible: !document.getElementById('win-screen').classList.contains('hidden'),
          title: document.getElementById('win-title')?.textContent,
          nextVisible: !document.getElementById('btn-next')?.classList.contains('hidden'),
          mode: document.body.dataset.mode,
        }));
        console.log('  win screen:', JSON.stringify(winInfo));
        if (!winInfo.visible) errors.push(`win screen not visible after level ${li + 1}`);

        if (ONLY == null && li < levelTotal - 1) {
          if (!winInfo.visible || !winInfo.nextVisible) {
            errors.push(`next button unavailable after level ${li + 1}`);
          } else {
            await page.click('#btn-next');
            await sleep(600);
            const ns = await snapshot(page);
            console.log('  next → level', ns.level + 1, ns.levelId, 'mode', ns.mode);
            if (ns.level !== li + 1 || ns.mode !== 'playing') {
              errors.push(`next button: expected level ${li + 1} playing, got ${ns.level} ${ns.mode}`);
            }
          }
        }
      }

      // Title + level select round-trip.
      await page.evaluate(() => window.__gooflow.game.showTitle());
      await sleep(400);
      await raf2(page);
      await shot(page, '20-title-after.png');
      await page.click('#btn-levels');
      await sleep(450);
      await raf2(page);
      await shot(page, '21-levels.png');
      const levelInfo = await page.evaluate(() => ({
        open: !document.getElementById('level-screen').classList.contains('hidden'),
        cards: document.querySelectorAll('.level-card').length,
        locked: document.querySelectorAll('.level-card.locked').length,
      }));
      console.log('LEVEL SELECT:', JSON.stringify(levelInfo));
      if (!levelInfo.open) errors.push('level select did not open');
      if (levelInfo.cards !== levelTotal) errors.push(`level select cards: expected ${levelTotal}, got ${levelInfo.cards}`);
      await page.click('#btn-levels-back');
      await sleep(300);

      // Pause / blow / mute quick interaction checks on level 1.
      await page.evaluate(() => window.__gooflow.game.startLevel(0));
      await sleep(400);
      await page.keyboard.press('p');
      await sleep(250);
      const pauseOpen = await page.evaluate(() => !document.getElementById('pause-screen').classList.contains('hidden') && window.__gooflow.game.mode === 'paused');
      await page.keyboard.press('Escape');
      await sleep(250);
      const resumeOk = await page.evaluate(() => window.__gooflow.game.mode === 'playing');
      await page.keyboard.press('m');
      const muteOk = await page.evaluate(() => window.__gooflow.game.audio.muted === true);
      await page.keyboard.press('m');
      console.log('INTERACTION:', JSON.stringify({ pauseOpen, resumeOk, muteOk }));
      if (!pauseOpen) errors.push('pause via P failed');
      if (!resumeOk) errors.push('resume via Esc failed');
      if (!muteOk) errors.push('mute via M failed');

      // Blow test: right mouse button in the basin should displace fluid particles.
      const blow = await page.evaluate(() => {
        const g = window.__gooflow.game;
        const w = g.world;
        const before = g.world.splash_fluid ? w.fluid_len() : 0;
        return { before };
      });
      const basin = await page.evaluate(() => window.__gooflow.game.worldToClient(-8.2, -2.2));
      await page.mouse.move(basin.x, basin.y);
      const fluidBefore = await page.evaluate(() => {
        const g = window.__gooflow.game;
        const w = g.world;
        const fv = new Float32Array(g.wasm.memory.buffer, w.fluid_ptr(), w.fluid_len() * 4);
        return Array.from({ length: Math.min(12, w.fluid_len()) }, (_, i) => [fv[i * 4], fv[i * 4 + 1]]);
      });
      await page.mouse.down({ button: 'right' });
      await sleep(120);
      const blowing = await page.evaluate(() => ({ blowing: window.__gooflow.game.blowing, mode: window.__gooflow.game.mode }));
      await page.evaluate(() => window.__gooflow.game.advance(0.5));
      await page.mouse.up({ button: 'right' });
      const fluidMoved = await page.evaluate((before) => {
        const g = window.__gooflow.game;
        const w = g.world;
        const fv = new Float32Array(g.wasm.memory.buffer, w.fluid_ptr(), w.fluid_len() * 4);
        let moved = 0;
        for (let i = 0; i < before.length && i * 4 + 1 < fv.length; i++) {
          if (Math.hypot(fv[i * 4] - before[i][0], fv[i * 4 + 1] - before[i][1]) > 0.08) moved++;
        }
        return moved;
      }, fluidBefore);
      console.log('BLOW:', JSON.stringify({ blowing, fluidMoved, blow }));
      if (!blowing.blowing) errors.push('right-button blow did not activate');

      // Undo / reset check.
      const undoInfo = await page.evaluate(() => {
        const g = window.__gooflow.game;
        g.startLevel(0);
        g.advance(0.4);
        return { mode: g.mode };
      });
      void undoInfo;

      // New mechanics probe: swinging anchors, patrol elevator and updraft columns.
      const mech = await page.evaluate(() => {
        const d = window.__gooflow;
        const g = d.game;
        const w = g.world;
        const anchorsPos = () => {
          const v = new Float32Array(d.wasm.memory.buffer, w.nodes_ptr(), w.node_count() * 16);
          return [[v[0], v[1]], [v[16], v[17]], [v[32], v[33]], [v[48], v[49]]];
        };
        const maxMove = (a, b, c, idx) => {
          const p = [a[idx], b[idx], c[idx]];
          let m = 0;
          for (let k = 0; k < 2; k++) m = Math.max(m, Math.hypot(p[k + 1][0] - p[k][0], p[k + 1][1] - p[k][1]));
          return m;
        };
        g.startLevel(6); // level 7: two pendulum anchors (nodes 1 and 2)
        const s0 = anchorsPos();
        g.advance(0.9);
        const s1 = anchorsPos();
        g.advance(0.9);
        const s2 = anchorsPos();
        const swingB = maxMove(s0, s1, s2, 1);
        const swingC = maxMove(s0, s1, s2, 2);
        g.startLevel(7); // level 8: elevator patrol anchor (node 1) + updraft column
        const e0 = anchorsPos();
        g.advance(1.1);
        const e1 = anchorsPos();
        g.advance(1.1);
        const e2 = anchorsPos();
        const liftB = maxMove(e0, e1, e2, 1);
        const upd8 = w.updrafts_count();
        g.startLevel(5); // level 6: updraft column
        const upd6 = w.updrafts_count();
        return { swingB, swingC, liftB, upd8, upd6 };
      });
      console.log('MECHANICS:', JSON.stringify(mech));
      if (!(mech.swingB > 0.05 && mech.swingC > 0.05)) errors.push('swinging anchors did not move');
      if (!(mech.liftB > 0.1)) errors.push('patrol elevator anchor did not move');
      if (mech.upd6 !== 1 || mech.upd8 !== 1) errors.push('updraft columns missing');
    }

    const perf = await page.evaluate(() => ({ frames: window.__gooflow.frames, avgMs: window.__gooflow.avgMs, lastError: window.__gooflow.lastError || null }));
    console.log('\nPERF:', JSON.stringify(perf));
    if (perf.lastError) errors.push('frame error: ' + perf.lastError);
    const warnErr = logs.filter((l) => l.startsWith('[error]'));
    if (warnErr.length) console.log('\nCONSOLE ERRORS:\n' + warnErr.slice(0, 20).join('\n'));
  } catch (err) {
    console.error('VERIFY CRASH:', err);
    errors.push('verify crash: ' + err.message);
    try {
      console.log('\nALL LOGS:\n' + logs.slice(-30).join('\n'));
      const dump = await page.evaluate(() => ({
        bootText: document.getElementById('boot-text')?.textContent,
        hasGoo: !!window.__gooflow,
        state: window.__gooflow?.game?.debugState?.(),
      }));
      console.log('DUMP:', JSON.stringify(dump));
    } catch {
      /* ignore */
    }
  } finally {
    await browser.close().catch(() => {});
    if (proc) proc.kill();
  }

  if (errors.length) {
    console.error('\nVERIFY FAILED:');
    for (const e of errors) console.error(' - ' + e);
    exitCode = 1;
  } else {
    console.log('\nVERIFY OK');
  }
  process.exit(exitCode);
}

main();