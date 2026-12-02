// Catalogul unic al magiilor și efectelor (Atlas). O singură definiție per efect, citită de simulare,
// de interfață (atelier, refugiu, HUD) și de automatizare. Textele sunt în română și descriu
// declanșatorul și rezultatul într-o propoziție.
import type { EffectId, GearEffectId, SkillId } from '../types';

export interface SkillDef {
  id: SkillId;
  name: string;
  element: 'electric' | 'foc' | 'gheață';
  /** Ce face, într-o propoziție. */
  desc: string;
  /** Cum se deblochează. */
  unlock: string;
  evolutions: [EffectId, EffectId];
}

export const SKILLS: Record<SkillId, SkillDef> = {
  bolt: {
    id: 'bolt', name: 'Fulger', element: 'electric',
    desc: 'Lovește instantaneu inamicul cel mai apropiat de cursor.',
    unlock: 'Cunoscută de la început.',
    evolutions: ['chain_bolt', 'overcharge'],
  },
  seal: {
    id: 'seal', name: 'Sigiliu de jar', element: 'foc',
    desc: 'Plasează la cursor o zonă de foc care arde inamicii din ea.',
    unlock: 'Cunoscută de la început.',
    evolutions: ['explosive_seal', 'living_hearth'],
  },
  nova: {
    id: 'nova', name: 'Nova de gheață', element: 'gheață',
    desc: 'Eliberează din erou un val de frig care rănește și încetinește inamicii din jur.',
    unlock: 'Se deblochează după prima victorie împotriva Turnătorului.',
    evolutions: ['frozen_core', 'polar_wave'],
  },
  storm: {
    id: 'storm', name: 'Furtuna celor Trei Fulgere', element: 'electric',
    desc: 'Plantează trei paratrăsnete în triunghi la cursor; după o scurtă întârziere, fulgerul închide triunghiul și lovește tot ce e pe laturi. Dacă sulița ta e înfiptă în interior, devine al patrulea conductor și lovește centrul.',
    unlock: 'Se descoperă în Cripta Ecourilor, în camera celor trei conductoare.',
    evolutions: ['storm_eye', 'storm_front'],
  },
};

export interface EffectDef {
  id: EffectId;
  skill: SkillId;
  name: string;
  /** Declanșator + rezultat, într-o propoziție (inclusiv limita, dacă există). */
  desc: string;
}

export const EFFECTS: Record<EffectId, EffectDef> = {
  chain_bolt: { id: 'chain_bolt', skill: 'bolt', name: 'Fulger în lanț', desc: 'După ce lovește ținta, Fulgerul sare la cel mai apropiat alt inamic cu 70% din daune.' },
  overcharge: { id: 'overcharge', skill: 'bolt', name: 'Suprasarcină', desc: 'Fiecare Fulger pe aceeași țintă adaugă o încărcătură; la a treia, descărcarea face daune triple și consumă încărcăturile (încărcăturile expiră după 8 s fără Fulger).' },
  explosive_seal: { id: 'explosive_seal', skill: 'seal', name: 'Jar exploziv', desc: 'Când Sigiliul expiră, detonează și rănește tot ce e în jurul lui.' },
  living_hearth: { id: 'living_hearth', skill: 'seal', name: 'Vatră vie', desc: 'Prima tragere reușită a unui inamic în Sigiliu prelungește Sigiliul cu 2 s (o singură dată pe Sigiliu).' },
  frozen_core: { id: 'frozen_core', skill: 'nova', name: 'Miez înghețat', desc: 'Inamicii aflați aproape de erou când pornește Nova sunt înghețați 1,5 s în loc să fie doar încetiniți.' },
  polar_wave: { id: 'polar_wave', skill: 'nova', name: 'Undă polară', desc: 'Inelul de gheață se propagă de două ori mai departe și prinde inamicii de la marginea luptei.' },
  storm_eye: { id: 'storm_eye', skill: 'storm', name: 'Ochiul furtunii', desc: 'Când sulița activează centrul, lovitura centrală primește o a doua descărcare scurtă.' },
  storm_front: { id: 'storm_front', skill: 'storm', name: 'Front de furtună', desc: 'După închiderea triunghiului, fiecare paratrăsnet trimite un arc spre un inamic apropiat din exterior.' },
};

export const GEAR_EFFECTS: Record<GearEffectId, { name: string; desc: string }> = {
  ember_return: { name: 'Suliță aprinsă', desc: 'Dacă sulița rechemată traversează Sigiliul de jar, se aprinde și arde țintele lovite pe restul returului.' },
  charged_return: { name: 'Retur încărcat', desc: 'Dacă returul lovește doi inamici diferiți, următorul Fulger primește un salt suplimentar.' },
  binding_pull: { name: 'Legătura sigiliului', desc: 'Primul inamic ușor tras într-un Sigiliu activ declanșează un puls care încetinește inamicii din cerc.' },
  lightning_tip: { name: 'Vârf de paratrăsnet', desc: 'Sulița înfiptă activează centrul Furtunii chiar și la marginea triunghiului.' },
};

/** Numele scurte ale efectelor (compatibil cu vechiul RUNE_NAMES). */
export const EFFECT_NAMES = Object.fromEntries(Object.values(EFFECTS).map(e => [e.id, e.name])) as Record<EffectId, string>;
