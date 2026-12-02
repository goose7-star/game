// Sunet procedural (WebAudio), 100% sintetizat. Pornește doar după interacțiunea utilizatorului; se oprește cu M. (Iris)
// Clopotul e reperul sonor: parțiale inarmonice cu bătăi (crăpătura), lung și grav; bătaia bossului e și mai joasă.
import type { GameEvent } from '../sim/types';
import type { World } from '../sim/world';

type Wave = OscillatorType;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private last = new Map<string, number>();
  private voices = 0;
  private jetState = new WeakMap<object, string>();
  /** Multiplicator de volum pentru evenimentul curent (sunetele colegului sunt mai încet). */
  private mul = 1;
  muted = false;
  private readonly level = 0.55;

  unlock() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const c = new AC();
      this.ctx = c;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.2;
      this.master = c.createGain();
      this.master.gain.value = this.muted ? 0 : this.level;
      this.sfxBus = c.createGain();
      this.sfxBus.connect(comp); comp.connect(this.master); this.master.connect(c.destination);
      // Reverb sintetic scurt (ecou de turnătorie): întârziere cu feedback filtrat.
      const dl = c.createDelay(1); dl.delayTime.value = 0.19;
      const fb = c.createGain(); fb.gain.value = 0.38;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
      const wet = c.createGain(); wet.gain.value = 0.28;
      this.sfxBus.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(wet); wet.connect(comp);
      const len = c.sampleRate * 1.5;
      this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.startAmbience();
    } catch { this.ctx = null; }
  }

  toggleMute(): boolean { return this.setMuted(!this.muted); }

  setMuted(m: boolean): boolean {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.level, this.ctx.currentTime, 0.03);
    return this.muted;
  }

  // ---------------------------------------------------------------------------------------- primitive
  private ok(key: string, gap: number): boolean {
    const c = this.ctx; if (!c) return false;
    const t = c.currentTime, l = this.last.get(key) ?? -9;
    if (t - l < gap || this.voices > 36) return false;
    this.last.set(key, t); return true;
  }

  private env(g: GainNode, t0: number, vol: number, atk: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  private tone(freq: number, dur: number, type: Wave = 'sine', vol = 0.25, slideTo = 0, delay = 0, atk = 0.004, out?: AudioNode) {
    const c = this.ctx, bus = out ?? this.sfxBus;
    if (!c || !bus) return;
    const t0 = c.currentTime + delay;
    vol *= this.mul;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    this.env(g, t0, vol, atk, dur);
    o.connect(g); g.connect(bus);
    this.voices++; o.onended = () => { this.voices--; };
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, vol: number, ftype: BiquadFilterType, f0: number, f1 = 0, q = 1, delay = 0, atk = 0.002) {
    const c = this.ctx, bus = this.sfxBus;
    if (!c || !bus || !this.noiseBuf) return;
    const t0 = c.currentTime + delay;
    vol *= this.mul;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = ftype; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    if (f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = c.createGain(); this.env(g, t0, vol, atk, dur);
    s.connect(f); f.connect(g); g.connect(bus);
    this.voices++; s.onended = () => { this.voices--; };
    s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }

  /** Clopot: parțiale inarmonice (hum, prime, terță mică, chintă, nominal…) cu perechi ușor dezacordate = bătăi de crăpătură. */
  private bell(base: number, dur: number, vol: number, crack = true) {
    const c = this.ctx; if (!c) return;
    const parts: [number, number, number][] = [[0.5, 1.0, 1.0], [1, 0.9, 0.85], [1.19, 0.6, 0.6], [1.5, 0.45, 0.5], [2, 0.5, 0.42], [2.52, 0.3, 0.3], [2.66, 0.28, 0.26], [3.01, 0.2, 0.2], [4.07, 0.14, 0.12]];
    for (const [r, a, d] of parts) {
      this.tone(base * r, dur * d, 'sine', vol * a * 0.42, 0, 0, 0.003);
      if (crack) this.tone(base * r * 1.006 + 1.3, dur * d * 0.9, 'sine', vol * a * 0.3, 0, 0, 0.003); // bătaie
    }
    this.noise(0.12, vol * 0.7, 'bandpass', base * 5, base * 2, 3);       // lovitura ciocanului
    if (crack) this.noise(dur * 0.35, vol * 0.2, 'bandpass', base * 7, base * 6, 14, 0.05); // zornăit de crăpătură
  }

  private startAmbience() {
    const c = this.ctx, bus = this.sfxBus; if (!c || !bus || !this.noiseBuf) return;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 260;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.13;
    const lg = c.createGain(); lg.gain.value = 90;
    lfo.connect(lg); lg.connect(f.frequency);
    const g = c.createGain(); g.gain.value = 0.07;
    const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 55;
    const hg = c.createGain(); hg.gain.value = 0.05;
    s.connect(f); f.connect(g); g.connect(bus); hum.connect(hg); hg.connect(bus);
    s.start(); hum.start(); lfo.start();
  }

  // ------------------------------------------------------------------------------------ API public
  /** Sunete de interfață și momente fără eveniment din simulare. */
  play(name: 'click' | 'start' | 'choose' | 'victory' | 'defeat') {
    if (!this.ctx) return;
    this.mul = 1;
    switch (name) {
      case 'click': this.tone(520, 0.06, 'triangle', 0.12, 360); break;
      case 'start': this.bell(98, 4.5, 0.55); break;
      case 'choose': this.tone(1320, 0.5, 'triangle', 0.14, 0, 0); this.tone(660, 0.9, 'sine', 0.16); this.noise(0.12, 0.2, 'highpass', 3000); break;
      case 'victory': [196, 247, 294, 392].forEach((f, i) => { this.tone(f, 1.6, 'triangle', 0.12, 0, i * 0.18); this.tone(f * 2, 1.2, 'sine', 0.06, 0, i * 0.18); }); this.bell(147, 5, 0.4); break;
      case 'defeat': this.bell(82, 5.5, 0.5); this.tone(70, 2.5, 'sawtooth', 0.12, 40, 0.1); break;
    }
  }

  handle(events: GameEvent[], w: World) {
    if (!this.ctx) return;
    const lid = (w as unknown as { localPid?: string }).localPid ?? w.players[0]?.id;
    const heroEv = new Set(['spearThrow', 'spearRecall', 'spearCatch', 'spearEmbed', 'dash', 'melee', 'hook', 'hookRelease', 'emberDrop', 'bolt', 'sealPlace']);
    for (const hz of w.hazards) {
      if (hz.kind !== 'firejet') continue;
      const was = this.jetState.get(hz);
      if (hz.state === 'warn' && was !== 'warn' && this.ok('jetwarn', 0.15)) { this.tone(180, 0.9, 'sawtooth', 0.07, 520, 0, 0.3); this.noise(0.9, 0.08, 'bandpass', 400, 1800, 2, 0, 0.4); }
      this.jetState.set(hz, hz.state);
    }
    for (const e of events) {
      this.mul = heroEv.has(e.type) && e.pid !== undefined && e.pid !== lid ? 0.35 : 1;
      switch (e.type) {
        case 'spearThrow':
          this.noise(0.22, 0.3, 'bandpass', 500, 2600, 1.4); this.tone(900, 0.14, 'triangle', 0.1, 1800); this.tone(200, 0.1, 'sine', 0.2, 90);
          break;
        case 'spearRecall':
          // Zornăit de lanț care se strânge: rafale de zgomot cu ritm accelerat + clinchet metalic.
          for (let i = 0; i < 9; i++) {
            const d = i * (0.05 - i * 0.003);
            this.noise(0.03, 0.2, 'highpass', 3500 + (i % 3) * 800, 0, 1, d);
            if (i % 2 === 0) this.tone(1800 + i * 90, 0.05, 'square', 0.04, 0, d);
          }
          this.noise(0.3, 0.14, 'bandpass', 2500, 900, 2);
          break;
        case 'spearCatch': this.tone(110, 0.12, 'sine', 0.3, 60); this.noise(0.05, 0.3, 'bandpass', 2500, 0, 3); this.tone(1500, 0.18, 'triangle', 0.1); break;
        case 'spearEmbed':
          if (e.surface === 'bell') { this.bell(130, 3.2, 0.5); }
          else if (e.surface === 'wall') { this.noise(0.08, 0.3, 'bandpass', 1800, 900, 4); this.tone(700, 0.25, 'square', 0.06, 500); this.tone(90, 0.1, 'sine', 0.3, 50); }
          else { this.tone(120, 0.1, 'sine', 0.32, 55); this.noise(0.06, 0.25, 'lowpass', 1800, 400); this.tone(1100, 0.14, 'triangle', 0.08, 800, 0.02); }
          break;
        case 'hit': {
          if (!this.ok('hit' + e.source, 0.025)) break;
          if (e.source === 'return') {
            // Returul: mai „sonor” — bubuitură, pocnet și rezonanță metalică.
            this.tone(130, 0.22, 'sine', 0.5, 42); this.noise(0.1, 0.45, 'bandpass', 2200, 700, 1.2);
            this.tone(880, 0.35, 'triangle', 0.14, 0, 0.005); this.tone(1330, 0.3, 'sine', 0.1, 0, 0.005); this.tone(220, 0.15, 'sawtooth', 0.1, 120);
          } else if (e.source === 'throw') { this.noise(0.07, 0.3, 'bandpass', 1500, 600, 1.5); this.tone(180, 0.1, 'square', 0.12, 90); }
          else if (e.source === 'ember') { this.noise(0.1, 0.1, 'highpass', 4000); }
          else if (e.source === 'bolt') { this.noise(0.08, 0.25, 'highpass', 4000); this.tone(700, 0.1, 'square', 0.08, 200); }
          else if (e.source === 'seal' || e.source === 'fire') { this.noise(0.06, 0.12, 'bandpass', 1500, 700); }
          else if (e.source === 'melee') { this.noise(0.06, 0.3, 'lowpass', 2600, 500); this.tone(150, 0.09, 'square', 0.14, 70); }
          else { this.noise(0.08, 0.25, 'lowpass', 2000, 400); this.tone(120, 0.1, 'square', 0.1, 60); }
          break;
        }
        case 'hookTear': this.noise(0.3, 0.4, 'bandpass', 3000, 400, 1.5); this.tone(60, 0.4, 'sawtooth', 0.3, 30); this.tone(1200, 0.3, 'square', 0.1, 300); break;
        case 'immune': if (this.ok('immune', 0.08)) { this.tone(1500, 0.12, 'triangle', 0.1, 1200); this.noise(0.03, 0.1, 'highpass', 5000); } break;
        case 'melee':
          this.noise(e.finisher ? 0.2 : 0.1, e.finisher ? 0.28 : 0.2, 'bandpass', 1800 - (e.combo ?? 0) * 300, 600, 1);
          if (e.finisher) this.tone(110, 0.2, 'sine', 0.2, 60);
          break;
        case 'dash': this.noise(0.2, 0.28, 'bandpass', 3500, 600, 0.8); this.tone(300, 0.15, 'sine', 0.06, 700); break;
        case 'heroHurt': this.tone(110, 0.35, 'sawtooth', 0.32, 45); this.noise(0.16, 0.4, 'lowpass', 1800, 300); this.tone(60, 0.3, 'sine', 0.35, 35); break;
        case 'kill':
          if (e.kind === 'boss') { this.bell(65, 6, 0.55); this.noise(1.2, 0.4, 'lowpass', 1400, 80); this.tone(50, 1.6, 'sawtooth', 0.25, 22); }
          else if (this.ok('kill', 0.04)) { this.noise(0.28, 0.3, 'lowpass', 1600, 150); this.tone(240, 0.22, 'sawtooth', 0.12, 70); if (e.kind === 'riveter') this.tone(1100, 0.2, 'triangle', 0.08, 500); }
          break;
        case 'telegraph':
          if (!this.ok('tg' + e.kind, 0.12)) break;
          if (e.kind === 'line') { // încărcarea Nituitorului: geamăt ascuțit ascendent
            this.tone(300, 0.6, 'sawtooth', 0.09, 1500, 0, 0.1); this.tone(600, 0.6, 'square', 0.04, 3000, 0, 0.2);
          } else if (e.kind === 'rect') { // ciocanul se ridică: scârțâit de lanțuri și fier
            this.tone(70, 0.9, 'sawtooth', 0.2, 170, 0, 0.3); this.noise(0.9, 0.18, 'bandpass', 400, 1600, 3, 0, 0.3);
            for (let i = 0; i < 6; i++) this.noise(0.04, 0.12, 'highpass', 3500, 0, 1, 0.1 + i * 0.13);
          } else if (e.kind === 'ring') { this.tone(48, 1.2, 'sine', 0.4, 90, 0, 0.5); this.noise(1.0, 0.12, 'lowpass', 200, 500, 1, 0, 0.5); }
          else { this.noise(0.4, 0.14, 'bandpass', 800, 2400, 2, 0, 0.2); this.tone(200, 0.4, 'sawtooth', 0.06, 400, 0, 0.2); }
          break;
        case 'rivetFire': this.noise(0.07, 0.45, 'bandpass', 2600, 1200, 2); this.tone(520, 0.12, 'square', 0.18, 140); this.tone(2400, 0.05, 'triangle', 0.1); break;
        case 'bossSlam':
          this.tone(80, 0.9, 'sine', 0.7, 26); this.noise(0.6, 0.6, 'lowpass', 2500, 120); this.bell(110, 1.6, 0.25, false);
          this.noise(0.3, 0.3, 'bandpass', 1800, 500, 2); this.noise(1.0, 0.18, 'lowpass', 300, 60, 1, 0.15);
          break;
        case 'bellToll': this.bell(e.strong ? 87 : 130, e.strong ? 6.5 : 4.2, e.strong ? 0.75 : 0.5); if (e.strong) this.tone(40, 2.5, 'sine', 0.5, 30); break;
        case 'spawn': if (this.ok('spawn', 0.06)) { this.noise(0.35, 0.16, 'lowpass', 300, 1500, 1); this.tone(70, 0.3, 'sine', 0.2, 140); } break;
        case 'pickup':
          if (e.kind === 'relic') [523, 659, 784, 1047].forEach((f, i) => { this.tone(f, 0.8, 'triangle', 0.14, 0, i * 0.07); this.tone(f * 2.01, 0.6, 'sine', 0.05, 0, i * 0.07); });
          else { this.tone(700, 0.12, 'triangle', 0.14); this.tone(1050, 0.2, 'triangle', 0.14, 0, 0.08); }
          break;
        case 'drop': if (e.kind === 'relic') { this.tone(1568, 1.2, 'sine', 0.1); this.tone(2093, 1.0, 'sine', 0.06, 0, 0.1); this.noise(0.8, 0.1, 'highpass', 5000, 8000, 1, 0, 0.3); } else this.tone(900, 0.1, 'sine', 0.08); break;
        case 'hook': this.noise(0.05, 0.3, 'bandpass', 2500, 0, 4); this.tone(1300, 0.18, 'sawtooth', 0.12, 500); this.tone(160, 0.12, 'square', 0.15, 80); break;
        case 'hookRelease': this.tone(400, 0.1, 'square', 0.1, 150); this.noise(0.08, 0.2, 'highpass', 3000); break;
        case 'emberDrop': if (this.ok('ember', 0.12)) this.noise(0.12, 0.06, 'highpass', 3500 + Math.random() * 2000); break;
        case 'bolt': {
          // Trăsnet: pocnet de zgomot, crăpătură ascuțită descendentă și bâzâit de arc electric (mai subțire la sărituri).
          this.noise(0.09, e.chain ? 0.3 : 0.45, 'highpass', 2500, 7000, 0.8);
          this.tone(2200, 0.16, 'sawtooth', 0.12, 260); this.tone(110, 0.25, 'sawtooth', 0.14, 50);
          for (let i = 0; i < 5; i++) this.tone(1500 + ((i * 731) % 1200), 0.04, 'square', 0.05, 0, 0.02 + i * 0.03);
          this.noise(0.4, 0.12, 'bandpass', 3000, 800, 4, 0.05);
          break;
        }
        case 'sealPlace': this.noise(0.5, 0.25, 'bandpass', 300, 1800, 1.5, 0, 0.1); this.tone(180, 0.5, 'triangle', 0.16, 420); this.tone(660, 0.6, 'sine', 0.08, 0, 0.1); this.noise(0.15, 0.2, 'lowpass', 1200, 300); break;
        case 'sealExpire': this.noise(0.4, 0.14, 'highpass', 3000, 1500); this.tone(300, 0.3, 'sine', 0.06, 100); break;
        case 'sealExplode':
          this.tone(90, 0.7, 'sine', 0.6, 28); this.noise(0.5, 0.55, 'lowpass', 2800, 150); this.noise(0.2, 0.3, 'bandpass', 1800, 600, 1);
          this.tone(300, 0.4, 'sawtooth', 0.12, 60); break;
        case 'ignite': this.noise(0.3, 0.2, 'bandpass', 500, 2200, 1.2); this.tone(220, 0.25, 'sawtooth', 0.08, 500); break;
        case 'gateOpen':
          for (let i = 0; i < 10; i++) this.noise(0.04, 0.2, 'highpass', 3000 + (i % 3) * 600, 0, 1, i * 0.07);
          this.tone(60, 1.2, 'sawtooth', 0.15, 110, 0, 0.2); this.bell(196, 2.4, 0.3, false); this.tone(784, 1.0, 'triangle', 0.1, 0, 0.5);
          break;
        case 'roomEnter': this.tone(55, 1.6, 'sine', 0.3, 40); this.noise(1.0, 0.1, 'lowpass', 400, 120, 1, 0, 0.3); this.bell(110, 2.5, 0.2, false); break;
        case 'bellCrack':
          // Momentul sonor mare: bubuitură, crăpătură de metal, clopot dezacordat și surpare.
          this.tone(34, 2.8, 'sine', 0.8, 22); this.tone(52, 1.6, 'sawtooth', 0.3, 24);
          this.noise(0.16, 0.9, 'bandpass', 3500, 900, 1);
          this.bell(78, 7.5, 0.8); this.bell(73.5, 6, 0.5);
          for (let i = 0; i < 12; i++) this.noise(0.05, 0.3, 'bandpass', 2000 + (i * 977) % 3500, 600, 5, 0.1 + i * 0.07);
          this.noise(1.8, 0.4, 'lowpass', 1600, 60, 1, 0.15);
          break;
        case 'revive': [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.9, 'triangle', 0.13, 0, i * 0.09)); this.tone(98, 0.6, 'sine', 0.25, 0); break;
        case 'fireJet': if (this.ok('jet', 0.1)) { this.noise(1.0, 0.3, 'bandpass', 500, 1400, 0.8, 0, 0.05); this.tone(70, 1.0, 'sawtooth', 0.12, 45); } break;
        case 'shardImpact': if (this.ok('shard', 0.05)) { this.tone(70, 0.4, 'sine', 0.45, 30); this.noise(0.35, 0.4, 'lowpass', 3000, 300); for (let i = 0; i < 4; i++) this.tone(1800 + i * 400, 0.1, 'triangle', 0.05, 900, 0.03 * i); } break;
        case 'runeChosen': this.play('choose'); this.tone(1568, 0.8, 'sine', 0.08, 0, 0.1); break;
        case 'modeChanged': this.tone(e.takeover ? 880 : 620, 0.12, 'triangle', 0.1, e.takeover ? 1200 : 440); break;
        case 'modChosen': this.play('choose'); break;
        case 'phase':
          if (e.phase === 'victory') this.play('victory');
          else if (e.phase === 'defeat') this.play('defeat');
          else if (e.phase === 'bossIntro') { /* bătaia de trezire vine ca bellToll(strong) */ }
          break;
        default: break;
      }
    }
    this.mul = 1;
  }
}
