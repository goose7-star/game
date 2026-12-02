// Sunet procedural (WebAudio). Pornește doar după interacțiunea utilizatorului; se poate opri (M). (Iris)
import type { GameEvent } from '../sim/types';
import type { World } from '../sim/world';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;

  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    } catch { this.ctx = null; }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, slide = 0) {
    const c = this.ctx, m = this.master;
    if (!c || !m) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    o.connect(g); g.connect(m); o.start(); o.stop(c.currentTime + dur + 0.02);
  }

  handle(events: GameEvent[], _w: World) {
    if (!this.ctx) return;
    for (const e of events) {
      switch (e.type) {
        case 'spearThrow': this.tone(600, 0.15, 'triangle', 0.2, 0.5); break;
        case 'spearRecall': this.tone(300, 0.2, 'sawtooth', 0.1, 2); break;
        case 'spearCatch': this.tone(900, 0.08, 'square', 0.1); break;
        case 'hit': this.tone(e.source === 'return' ? 220 : 160, 0.12, 'square', 0.2, 0.5); break;
        case 'bellToll': this.tone(110, 2.5, 'sine', 0.5); this.tone(277, 2.0, 'sine', 0.2); break;
        case 'heroHurt': this.tone(90, 0.25, 'sawtooth', 0.3, 0.5); break;
      }
    }
  }
}
