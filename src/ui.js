// DOM overlay controller: title, level select, HUD, hint card, pause / win modals, toasts.
const PROGRESS_KEY = 'gooflow.progress.v1';

export function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return { unlocked: 1, best: {} };
    const p = JSON.parse(raw);
    return {
      unlocked: Math.max(1, Math.min(5, Number(p.unlocked) || 1)),
      best: p.best && typeof p.best === 'object' ? p.best : {},
    };
  } catch {
    return { unlocked: 1, best: {} };
  }
}

export function saveProgress(progress) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    /* storage may be unavailable in private / headless modes */
  }
}

export class UI {
  constructor(levels) {
    this.levels = levels;
    this.handlers = {};
    this.prevStats = {};
    this.dotsKey = '';
    this.toastTimer = 0;
    this.lastChipState = '';
    this.lastChipText = '';

    const $ = (id) => document.getElementById(id);
    this.el = {
      hud: $('hud'),
      hudNum: $('hud-num'),
      hudTitle: $('hud-title'),
      hudSub: $('hud-sub'),
      objLabel: $('obj-label'),
      objDots: $('obj-dots'),
      objCollected: $('obj-collected'),
      objRequired: $('obj-required'),
      flowChip: $('flow-chip'),
      flowText: $('flow-text'),
      statBuilt: $('stat-built'),
      statTransit: $('stat-transit'),
      statBroken: $('stat-broken'),
      btnHome: $('btn-home'),
      btnUndo: $('btn-undo'),
      btnReset: $('btn-reset'),
      btnMute: $('btn-mute'),
      btnPause: $('btn-pause'),
      btnBlow: $('btn-blow'),
      hintCard: $('hint-card'),
      hintTitle: $('hint-title'),
      hintText: $('hint-text'),
      hintPill: $('hint-pill'),
      btnHintCollapse: $('btn-hint-collapse'),
      windMeter: $('wind-meter'),
      windArrow: $('wind-arrow'),
      windFill: $('wind-fill'),
      windVal: $('wind-val'),
      toast: $('toast'),
      titleScreen: $('title-screen'),
      levelScreen: $('level-screen'),
      pauseScreen: $('pause-screen'),
      winScreen: $('win-screen'),
      btnStart: $('btn-start'),
      btnStartLabel: $('btn-start-label'),
      btnLevels: $('btn-levels'),
      titleProgress: $('title-progress'),
      liveNodes: $('live-nodes'),
      liveLinks: $('live-links'),
      liveFluid: $('live-fluid'),
      liveFps: $('live-fps'),
      btnLevelsBack: $('btn-levels-back'),
      levelGrid: $('level-grid'),
      levelProgressText: $('level-progress-text'),
      btnResume: $('btn-resume'),
      btnPauseReset: $('btn-pause-reset'),
      btnPauseHome: $('btn-pause-home'),
      winBadge: $('win-badge'),
      winKicker: $('win-kicker'),
      winTitle: $('win-title'),
      winSub: $('win-sub'),
      winCollected: $('win-collected'),
      winBuilt: $('win-built'),
      winBroken: $('win-broken'),
      winTime: $('win-time'),
      btnNext: $('btn-next'),
      btnReplay: $('btn-replay'),
      btnWinHome: $('btn-win-home'),
      boot: $('boot-screen'),
      bootText: $('boot-text'),
    };
  }

  bind(handlers) {
    this.handlers = handlers;
    const click = (el, fn) => {
      if (!el) return;
      el.addEventListener('click', (e) => {
        e.preventDefault();
        this.handlers.onUiSound?.();
        fn(e);
      });
    };
    const h = handlers;
    click(this.el.btnStart, () => h.onStart?.());
    click(this.el.btnLevels, () => h.onOpenLevels?.());
    click(this.el.btnLevelsBack, () => h.onBackTitle?.());
    click(this.el.btnHome, () => h.onHome?.());
    click(this.el.btnUndo, () => h.onUndo?.());
    click(this.el.btnReset, () => h.onReset?.());
    click(this.el.btnMute, () => h.onMute?.());
    click(this.el.btnPause, () => h.onPause?.());
    click(this.el.btnResume, () => h.onResume?.());
    click(this.el.btnPauseReset, () => h.onReset?.());
    click(this.el.btnPauseHome, () => h.onHome?.());
    click(this.el.btnNext, () => h.onNext?.());
    click(this.el.btnReplay, () => h.onReplay?.());
    click(this.el.btnWinHome, () => h.onHome?.());
    click(this.el.btnHintCollapse, () => this.collapseHint());
    click(this.el.hintPill, () => this.expandHint());
    click(this.el.btnBlow, () => {
      const active = this.el.btnBlow.classList.toggle('active');
      this.handlers.onBlowToggle?.(active);
    });
    this.el.levelGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.level-card');
      if (!card) return;
      const idx = Number(card.dataset.idx);
      if (card.classList.contains('locked')) {
        this.toast('先完成上一关，才能解锁这座立体模型', 'warn');
        return;
      }
      this.handlers.onUiSound?.();
      this.handlers.onSelectLevel?.(idx);
    });
  }

  onUiSoundNoop() {}

  setAccent(hex) {
    document.documentElement.style.setProperty('--accent', hex);
    document.documentElement.style.setProperty('--hud-accent', hex);
  }

  // ---------------------------------------------------------------- screens

  showTitle() {
    this.el.titleScreen.classList.remove('hidden');
    this.el.levelScreen.classList.add('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.winScreen.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    this.el.hud.setAttribute('aria-hidden', 'true');
    document.body.dataset.mode = 'title';
  }

  showLevels(progress) {
    this.renderLevels(progress);
    this.el.titleScreen.classList.add('hidden');
    this.el.levelScreen.classList.remove('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.winScreen.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    document.body.dataset.mode = 'levels';
    this.el.levelScreen.scrollTop = 0;
  }

  showGame(level, index, total, progress) {
    this.el.titleScreen.classList.add('hidden');
    this.el.levelScreen.classList.add('hidden');
    this.el.pauseScreen.classList.add('hidden');
    this.el.winScreen.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.el.hud.setAttribute('aria-hidden', 'false');
    document.body.dataset.mode = 'playing';
    document.documentElement.style.setProperty('--accent', level.palette.accent);
    document.documentElement.style.setProperty('--hud-accent', level.palette.hudAccent ?? level.palette.accent);
    this.updateTitleCopy(progress);
  }

  hideHud() {
    this.el.hud.classList.add('hidden');
    this.el.hud.setAttribute('aria-hidden', 'true');
  }

  showPause() {
    if (this.el.pauseScreen.classList.contains('hidden')) {
      this.el.pauseScreen.classList.remove('hidden');
    }
  }

  hidePause() {
    this.el.pauseScreen.classList.add('hidden');
  }

  showWin(data) {
    const { level, stats, isLast, isFinalJourney } = data;
    this.el.winBadge.textContent = isFinalJourney ? 'JOURNEY COMPLETE' : 'LEVEL CLEAR';
    this.el.winKicker.textContent = `${level.number} · ${level.title} · ${level.subtitle.toUpperCase()}`;
    this.el.winTitle.textContent = isFinalJourney ? '旅程完成' : '关卡完成';
    this.el.winSub.textContent = isFinalJourney
      ? '五座立体模型尽数苏醒。吸管尽头，是下一片尚未命名的浅滩。'
      : isLast
        ? '最后一关已完成，所有粘粘都找到了归宿。'
        : '吸管里传来满足的咕嘟声。下一座立体模型已经为你亮起。';
    this.el.winCollected.textContent = `${stats.collected} / ${level.required}`;
    this.el.winBuilt.textContent = `${stats.built}`;
    this.el.winBroken.textContent = `${stats.broken}`;
    this.el.winTime.textContent = `${(stats.time ?? 0).toFixed(1)}s`;
    this.el.btnNext.classList.toggle('hidden', isLast || isFinalJourney);
    this.el.winScreen.classList.remove('hidden');
    this.el.btnReplay.focus({ preventScroll: true });
  }

  hideWin() {
    this.el.winScreen.classList.add('hidden');
  }

  isWinOpen() {
    return !this.el.winScreen.classList.contains('hidden');
  }

  isPauseOpen() {
    return !this.el.pauseScreen.classList.contains('hidden');
  }

  isLevelsOpen() {
    return !this.el.levelScreen.classList.contains('hidden');
  }

  // ---------------------------------------------------------------- HUD

  setHud(level, index) {
    this.el.hudNum.textContent = level.number;
    this.el.hudTitle.textContent = level.title;
    this.el.hudSub.textContent = level.chapter;
    this.el.objLabel.textContent = '回收';
    this.el.objRequired.textContent = String(level.required);
    this.el.objCollected.textContent = '0';
    this.buildDots(level.required);
    this.lastChipState = '';
    this.lastChipText = '';
    this.prevStats = {};
    this.updateChip('idle', '搭建三角支架，连接源头与吸管');
    this.updateWind(1, 0, level.wind?.base ?? 0, (level.wind?.base ?? 0) + (level.wind?.gust ?? 0));
    this.setMuted(this.muted ?? false);
  }

  buildDots(required) {
    const key = String(required);
    this.dotsKey = key;
    this.el.objDots.innerHTML = '';
    for (let i = 0; i < required; i++) {
      const d = document.createElement('span');
      d.className = 'obj-dot';
      this.el.objDots.appendChild(d);
    }
    this.el.objCollected.textContent = '0';
  }

  updateChip(state, text) {
    if (state !== this.lastChipState) {
      this.lastChipState = state;
      this.el.flowChip.dataset.state = state;
    }
    if (text !== this.lastChipText) {
      this.lastChipText = text;
      this.el.flowText.textContent = text;
    }
  }

  updateHud(stats, level) {
    if (!stats) return;
    this.el.objCollected.textContent = String(stats.collected);
    const dots = this.el.objDots.children;
    const prevCollected = this.prevStats.collected ?? stats.collected;
    for (let i = 0; i < dots.length; i++) {
      const filled = i < stats.collected;
      const was = dots[i].classList.contains('filled');
      if (filled && !was) {
        dots[i].classList.add('filled');
        if (stats.collected > prevCollected) {
          dots[i].classList.add('pop');
          setTimeout(() => dots[i]?.classList.remove('pop'), 550);
        }
      } else if (!filled && was) {
        dots[i].classList.remove('filled');
      }
    }

    const setStat = (el, value) => {
      const s = String(value);
      if (el.textContent !== s) {
        el.textContent = s;
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
    };
    setStat(this.el.statBuilt, stats.built);
    setStat(this.el.statTransit, stats.transit);
    setStat(this.el.statBroken, stats.broken);

    let state = 'idle';
    let text = '搭建三角支架，连接源头与吸管';
    const remaining = stats.free + stats.transit;
    if (stats.complete || stats.collected >= stats.required) {
      state = 'complete';
      text = '回收完成 · 吸管正在打嗝';
    } else if (stats.pipe_connected) {
      if (stats.transit > 0) {
        state = 'flowing';
        text = `支架连通 · ${stats.transit} 颗粘粘正沿纤维流入吸管`;
      } else if (remaining > 0) {
        state = 'connected';
        text = '支架已连通 · 等待下一颗粘粘启程';
      } else {
        state = 'failed';
        text = '粘粘不足 · 按 Z 撤回或 R 重置';
      }
    } else if (stats.pipe_contact) {
      state = 'contact';
      text = '已触到吸管 · 还需把支架连回源头锚点';
    } else if (stats.built > 0) {
      state = 'idle';
      text = '继续延伸支架，直到触到吸管口';
    }
    if (!stats.pipe_connected && remaining <= 0 && stats.collected < stats.required) {
      state = 'failed';
      text = '粘粘用尽 · 按 Z 撤回或 R 重置';
    }
    this.updateChip(state, text);
    this.prevStats = stats;
  }

  updateWind(dirX, dirY, mag, maxMag) {
    const len = Math.hypot(dirX, dirY) || 1;
    const dx = dirX / len;
    const dy = dirY / len;
    const deg = (-Math.atan2(dy, dx) * 180) / Math.PI;
    this.el.windArrow.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    const ratio = maxMag > 0.01 ? Math.max(0, Math.min(1, mag / maxMag)) : 0;
    this.el.windFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    let label = '微风';
    if (maxMag < 0.95) {
      label = '微风';
      this.el.windMeter.classList.add('off');
    } else {
      this.el.windMeter.classList.remove('off');
      if (ratio > 0.72) label = '狂风';
      else if (ratio > 0.48) label = '阵风';
      else label = '和风';
    }
    this.el.windVal.textContent = label;
  }

  // ---------------------------------------------------------------- hint

  showHint(level) {
    this.el.hintTitle.textContent = level.hintTitle ?? '小贴士';
    this.el.hintText.textContent = level.hint ?? '';
    this.expandHint();
  }

  collapseHint() {
    this.el.hintCard.classList.add('hidden');
    this.el.hintPill.classList.remove('hidden');
  }

  expandHint() {
    this.el.hintCard.classList.remove('hidden');
    this.el.hintPill.classList.add('hidden');
  }

  // ---------------------------------------------------------------- toast

  toast(text, kind = '') {
    const el = this.el.toast;
    el.textContent = text;
    el.className = `toast show ${kind}`.trim();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, 2500);
  }

  setMuted(muted) {
    this.muted = muted;
    this.el.btnMute.classList.toggle('muted', !!muted);
    this.el.btnMute.title = muted ? '开启音效 (M)' : '关闭音效 (M)';
    this.el.btnMute.textContent = muted ? '♪' : '♪';
    this.el.btnMute.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  // ---------------------------------------------------------------- title & levels

  updateTitleCopy(progress) {
    const completed = Object.keys(progress.best ?? {}).length;
    const hasProgress = completed > 0 || progress.unlocked > 1;
    this.el.btnStartLabel.textContent = hasProgress ? '继续旅程' : '开始旅程';
    if (!hasProgress) {
      this.el.titleProgress.textContent = `${this.levels.length} 座手工关卡 · 进度自动保存在本机`;
    } else if (completed >= this.levels.length) {
      this.el.titleProgress.textContent = `全部 ${this.levels.length} 关已通关 · 欢迎重温任意一座立体模型`;
    } else {
      const nextIdx = Math.min(progress.unlocked - 1, this.levels.length - 1);
      const nextLevel = this.levels[nextIdx];
      this.el.titleProgress.textContent = `已通关 ${completed} / ${this.levels.length} · 下一站：${nextLevel.number} ${nextLevel.title}`;
    }
  }

  renderLevels(progress) {
    const completed = Object.keys(progress.best ?? {}).length;
    this.el.levelProgressText.textContent = `${completed} / ${this.levels.length} 已通关`;
    this.updateTitleCopy(progress);
    const cards = this.levels.map((lv, idx) => {
      const p = lv.palette;
      const unlocked = idx < progress.unlocked;
      const best = progress.best?.[lv.id];
      const done = !!best;
      const style = [
        `--c-sky:${p.skyTop}`,
        `--c-mid:${p.skyMid}`,
        `--c-low:${p.skyLow}`,
        `--c-horizon:${p.horizon}`,
        `--c-sun:${p.sun}`,
        `--c-sun-glow:${p.sunGlow}`,
        `--c-r1:${p.ridgeFar}`,
        `--c-r2:${p.ridgeMid}`,
        `--c-r3:${p.ridgeNear}`,
        `--c-goo:${p.goo}`,
        `--c-accent:${p.hudAccent ?? p.accent}`,
        `--sun-x:${Math.round((p.sunPos?.[0] ?? 0.7) * 100)}%`,
        `--sun-y:${Math.round((1 - (p.sunPos?.[1] ?? 0.72)) * 100)}%`,
      ].join(';');
      const badge = done ? `${best.collected ?? lv.required}/${lv.required} 已通关` : unlocked ? '可挑战' : '未解锁';
      return `
        <button class="level-card ${unlocked ? '' : 'locked'} ${done ? 'done' : ''}" data-idx="${idx}" style="${style}" ${unlocked ? '' : 'aria-disabled="true"'} aria-label="${lv.number} ${lv.title}">
          <div class="card-art">
            <div class="card-sun"></div>
            <div class="card-ridge r1"></div>
            <div class="card-ridge r2"></div>
            <div class="card-ridge r3"></div>
            <div class="card-blobs"><i></i><i></i><i></i><i></i></div>
            <span class="card-num">${lv.number}</span>
          </div>
          <div class="card-body">
            <div class="card-chapter">${lv.chapter}</div>
            <h3 class="card-title">${lv.title}</h3>
            <div class="card-sub">${lv.subtitle}</div>
            <div class="card-meta">
              <span>${lv.objective}${best?.time != null ? ` · ${Number(best.time).toFixed(1)}s` : ''}</span>
              <span class="card-badge">${badge}</span>
            </div>
          </div>
          ${unlocked ? '' : `<div class="card-lock"><span class="lock-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.6"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/><circle cx="12" cy="15.4" r="1.25" fill="currentColor" stroke="none"/></svg></span><span>完成上一关解锁</span></div>`}
        </button>
      `;
    });
    this.el.levelGrid.innerHTML = cards.join('');
  }

  // ---------------------------------------------------------------- live card

  updateLive({ nodes, links, fluid, fps }) {
    if (this.el.liveNodes.textContent !== String(nodes)) this.el.liveNodes.textContent = String(nodes);
    if (this.el.liveLinks.textContent !== String(links)) this.el.liveLinks.textContent = String(links);
    if (this.el.liveFluid.textContent !== String(fluid)) this.el.liveFluid.textContent = String(fluid);
    this.el.liveFps.textContent = String(Math.round(fps));
  }

  // ---------------------------------------------------------------- boot

  hideBoot() {
    if (!this.el.boot) return;
    this.el.boot.classList.add('fade-out');
    setTimeout(() => this.el.boot.classList.add('hidden'), 650);
  }

  showBootError(message) {
    if (!this.el.boot) return;
    this.el.boot.classList.add('error');
    this.el.bootText.textContent = message;
  }
}