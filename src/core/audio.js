// Procedural WebAudio SFX — no assets needed
export class Sfx {
  constructor() {
    this.ctx = null; this.master = null; this.engineOsc = null; this.engineGain = null;
    this.windGain = null; this.enabled = true;
  }
  ensure() {
    if (this.ctx) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      // wind / ambience noise loop
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = this.ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 400;
      this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0.015;
      src.connect(filt); filt.connect(this.windGain); this.windGain.connect(this.master);
      src.start();
    } catch (e) { /* audio unavailable */ }
  }
  setVolume(v) { if (this.master) this.master.gain.value = v; }
  blip(freq = 660, dur = 0.06, type = 'square', vol = 0.08) {
    if (!this.ctx || !this.enabled) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    o.connect(g); g.connect(this.master); o.start(); o.stop(this.ctx.currentTime + dur);
  }
  place() { this.blip(520, 0.07, 'triangle', 0.1); }
  connect() { this.blip(760, 0.09, 'sine', 0.12); this.blip(1140, 0.12, 'sine', 0.07); }
  select() { this.blip(440, 0.05, 'sine', 0.06); }
  delete() { this.blip(220, 0.12, 'sawtooth', 0.09); }
  error() { this.blip(160, 0.18, 'square', 0.1); }
  ui() { this.blip(880, 0.05, 'sine', 0.06); }
  goal() { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.blip(f, 0.25, 'sine', 0.12), i * 110)); }
  crash() { this.blip(90, 0.3, 'sawtooth', 0.15); }
  // continuous engine hum, call each frame with rpm 0..1
  engine(rpm, on) {
    if (!this.ctx) return;
    if (!this.engineOsc) {
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      const g = this.ctx.createGain(); g.gain.value = 0;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
      this.engineOsc.connect(f); f.connect(g); g.connect(this.master);
      this.engineOsc.start(); this.engineGain = g;
    }
    const t = this.ctx.currentTime;
    this.engineOsc.frequency.setTargetAtTime(40 + rpm * 120, t, 0.08);
    this.engineGain.gain.setTargetAtTime(on ? 0.02 + rpm * 0.05 : 0, t, 0.1);
  }
}
