import { createSystem } from '@iwsdk/core';

function createWav(sampleRate: number, samples: Float32Array): ArrayBuffer {
  const len = samples.length;
  const buffer = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buffer);
  const writeStr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + len * 2, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buffer;
}

function genTone(freq: number, dur: number, vol: number, sr: number): Float32Array {
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 6);
    out[i] = Math.sin(2 * Math.PI * freq * t) * vol * env;
  }
  return out;
}

function mixSamples(...arrays: Float32Array[]): Float32Array {
  const maxLen = Math.max(...arrays.map(a => a.length));
  const out = new Float32Array(maxLen);
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) out[i] += arr[i];
  }
  return out;
}

export class AudioSystem extends createSystem({}) {
  private ctx: AudioContext | null = null;
  private buffers: Map<string, AudioBuffer> = new Map();
  private bgGain: GainNode | null = null;
  private bgPlaying = false;
  muted = false;

  init() {
    try {
      this.ctx = new AudioContext();
      this.generateSounds();
    } catch {}
  }

  private async generateSounds() {
    if (!this.ctx) return;
    const sr = 44100;

    const place = genTone(660, 0.15, 0.3, sr);
    const place2 = genTone(880, 0.1, 0.2, sr);
    await this.reg('place', mixSamples(place, place2), sr);

    const click = genTone(1200, 0.05, 0.15, sr);
    await this.reg('click', click, sr);

    const inv1 = genTone(200, 0.15, 0.3, sr);
    const inv2 = genTone(150, 0.15, 0.25, sr);
    const invalid = new Float32Array(sr * 0.3);
    for (let i = 0; i < inv1.length; i++) invalid[i] += inv1[i];
    for (let i = 0; i < inv2.length; i++) invalid[Math.floor(sr * 0.15) + i] += inv2[i];
    await this.reg('invalid', invalid, sr);

    const win = new Float32Array(sr * 1.2);
    [523, 659, 784, 1047].forEach((f, idx) => {
      const tone = genTone(f, 0.25, 0.3, sr);
      const offset = Math.floor(idx * sr * 0.25);
      for (let i = 0; i < tone.length && offset + i < win.length; i++) win[offset + i] += tone[i];
    });
    await this.reg('win', win, sr);

    const lose = new Float32Array(sr * 0.8);
    [440, 349, 293, 220].forEach((f, idx) => {
      const tone = genTone(f, 0.2, 0.25, sr);
      const offset = Math.floor(idx * sr * 0.18);
      for (let i = 0; i < tone.length && offset + i < lose.length; i++) lose[offset + i] += tone[i];
    });
    await this.reg('lose', lose, sr);

    const undo = genTone(440, 0.12, 0.2, sr);
    const undo2 = genTone(330, 0.12, 0.15, sr);
    const undoMix = new Float32Array(sr * 0.24);
    for (let i = 0; i < undo.length; i++) undoMix[i] += undo[i];
    for (let i = 0; i < undo2.length; i++) undoMix[Math.floor(sr * 0.1) + i] += undo2[i];
    await this.reg('undo', undoMix, sr);

    const ach = new Float32Array(sr * 0.6);
    [784, 988, 1318].forEach((f, idx) => {
      const tone = genTone(f, 0.18, 0.25, sr);
      const offset = Math.floor(idx * sr * 0.15);
      for (let i = 0; i < tone.length && offset + i < ach.length; i++) ach[offset + i] += tone[i];
    });
    await this.reg('achievement', ach, sr);

    const sel = genTone(880, 0.08, 0.2, sr);
    await this.reg('select', sel, sr);

    // Warning sound for speed mode timer
    const warn1 = genTone(1000, 0.08, 0.25, sr);
    const warn2 = genTone(800, 0.08, 0.2, sr);
    const warning = new Float32Array(sr * 0.25);
    for (let i = 0; i < warn1.length; i++) warning[i] += warn1[i];
    for (let i = 0; i < warn2.length; i++) warning[Math.floor(sr * 0.1) + i] += warn2[i];
    await this.reg('warning', warning, sr);
  }

  private async reg(name: string, samples: Float32Array, sr: number) {
    if (!this.ctx) return;
    const wav = createWav(sr, samples);
    const buf = await this.ctx.decodeAudioData(wav);
    this.buffers.set(name, buf);
  }

  sfx(name: string) {
    if (this.muted || !this.ctx) return;
    const buf = this.buffers.get(name);
    if (!buf) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Pitch variation for placement and click sounds
    if (name === 'place' || name === 'click') {
      src.playbackRate.value = 0.9 + Math.random() * 0.2; // 0.9 - 1.1x
    }
    const gain = this.ctx.createGain();
    gain.gain.value = 0.5;
    src.connect(gain).connect(this.ctx.destination);
    src.start();
  }

  startAmbient() {
    if (!this.ctx || this.bgPlaying || this.muted) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.bgPlaying = true;

    // Create a gentle ambient pad using oscillators
    this.bgGain = this.ctx.createGain();
    this.bgGain.gain.value = 0.04;
    this.bgGain.connect(this.ctx.destination);

    const freqs = [110, 164.81, 220, 329.63]; // A2, E3, A3, E4
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.value = 0.25;
      osc.connect(g).connect(this.bgGain);
      osc.start();
      // Slow frequency wobble for organic feel
      osc.frequency.setValueAtTime(f, this.ctx.currentTime);
      const wobbleTime = 8 + Math.random() * 4;
      for (let t = 0; t < 600; t += wobbleTime) {
        osc.frequency.linearRampToValueAtTime(f + (Math.random() - 0.5) * 2, this.ctx.currentTime + t + wobbleTime * 0.5);
        osc.frequency.linearRampToValueAtTime(f, this.ctx.currentTime + t + wobbleTime);
      }
    }
  }

  stopAmbient() {
    if (this.bgGain) {
      this.bgGain.gain.linearRampToValueAtTime(0, (this.ctx?.currentTime ?? 0) + 0.5);
      this.bgPlaying = false;
    }
  }

  update() {}
}
