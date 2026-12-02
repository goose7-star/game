// Input tastatură + mouse → InputState (Atlas). Robust la pierderea focusului și la redimensionare.
import { screenDirToWorld, toWorld } from './iso';
import type { InputState, Vec } from './sim/types';

export class InputController {
  private keys = new Set<string>();
  private melee = false;
  private spear = false;
  private dash = false;
  private skill1 = false;
  private skill2 = false;
  /** Poziția cursorului în pixeli CSS relativ la canvas. */
  private mouse: Vec = { x: 0, y: 0 };
  private hasMouse = false;
  leftHeld = false;
  /** Apăsări de taste pe front pentru UI (R, M, 1, 2, Esc...). */
  uiPresses: string[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.reset);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.reset(); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', () => { this.leftHeld = false; });
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.code;
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(k);
    if (k === 'Space') this.dash = true;
    if (k === 'KeyQ') this.skill1 = true;
    if (k === 'KeyE') this.skill2 = true;
    this.uiPresses.push(k);
  };

  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };

  private onPointerDown = (e: PointerEvent) => {
    this.updateMouse(e);
    if (e.button === 0) { this.melee = true; this.leftHeld = true; }
    if (e.button === 2) { this.spear = true; e.preventDefault(); }
    this.canvas.focus?.();
  };

  private onPointerUp = (e: PointerEvent) => { if (e.button === 0) this.leftHeld = false; };

  private onPointerMove = (e: PointerEvent) => this.updateMouse(e);

  private updateMouse(e: PointerEvent) {
    // Recalculăm dreptunghiul canvas-ului la fiecare eveniment: corect și după redimensionare / scroll.
    const r = this.canvas.getBoundingClientRect();
    this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
    this.hasMouse = true;
  }

  /** La pierderea focusului: nicio tastă nu rămâne „blocată”. */
  reset = () => {
    this.keys.clear();
    this.melee = this.spear = this.dash = this.skill1 = this.skill2 = false;
    this.leftHeld = false;
  };

  /**
   * Construiește input-ul cadrului. `screenToIso` transformă pixelii canvas-ului în coordonate izometrice ale scenei
   * (prin camera curentă); cursorul e reconvertit la fiecare cadru, deci rămâne corect când camera se mișcă.
   */
  sample(screenToIso: (px: number, py: number) => Vec, fallbackAim: Vec): InputState {
    const k = this.keys;
    let dx = 0, dy = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) dy -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) dy += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
    const move = screenDirToWorld(dx, dy);
    const aim = this.hasMouse
      ? (() => { const p = screenToIso(this.mouse.x, this.mouse.y); return toWorld(p.x, p.y); })()
      : fallbackAim;
    const out: InputState = {
      move, aim, meleePressed: this.melee, spearPressed: this.spear, dashPressed: this.dash,
      skill1Pressed: this.skill1, skill2Pressed: this.skill2, manual: true,
    };
    this.melee = this.spear = this.dash = this.skill1 = this.skill2 = false;
    return out;
  }

  /** Golește acțiunile pe front (de ex. când jocul e în pauză sau într-un meniu). */
  flushActions() { this.melee = this.spear = this.dash = this.skill1 = this.skill2 = false; }

  /** O tastă de deplasare e ținută acum (pentru preluarea controlului din modurile automate). */
  get movingKeys(): boolean {
    return ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].some(k => this.keys.has(k));
  }

  takeUiPresses(): string[] {
    const p = this.uiPresses;
    this.uiPresses = [];
    return p;
  }
}
