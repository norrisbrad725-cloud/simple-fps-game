import type { WeaponClass } from '../shared/protocol';

type AudioKey =
  | 'gun-ar'
  | 'gun-smg'
  | 'gun-mg'
  | 'gun-sniper'
  | 'hitmarker'
  | 'killmarker'
  | 'reload-general'
  | 'reload-rifle'
  | 'reload-finish'
  | 'footstep-1'
  | 'footstep-2'
  | 'footstep-3'
  | 'footstep-4'
  | 'footstep-5'
  | 'footstep-6';

type PoolMap = Record<AudioKey, HTMLAudioElement[]>;

const sfxPaths: Record<AudioKey, string> = {
  'gun-ar': '/audio/sfx/gun-ar.wav',
  'gun-smg': '/audio/sfx/gun-smg.wav',
  'gun-mg': '/audio/sfx/gun-mg.wav',
  'gun-sniper': '/audio/sfx/gun-sniper.wav',
  hitmarker: '/audio/sfx/hitmarker.wav',
  killmarker: '/audio/sfx/killmarker.wav',
  'reload-general': '/audio/sfx/reload-general.wav',
  'reload-rifle': '/audio/sfx/reload-rifle.wav',
  'reload-finish': '/audio/sfx/reload-finish.wav',
  'footstep-1': '/audio/sfx/footstep-1.wav',
  'footstep-2': '/audio/sfx/footstep-2.wav',
  'footstep-3': '/audio/sfx/footstep-3.wav',
  'footstep-4': '/audio/sfx/footstep-4.wav',
  'footstep-5': '/audio/sfx/footstep-5.wav',
  'footstep-6': '/audio/sfx/footstep-6.wav',
};

const weaponSound: Record<WeaponClass, AudioKey> = {
  ar: 'gun-ar',
  smg: 'gun-smg',
  mg: 'gun-mg',
  sniper: 'gun-sniper',
};

export class AudioManager {
  private pools: PoolMap;
  private cursors = new Map<AudioKey, number>();
  private unlocked = false;
  private leadPlayers: Record<1 | 2, HTMLAudioElement>;
  private footstepIndex = 0;

  constructor() {
    this.pools = this.createPools();
    this.leadPlayers = {
      1: this.createAudio('/audio/lead-player-1.mp4', 0.9),
      2: this.createAudio('/audio/lead-player-2.mp4', 0.9),
    };
    window.addEventListener('pointerdown', () => this.unlock(), { once: true });
    window.addEventListener('keydown', () => this.unlock(), { once: true });
  }

  preload(): void {
    Object.values(this.pools).flat().forEach((audio) => audio.load());
    Object.values(this.leadPlayers).forEach((audio) => audio.load());
  }

  unlock(): void {
    this.unlocked = true;
    this.preload();
  }

  playGunshot(weapon: WeaponClass, distant = false): void {
    const volume = distant ? 0.42 : weapon === 'sniper' ? 0.78 : weapon === 'mg' ? 0.7 : 0.62;
    const rate = weapon === 'smg' ? 1.08 : weapon === 'mg' ? 0.92 : 1;
    this.play(weaponSound[weapon], { volume, playbackRate: rate });
  }

  playHitmarker(killed: boolean): void {
    this.play('hitmarker', { volume: killed ? 0.72 : 0.54, playbackRate: killed ? 0.92 : 1.08 });
    if (killed) {
      window.setTimeout(() => this.play('killmarker', { volume: 0.58, playbackRate: 0.95 }), 38);
    }
  }

  playReload(weapon: WeaponClass): void {
    this.play(weapon === 'smg' ? 'reload-general' : 'reload-rifle', {
      volume: 0.58,
      playbackRate: weapon === 'mg' ? 0.86 : weapon === 'sniper' ? 0.92 : 1,
    });
  }

  playReloadFinish(): void {
    this.play('reload-finish', { volume: 0.42, playbackRate: 0.95 });
  }

  playFootstep(speed: 'walk' | 'sprint' | 'crouch'): void {
    const keys: AudioKey[] = ['footstep-1', 'footstep-2', 'footstep-3', 'footstep-4', 'footstep-5', 'footstep-6'];
    const key = keys[this.footstepIndex % keys.length];
    this.footstepIndex += 1;
    this.play(key, {
      volume: speed === 'crouch' ? 0.18 : speed === 'sprint' ? 0.38 : 0.28,
      playbackRate: speed === 'sprint' ? 1.08 : speed === 'crouch' ? 0.86 : 0.96 + Math.random() * 0.08,
    });
  }

  playLeadCallout(playerNumber: 1 | 2): void {
    if (!this.unlocked) {
      return;
    }
    const audio = this.leadPlayers[playerNumber];
    audio.pause();
    audio.currentTime = 0;
    audio.volume = 0.9;
    void audio.play().catch(() => undefined);
  }

  private createPools(): PoolMap {
    const entries = Object.entries(sfxPaths).map(([key, path]) => {
      const poolSize = key.startsWith('gun-') ? 6 : key.startsWith('footstep') ? 2 : 3;
      return [key, Array.from({ length: poolSize }, () => this.createAudio(path, 0.5))];
    });
    return Object.fromEntries(entries) as PoolMap;
  }

  private createAudio(path: string, volume: number): HTMLAudioElement {
    const audio = new Audio(path);
    audio.preload = 'auto';
    audio.volume = volume;
    return audio;
  }

  private play(key: AudioKey, options: { volume: number; playbackRate?: number }): void {
    if (!this.unlocked) {
      return;
    }
    const pool = this.pools[key];
    const cursor = this.cursors.get(key) ?? 0;
    const audio = pool[cursor % pool.length];
    this.cursors.set(key, cursor + 1);
    audio.pause();
    audio.currentTime = 0;
    audio.volume = options.volume;
    audio.playbackRate = options.playbackRate ?? 1;
    void audio.play().catch(() => undefined);
  }
}
