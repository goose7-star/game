// Toate cifrele de tuning într-un singur loc, ca playtestul să se poată ajusta fără a atinge logica.

export const CFG = {
  arena: {
    radius: 540,
    bellRadius: 78,
    heroSpawn: { x: 290, y: 290 },
  },
  hero: {
    radius: 16,
    maxHp: 100,
    speed: 245,
    /** Accelerație spre viteza dorită și frânare separată (mai mare = oprire fermă, fără „patinaj”). */
    accel: 2300,
    decel: 3200,
    dashSpeed: 900,
    dashTime: 0.17,
    dashInvuln: 0.26,
    dashCd: 0.9,
    /** Viteza păstrată la finalul eschivei (fracțiune din speed) — ieșire fluidă, nu oprire bruscă. */
    dashExit: 1.0,
    hurtInvuln: 0.55,
    /** Buffer de input (s): apăsări cu puțin înainte de finalul cooldown-ului se execută imediat după. */
    buffer: { melee: 0.18, dash: 0.16 },
    melee: {
      /** Cooldown după fiecare pas al combo-ului; ultimul pas (finalul) e mai lent. */
      cd: [0.24, 0.24, 0.46],
      comboWindow: 0.42,
      swing: 0.15,
      /** Pașii 1–2; lovitura finală folosește finisherRange / finisherArcDeg (mătură largă). */
      range: 88,
      arcDeg: 110,
      finisherRange: 104,
      finisherArcDeg: 165,
      damage: [11, 11, 18],
      damageNoSpear: [6, 6, 10],
      knock: [150, 150, 380],
      /** Mic pas înainte la fiecare lovitură (impuls de viteză). */
      lunge: [120, 120, 220],
      /** Încetinirea deplasării cât durează balansul. */
      swingSlow: 0.55,
    },
  },
  spear: {
    radius: 12,
    throwSpeed: 1150,
    minRange: 140,
    maxRange: 480,
    throwDamage: 10,
    returnSpeed: 1250,
    /** Returul e plata repoziționării: ~2.4× aruncarea, lovitură „grea” și hitbox mai lat. */
    returnDamage: 24,
    returnRadius: 18,
    catchRadius: 30,
    pickupRadius: 34,
    knock: 260,
  },
  mods: {
    /** Cârlig despicat: ținta ușoară e trasă și eliberată amețită; ținta grea e „sfâșiată” (daune bonus). */
    hook: { releaseDist: 58, stun: 1.2, dragSlow: 0.75, heavyTearDamage: 12 },
    /** Jar pe lanț: dâră pe traseul returului; ~24 daune/s inamicilor din ea, nu rănește eroul. */
    ember: { spacing: 18, radius: 26, life: 2.0, tickDamage: 6, tickCd: 0.25 },
  },
  skills: {
    /** Fulger (Q): ținta = inamicul cel mai apropiat de cursor, în `range` de la erou. */
    bolt: {
      range: 380, damage: 22, cd: 3.5, knock: 120, chainRange: 180, chainMul: 0.7, jumps: 1, jumpsAltar: 2,
      /** Suprasarcină: a `stacks`-a lovitură pe aceeași țintă face daune ×burstMul; încărcăturile expiră după `window` s fără Fulger. */
      overcharge: { stacks: 3, burstMul: 3, window: 8 },
    },
    /** Sigiliu de jar (E). */
    seal: {
      range: 320, radius: 70, duration: 4, cd: 8, tickDamage: 7, tickCd: 0.4,
      explodeRadius: 110, explodeDamage: 40, explodeKnock: 380,
      /** Sinergie: inamic tras de Cârlig prin sigiliu. */
      igniteDamage: 10, burnTime: 2.5, burnTick: 4, burnTickCd: 0.5, igniteCd: 3,
      /** Cât timp în plus (s, total) rămâne amețit un inamic eliberat în sigiliu. */
      stunHoldMax: 1.0,
      /** Jar pe lanț: fiecare picătură de dâră din sigiliu îl prelungește (s), până la un maxim total. */
      emberExtend: 0.05, emberExtendMax: 1.0,
      /** Vatră vie: prima tragere reușită în sigiliu îl prelungește (s), o dată pe sigiliu. */
      hearthExtend: 2,
      /** Legătura sigiliului (binding_pull): pulsul încetinește inamicii din cerc. */
      bindSlow: 0.5, bindSlowT: 2,
    },
    /** Nova de gheață: inel din erou; frozen_core îngheață (amețește) inamicii apropiați; polar_wave dublează raza. */
    nova: { radius: 180, damage: 18, cd: 7, speed: 900, slow: 0.5, slowT: 2, frozenRadius: 90, freezeT: 1.5, polarMul: 2 },
    /** Furtuna celor Trei Fulgere. */
    storm: {
      cd: 9, range: 360, triRadius: 110, delay: 1.1, edgeT: 0.12, arcWidth: 22, damage: 26,
      centerRadius: 70, centerDamage: 34, tipMargin: 30, eyeDelay: 0.25,
      frontRange: 220, frontDamage: 18, rodMargin: 24,
    },
    /** Efectele echipamentului legate de suliță. */
    gear: {
      /** Suliță aprinsă: daune de foc în plus pe fiecare țintă lovită pe restul returului + ardere. */
      emberReturnDamage: 8, emberReturnBurn: 2.0,
    },
  },
  hitstop: { light: 0.035, heavy: 0.07, finisher: 0.06 },
} as const;
