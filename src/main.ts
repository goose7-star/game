import Phaser from 'phaser';
import { GameScene } from './render/GameScene';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#0d0b0a',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  render: { antialias: true },
  disableContextMenu: true,
  banner: false,
  scene: [GameScene],
});
