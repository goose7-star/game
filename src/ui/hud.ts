// Interfață DOM peste canvas: ecran de start, HUD, alegerea modificării, ecrane de final. (Iris)
import type { GameEvent, ModId } from '../sim/types';
import type { World } from '../sim/world';

export interface HudCallbacks {
  onStart: () => void;
  onRestart: () => void;
  onChooseMod: (m: ModId) => void;
  onToggleMute: () => boolean | void;
}

export class Hud {
  private root: HTMLElement;
  private screen: HTMLElement;
  private bar: HTMLElement;
  private msg: HTMLElement;
  private msgT = 0;
  private lastPhase = '';

  constructor(private cb: HudCallbacks) {
    this.root = document.getElementById('ui')!;
    this.root.innerHTML = `
      <div id="hud-bar"></div>
      <div id="hud-msg"></div>
      <div id="screen"></div>`;
    this.screen = this.root.querySelector('#screen')!;
    this.bar = this.root.querySelector('#hud-bar')!;
    this.msg = this.root.querySelector('#hud-msg')!;
  }

  showStart() {
    this.screen.innerHTML = `<div class="panel"><h1>Clopotul de Fier</h1><p>WASD mișcare · Clic stânga lovitură · Clic dreapta aruncă / recheamă sulița · Space eschivă</p><button id="b-start">Intră în turnătorie</button></div>`;
    this.screen.style.display = 'flex';
    this.screen.querySelector('#b-start')!.addEventListener('click', () => this.cb.onStart());
  }

  showPlaying() { this.screen.style.display = 'none'; this.screen.innerHTML = ''; this.lastPhase = ''; }

  setMuted(_m: boolean) { /* afișat în bară la update */ }

  confirmRestart() { return true; }

  update(w: World, events: GameEvent[]) {
    for (const e of events) if (e.type === 'message') { this.msg.textContent = e.text; this.msgT = e.duration; }
    this.msgT -= 1 / 60;
    this.msg.style.opacity = this.msgT > 0 ? '1' : '0';
    const h = w.hero;
    this.bar.textContent = `Viață ${Math.ceil(h.hp)}/${h.maxHp} · Eschivă ${h.dashCd > 0 ? h.dashCd.toFixed(1) + 's' : 'gata'} · Sulița: ${w.spear.state} · Faza: ${w.phase}`;
    const key = w.choosingMod ? 'choose' : w.phase;
    if (key !== this.lastPhase) {
      this.lastPhase = key;
      if (w.choosingMod) {
        this.screen.style.display = 'flex';
        this.screen.innerHTML = `<div class="panel"><h2>Alege modificarea rechemării</h2>
          <button id="m1">1 · Cârlig despicat</button><button id="m2">2 · Jar pe lanț</button></div>`;
        this.screen.querySelector('#m1')!.addEventListener('click', () => this.cb.onChooseMod('split_hook'));
        this.screen.querySelector('#m2')!.addEventListener('click', () => this.cb.onChooseMod('ember_chain'));
      } else if (w.phase === 'victory' || w.phase === 'defeat') {
        this.screen.style.display = 'flex';
        this.screen.innerHTML = `<div class="panel"><h2>${w.phase === 'victory' ? 'Victorie' : 'Înfrângere'}</h2><button id="b-r">Joacă din nou (R)</button></div>`;
        this.screen.querySelector('#b-r')!.addEventListener('click', () => this.cb.onRestart());
      } else {
        this.screen.style.display = 'none';
      }
    }
  }
}
