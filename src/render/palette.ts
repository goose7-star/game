// Paleta „Clopotul de Fier”. Culori rezervate:
//  - CYAN (spear*, hero*) = tot ce ține de jucător: sulița, lanțul, eroul.
//  - ROȘU-VIU (danger*)   = tot ce poate răni eroul: telegraph-uri, proiectile, unde.
//  - AURIU (relic)        = pradă și ferestre de contraatac.
// Mediul (bronz, zidărie, metal topit) rămâne în tonuri calde, mate și mai puțin saturate.
export const PAL = {
  bg: 0x0a0807,
  floor: 0x2b2420,
  floorAlt: 0x332a25,
  floorLine: 0x1b1512,
  soot: 0x120e0c,
  wall: 0x1c1613,
  wallLight: 0x2a211c,
  brick: 0x0f0b09,
  bronze: 0xb8742a,
  bronzeDark: 0x6a4320,
  bronzeHot: 0xffa23a,
  lava: 0xd8661a,
  lavaCore: 0xffb04a,
  chainDeco: 0x5b4a3a,

  hero: 0xc9d6da,
  heroDark: 0x23323b,
  heroAccent: 0x4fe3ff,
  spear: 0xeafcff,
  spearGlow: 0x4fe3ff,
  chain: 0xa9f1ff,

  danger: 0xff1f4b,
  dangerHot: 0xff8aa0,
  dangerDeep: 0x7a0a22,

  ember: 0xffd24a,
  grunt: 0x2c2420,
  gruntCrack: 0xff8a1a,
  riveter: 0x3f3947,
  riveterMetal: 0x8a8294,
  boss: 0x4a3a2f,
  bossMetal: 0x756455,

  relic: 0xffd27a,
  heal: 0xff6a6a,
  counter: 0xffe060,
};

export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
