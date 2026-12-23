// Procedural WebAudio sound design — no asset files. Everything is synthesized from oscillators + filtered noise.
const MUTE_KEY = 'gooflow.muted.v1';

export class GooAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.windGain = null;
    this.windFilter = null;
    this.windTarget = 0;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        this.master.connect(this.ctx.destination);
        this.buildWind();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  buildWind() {
    const ctx = this.ctx;
    const seconds = 2.4;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.985 + white * 0.015; // brown-ish rumble + air
      data[i] = last * 6.0 + white * 0.18;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.65;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    // Slow filter LFO for gusty texture.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    src.start();
    lfo.start();
    this.windGain = gain;
    this.windFilter = filter;
    this.applyWind();
  }

  applyWind() {
    if (!this.ctx || !this.windGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.windTarget;
    this.windGain.gain.setTargetAtTime(target, now, 0.35);
    if (this.windFilter) {
      this.windFilter.frequency.setTargetAtTime(460 + this.windTarget * 900, now, 0.4);
    }
  }

  setWind(mag) {
    this.windTarget = Math.max(0, Math.min(0.085, (mag / 6.0) * 0.085));
    if (this.ctx) this.applyWind();
  }

  setMuted(muted) {
    this.muted = !!muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.04);
    }
    this.applyWind();
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  tone({ freq, freqEnd, type = 'sine', dur = 0.3, gain = 0.08, attack = 0.008, delay = 0, detune = 0 }) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (freqEnd != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    if (detune) osc.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  noise({ dur = 0.2, gain = 0.1, freq = 800, q = 0.8, type = 'bandpass', delay = 0, freqEnd }) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (freqEnd != null) filter.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t0 + dur);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
  }

  click() {
    this.tone({ freq: 880, freqEnd: 660, type: 'triangle', dur: 0.05, gain: 0.03 });
  }

  pick() {
    this.tone({ freq: 320, freqEnd: 560, type: 'sine', dur: 0.11, gain: 0.075 });
    this.tone({ freq: 560, freqEnd: 470, type: 'triangle', dur: 0.09, gain: 0.035, delay: 0.03 });
  }

  drop() {
    this.tone({ freq: 160, freqEnd: 68, type: 'sine', dur: 0.18, gain: 0.09 });
    this.noise({ dur: 0.08, gain: 0.03, freq: 300, type: 'lowpass' });
  }

  build(count = 1) {
    const notes = [392.0, 523.25, 659.25];
    const n = Math.max(1, Math.min(3, count));
    for (let i = 0; i < n; i++) {
      this.tone({ freq: notes[i], freqEnd: notes[i] * 1.01, type: i === 0 ? 'triangle' : 'sine', dur: 0.34, gain: 0.065, delay: i * 0.032 });
      this.tone({ freq: notes[i] * 2, type: 'sine', dur: 0.18, gain: 0.022, delay: i * 0.032 + 0.01 });
    }
    this.tone({ freq: 190, freqEnd: 130, type: 'sine', dur: 0.09, gain: 0.05 });
  }

  undo() {
    this.tone({ freq: 540, freqEnd: 290, type: 'triangle', dur: 0.16, gain: 0.055 });
  }

  collect(combo = 1) {
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const note = scale[Math.max(0, Math.min(scale.length - 1, (combo - 1) % scale.length))];
    if (combo > 0 && combo % 6 === 0) {
      // octave lift on long combos
    }
    this.tone({ freq: note, type: 'sine', dur: 0.55, gain: 0.085 });
    this.tone({ freq: note * 2, type: 'sine', dur: 0.32, gain: 0.035, delay: 0.02 });
    this.tone({ freq: note * 3, type: 'triangle', dur: 0.16, gain: 0.018, delay: 0.04 });
    this.noise({ dur: 0.22, gain: 0.02, freq: 2400, q: 1.4, delay: 0.01 });
  }

  snap() {
    this.noise({ dur: 0.2, gain: 0.15, freq: 1100, freqEnd: 380, q: 0.7 });
    this.tone({ freq: 320, freqEnd: 86, type: 'sawtooth', dur: 0.19, gain: 0.055 });
    this.tone({ freq: 190, freqEnd: 70, type: 'triangle', dur: 0.16, gain: 0.05, delay: 0.02 });
  }

  lost() {
    this.tone({ freq: 240, freqEnd: 72, type: 'sawtooth', dur: 0.34, gain: 0.06 });
    this.noise({ dur: 0.32, gain: 0.055, freq: 500, freqEnd: 180, q: 0.6 });
  }

  connected() {
    this.tone({ freq: 523.25, type: 'sine', dur: 0.4, gain: 0.07 });
    this.tone({ freq: 783.99, type: 'sine', dur: 0.5, gain: 0.065, delay: 0.07 });
    this.tone({ freq: 1046.5, type: 'triangle', dur: 0.34, gain: 0.035, delay: 0.14 });
  }

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((f, i) => {
      this.tone({ freq: f, type: 'triangle', dur: 0.62, gain: 0.075, delay: i * 0.095 });
      this.tone({ freq: f * 2, type: 'sine', dur: 0.42, gain: 0.03, delay: i * 0.095 + 0.012 });
    });
    this.tone({ freq: 261.63, type: 'sine', dur: 1.2, gain: 0.05, delay: 0.46 });
    this.tone({ freq: 392.0, type: 'sine', dur: 1.1, gain: 0.04, delay: 0.5 });
  }
}