// Paleta „Clopotul de Fier”. Culori rezervate:
//  - CYAN (spear*, hero*) = tot ce ține de jucător: sulița, lanțul, eroul.
//  - ROȘU-VIU (danger*)   = tot ce poate răni eroul: telegraph-uri, proiectile, unde.
//  - AURIU (relic)        = pradă și ferestre de contraatac.
// Mediul (bronz, zidărie, metal topit) rămâne în tonuri calde, mate și mai puțin saturate.
export const PAL = {
  bg: 0x0a0807,
  floor: 0x3a302a,
  floorAlt: 0x463a33,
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

  // Etapa 2. Gheață (Nova), Furtună (violet-electric al jucătorului), Ecou (alb-sidefiu cu contur roșu), Criptă (rece).
  ice: 0x8fe8ff,
  iceDeep: 0x2a6d92,
  iceWhite: 0xe6fbff,
  storm: 0xb26bff,
  stormHot: 0xe3c6ff,
  stormDeep: 0x4a1f8a,
  echo: 0xeef3ff,
  echoDeep: 0x8a96c8,
  cryptFloor: 0x2b2e40,
  cryptFloorAlt: 0x353950,
  cryptLine: 0x131521,
  cryptWall: 0x1d2030,
  cryptWallLight: 0x333852,
  cryptSoot: 0x0b0c14,
  bone: 0xd9d3bd,
  boneDark: 0x8f8a78,
  candle: 0xa6ff9c,
  candleDeep: 0x2f8a46,
  hotSector: 0xff6a1a,

  relic: 0xffd27a,
  heal: 0xff6a6a,
  counter: 0xffe060,
};

export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
