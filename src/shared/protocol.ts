export type WeaponClass = 'ar' | 'smg' | 'mg' | 'sniper';

export type TacticalMod = 'quick_hands' | 'lightweight' | 'armor_plate';

export interface Loadout {
  weapon: WeaponClass;
  tactical: TacticalMod;
}

export interface PlayerProfile {
  name: string;
  suitColor: string;
  accentColor: string;
  loadout: Loadout;
}

export interface LobbyPlayer {
  id: string;
  profile: PlayerProfile;
  ready: boolean;
  host: boolean;
  playerNumber: number;
}

export interface LobbyState {
  code: string;
  hostId: string;
  players: LobbyPlayer[];
  maxPlayers: number;
  state: 'lobby' | 'match' | 'ended';
}

export interface ScoreEntry {
  playerId: string;
  name: string;
  kills: number;
  deaths: number;
  playerNumber: number;
}

export interface PlayerSnapshot {
  id: string;
  profile: PlayerProfile;
  playerNumber: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  alive: boolean;
  respawnAt: number;
  ammo: number;
  reserve: number;
  reloading: boolean;
  ads: boolean;
  kills: number;
  deaths: number;
}

export interface MatchSnapshot {
  type: 'snapshot';
  serverTime: number;
  selfId: string;
  roomCode: string;
  timeRemaining: number;
  players: PlayerSnapshot[];
  scoreboard: ScoreEntry[];
}

export type CombatEvent =
  | {
      type: 'combat_event';
      kind: 'shot';
      shooterId: string;
      targetId?: string;
      weapon: WeaponClass;
      damage: number;
      killed: boolean;
      from: [number, number, number];
      to: [number, number, number];
      message: string;
    }
  | {
      type: 'combat_event';
      kind: 'respawn';
      playerId: string;
      message: string;
    };

export interface InputPayload {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  crouch: boolean;
  yaw: number;
  pitch: number;
  ads: boolean;
}

export type ClientMessage =
  | { type: 'create_lobby'; profile: PlayerProfile }
  | { type: 'join_lobby'; code: string; profile: PlayerProfile }
  | { type: 'update_profile'; profile: PlayerProfile }
  | { type: 'ready'; ready: boolean }
  | { type: 'start_match' }
  | { type: 'input'; input: InputPayload }
  | { type: 'fire'; sequence: number }
  | { type: 'reload' }
  | { type: 'leave_lobby' };

export type ServerMessage =
  | { type: 'lobby_created'; code: string; playerId: string }
  | { type: 'lobby_state'; lobby: LobbyState; selfId: string }
  | { type: 'join_error'; message: string }
  | { type: 'match_start'; roomCode: string; selfId: string; startsAt: number; endsAt: number }
  | MatchSnapshot
  | CombatEvent
  | { type: 'match_end'; roomCode: string; winnerId?: string; scoreboard: ScoreEntry[] }
  | { type: 'server_error'; message: string };

export interface WeaponDefinition {
  id: WeaponClass;
  label: string;
  shortLabel: string;
  damage: number;
  fireDelayMs: number;
  range: number;
  spread: number;
  magSize: number;
  reserveMags: number;
  reloadMs: number;
  moveMultiplier: number;
  adsFov: number;
  recoil: number;
}

export interface TacticalDefinition {
  id: TacticalMod;
  label: string;
  description: string;
}

export const matchConfig = {
  maxPlayers: 8,
  durationMs: 5 * 60 * 1000,
  scoreLimit: 25,
  respawnMs: 3000,
  snapshotHz: 15,
  inputHz: 20,
};

export const defaultProfile: PlayerProfile = {
  name: 'Runner',
  suitColor: '#2d342f',
  accentColor: '#d6a24a',
  loadout: {
    weapon: 'ar',
    tactical: 'quick_hands',
  },
};

export const weaponDefinitions: Record<WeaponClass, WeaponDefinition> = {
  ar: {
    id: 'ar',
    label: 'M4 Carbine',
    shortLabel: 'AR',
    damage: 23,
    fireDelayMs: 115,
    range: 55,
    spread: 0.022,
    magSize: 30,
    reserveMags: 4,
    reloadMs: 1650,
    moveMultiplier: 1,
    adsFov: 56,
    recoil: 0.35,
  },
  smg: {
    id: 'smg',
    label: 'MP5 SMG',
    shortLabel: 'SMG',
    damage: 16,
    fireDelayMs: 72,
    range: 32,
    spread: 0.043,
    magSize: 36,
    reserveMags: 4,
    reloadMs: 1350,
    moveMultiplier: 1.08,
    adsFov: 60,
    recoil: 0.24,
  },
  mg: {
    id: 'mg',
    label: 'M249 LMG',
    shortLabel: 'MG',
    damage: 26,
    fireDelayMs: 142,
    range: 62,
    spread: 0.034,
    magSize: 75,
    reserveMags: 3,
    reloadMs: 2500,
    moveMultiplier: 0.88,
    adsFov: 54,
    recoil: 0.48,
  },
  sniper: {
    id: 'sniper',
    label: 'M24 Sniper',
    shortLabel: 'SNP',
    damage: 92,
    fireDelayMs: 950,
    range: 95,
    spread: 0.008,
    magSize: 5,
    reserveMags: 5,
    reloadMs: 2100,
    moveMultiplier: 0.95,
    adsFov: 34,
    recoil: 0.88,
  },
};

export const tacticalDefinitions: Record<TacticalMod, TacticalDefinition> = {
  quick_hands: {
    id: 'quick_hands',
    label: 'Quick Hands',
    description: 'Reload 25% faster.',
  },
  lightweight: {
    id: 'lightweight',
    label: 'Lightweight',
    description: 'Move 10% faster.',
  },
  armor_plate: {
    id: 'armor_plate',
    label: 'Armor Plate',
    description: 'Spawn with 25 bonus health.',
  },
};

export const arenaBounds = {
  x1: -46,
  x2: 46,
  z1: -34,
  z2: 34,
};

export interface RectCollider {
  x1: number;
  x2: number;
  z1: number;
  z2: number;
}

export const arenaColliders: RectCollider[] = [
  { x1: -6, x2: 6, z1: -5, z2: 5 },
  { x1: -43, x2: -31, z1: -29, z2: -25 },
  { x1: -43, x2: -31, z1: -11, z2: -7 },
  { x1: -43, x2: -31, z1: 9, z2: 13 },
  { x1: -43, x2: -31, z1: 25, z2: 29 },
  { x1: 31, x2: 43, z1: -29, z2: -25 },
  { x1: 31, x2: 43, z1: -13, z2: -9 },
  { x1: 31, x2: 43, z1: 7, z2: 11 },
  { x1: 31, x2: 43, z1: 25, z2: 29 },
  { x1: -24, x2: -12, z1: -22, z2: -18 },
  { x1: -18, x2: -6, z1: 17, z2: 21 },
  { x1: 8, x2: 20, z1: -24, z2: -20 },
  { x1: 14, x2: 26, z1: 16, z2: 20 },
  { x1: -31, x2: -25, z1: 0, z2: 8 },
  { x1: 25, x2: 31, z1: -8, z2: 0 },
  { x1: -4, x2: 4, z1: -29, z2: -23 },
  { x1: -4, x2: 4, z1: 23, z2: 29 },
];

export const spawnPoints: Array<[number, number, number]> = [
  [-38, 1.7, -20],
  [38, 1.7, 20],
  [-38, 1.7, 20],
  [38, 1.7, -20],
  [-12, 1.7, -30],
  [12, 1.7, 30],
  [-28, 1.7, 4],
  [28, 1.7, -4],
];
