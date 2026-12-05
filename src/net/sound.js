/**
 * Lightweight procedural Web Audio sound effects (zero external assets).
 */
class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('dfg_muted') === '1';
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('dfg_muted', this.muted ? '1' : '0');
    return this.muted;
  }

  _ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _tone(freq, duration, { type = 'sine', gain = 0.08, delay = 0, slideTo = null } = {}) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  tap() {
    this._tone(520, 0.05, { type: 'triangle', gain: 0.05, slideTo: 660 });
  }

  play() {
    this._tone(240, 0.08, { type: 'triangle', gain: 0.1, slideTo: 420 });
    this._tone(640, 0.06, { type: 'sine', gain: 0.05, delay: 0.02 });
  }

  pass() {
    this._tone(260, 0.1, { type: 'sine', gain: 0.06, slideTo: 180 });
  }

  clear() {
    this._tone(440, 0.1, { type: 'sine', gain: 0.07 });
    this._tone(587, 0.14, { type: 'sine', gain: 0.07, delay: 0.07 });
  }

  special() {
    this._tone(523, 0.12, { type: 'triangle', gain: 0.09 });
    this._tone(659, 0.12, { type: 'triangle', gain: 0.09, delay: 0.08 });
    this._tone(784, 0.22, { type: 'triangle', gain: 0.1, delay: 0.16 });
  }

  revolution() {
    this._tone(220, 0.16, { type: 'sawtooth', gain: 0.06, slideTo: 180 });
    this._tone(330, 0.18, { type: 'triangle', gain: 0.09, delay: 0.1 });
    this._tone(440, 0.28, { type: 'triangle', gain: 0.1, delay: 0.2 });
  }

  foul() {
    this._tone(260, 0.14, { type: 'sawtooth', gain: 0.07, slideTo: 140 });
    this._tone(160, 0.24, { type: 'sawtooth', gain: 0.07, delay: 0.12, slideTo: 95 });
  }

  win() {
    [523, 659, 784, 1046].forEach((f, idx) => {
      this._tone(f, 0.18, { type: 'triangle', gain: 0.08, delay: idx * 0.09 });
    });
  }
}

export const sfx = new SoundFX();
