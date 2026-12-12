/* Last Stand — procedural sound effects (Web Audio API). The AudioContext is created
 * lazily on the first user gesture to respect browser autoplay policies. */
(function (root) {
  'use strict';
  const LS = root.LS;
  const VOLUME = 0.32;
  const MIN_GAP = { shoot: 0.045, hit: 0.035, kill: 0.03, enemyShot: 0.08, bossShot: 0.1, hurt: 0.1 };

  class Sfx {
    constructor(enabled) {
      this.enabled = enabled;
      this.ctx = null;
      this.master = null;
      this.noiseBuf = null;
      this.last = {};
    }

    unlock() {
      if (!this.ctx) {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? VOLUME : 0;
        const comp = this.ctx.createDynamicsCompressor();
        this.master.connect(comp).connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    }

    setEnabled(on) {
      this.enabled = on;
      if (this.master) this.master.gain.setTargetAtTime(on ? VOLUME : 0, this.ctx.currentTime, 0.02);
    }

    tone(f0, f1, dur, type = 'sine', vol = 0.3, delay = 0) {
      const c = this.ctx, t = c.currentTime + delay;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.master);
      o.start(t); o.stop(t + dur + 0.02);
    }

    noise(dur, vol, filterType, f0, f1, delay = 0) {
      const c = this.ctx, t = c.currentTime + delay;
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.noiseBuf;
      f.type = filterType;
      f.frequency.setValueAtTime(f0, t);
      f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(this.master);
      s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    }

    play(name) {
      if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime, gap = MIN_GAP[name] || 0;
      if (gap && now - (this.last[name] || -1) < gap) return;
      this.last[name] = now;
      switch (name) {
        case 'shoot': this.tone(880, 220, 0.07, 'square', 0.05); this.noise(0.04, 0.05, 'highpass', 4000, 2000); break;
        case 'hit': this.tone(420, 180, 0.05, 'triangle', 0.08); break;
        case 'kill': this.noise(0.22, 0.22, 'lowpass', 2400, 120); this.tone(300, 60, 0.18, 'sawtooth', 0.06); break;
        case 'hurt': this.tone(160, 50, 0.25, 'square', 0.16); this.noise(0.2, 0.2, 'lowpass', 900, 100); break;
        case 'dash': this.noise(0.22, 0.2, 'bandpass', 600, 3500); this.tone(200, 700, 0.15, 'sine', 0.06); break;
        case 'levelUp': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f * 1.01, 0.18, 'triangle', 0.13, i * 0.07)); break;
        case 'waveStart': this.tone(220, 220, 0.25, 'sawtooth', 0.07); this.tone(330, 330, 0.35, 'sawtooth', 0.07, 0.18); break;
        case 'waveClear': this.tone(660, 880, 0.25, 'triangle', 0.1); break;
        case 'bossSpawn': this.tone(70, 40, 1.4, 'sawtooth', 0.22); this.noise(1.2, 0.12, 'lowpass', 400, 60); break;
        case 'bossWarn': this.tone(520, 520, 0.12, 'square', 0.06); this.tone(520, 520, 0.12, 'square', 0.06, 0.18); break;
        case 'bossShot': this.tone(240, 90, 0.2, 'sawtooth', 0.08); break;
        case 'bossCharge': this.noise(0.5, 0.18, 'bandpass', 200, 1200); break;
        case 'bossKill': this.noise(1.4, 0.35, 'lowpass', 3000, 40); this.tone(200, 30, 1.2, 'sawtooth', 0.18); break;
        case 'enemyShot': this.tone(600, 300, 0.08, 'sine', 0.05); break;
        case 'gameOver': [392, 330, 262, 196].forEach((f, i) => this.tone(f, f * 0.97, 0.35, 'triangle', 0.14, i * 0.16)); break;
        case 'click': this.tone(700, 900, 0.05, 'sine', 0.06); break;
      }
    }
  }

  LS.Sfx = Sfx;
})(typeof window !== 'undefined' ? window : globalThis);
