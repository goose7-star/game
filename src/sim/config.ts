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
    accel: 2400,
    dashSpeed: 900,
    dashTime: 0.17,
    dashInvuln: 0.26,
    dashCd: 0.95,
    hurtInvuln: 0.55,
    melee: { cd: 0.32, swing: 0.16, range: 92, arcDeg: 115, damage: 14, damageNoSpear: 8, knock: 220 },
  },
  spear: {
    radius: 12,
    throwSpeed: 1150,
    minRange: 140,
    maxRange: 480,
    throwDamage: 10,
    returnSpeed: 1250,
    returnDamage: 26,
    catchRadius: 30,
    pickupRadius: 34,
    knock: 260,
  },
  mods: {
    hook: { releaseDist: 58, stun: 1.0, dragSlow: 0.75 },
    ember: { spacing: 18, radius: 26, life: 2.2, tickDamage: 7, tickCd: 0.25 },
  },
  hitstop: { light: 0.035, heavy: 0.07 },
} as const;
