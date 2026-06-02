import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AudioManager } from './AudioManager';
import { ContainerYard } from './ContainerYard';
import { NetworkClient } from './NetworkClient';
import { PlayerController } from './PlayerController';
import {
  arenaColliders,
  defaultProfile,
  matchConfig,
  spawnPoints,
  tacticalDefinitions,
  weaponDefinitions,
  type CombatEvent,
  type LobbyState,
  type MatchSnapshot,
  type PlayerProfile,
  type PlayerSnapshot,
  type ScoreEntry,
  type ServerMessage,
  type TacticalMod,
  type WeaponClass,
} from '../shared/protocol';

type Screen = 'menu' | 'customize' | 'lobby' | 'match' | 'end';
type NetworkStatus = 'offline' | 'connecting' | 'online';

interface LocalActorState {
  id: string;
  playerNumber: number;
  profile: PlayerProfile;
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
  reloadingUntil: number;
  lastShotAt: number;
  kills: number;
  deaths: number;
  ads: boolean;
  moveTimer?: number;
  strafe?: number;
}

interface RemoteActor {
  group: THREE.Group;
  profileKey: string;
}

interface Tracer {
  line: THREE.Line;
  material: THREE.LineBasicMaterial;
  age: number;
  life: number;
}

interface BurstEffect {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

export class Game {
  private root: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private arena: ContainerYard;
  private controller: PlayerController;
  private network: NetworkClient;
  private audio: AudioManager;
  private overlay: HTMLDivElement;
  private hud: HTMLDivElement;
  private actors = new Map<string, RemoteActor>();
  private tracers: Tracer[] = [];
  private bursts: BurstEffect[] = [];
  private weaponView = new THREE.Group();
  private profile: PlayerProfile;
  private screen: Screen = 'menu';
  private networkStatus: NetworkStatus = 'offline';
  private lobby?: LobbyState;
  private snapshot?: MatchSnapshot;
  private selfId = '';
  private localMode = false;
  private localSelf?: LocalActorState;
  private localBot?: LocalActorState;
  private localEndsAt = 0;
  private localMatchOver = false;
  private lastFrame = performance.now();
  private inputTimer = 0;
  private shotSequence = 0;
  private killFeed: string[] = [];
  private lastWeaponKey = '';
  private footstepTimer = 0;
  private previousReloading = false;
  private leadPrimed = false;
  private lastLeaderNumber?: number;
  private weaponKick = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.root.className = 'game-root';
    this.root.innerHTML = '';
    this.profile = loadProfile();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.root.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.08, 140);
    this.composer = this.createComposer();
    this.arena = new ContainerYard(this.scene);
    this.arena.build();
    this.scene.add(this.camera);
    this.camera.add(this.weaponView);
    this.controller = new PlayerController(this.camera, this.renderer.domElement, this.arena);
    this.network = new NetworkClient();
    this.audio = new AudioManager();
    this.audio.preload();
    this.overlay = document.createElement('div');
    this.overlay.className = 'menu-shell';
    this.hud = this.createHud();
    this.root.append(this.overlay, this.hud);
    this.bindEvents();
  }

  start(): void {
    this.renderMenu();
    this.animate();
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resize());
    this.controller.onFire(() => {
      if (this.screen !== 'match') {
        return;
      }
      if (this.localMode) {
        this.fireLocalWeapon();
        return;
      }
      this.network.send({ type: 'input', input: this.controller.getInput() });
      this.network.send({ type: 'fire', sequence: this.shotSequence });
      this.shotSequence += 1;
    });
    this.controller.onReload(() => {
      if (this.screen !== 'match') {
        return;
      }
      if (this.localMode) {
        const localSelf = this.localSelf;
        if (this.reloadLocalActor(localSelf) && localSelf) {
          this.audio.playReload(localSelf.profile.loadout.weapon);
        }
      } else {
        this.audio.playReload(this.profile.loadout.weapon);
        this.network.send({ type: 'reload' });
      }
    });
    this.network.onStatus((status) => {
      this.networkStatus = status;
      if (this.screen === 'menu') this.renderMenu();
      if (this.screen === 'lobby') this.renderLobby();
    });
    this.network.onMessage((message) => this.handleServerMessage(message));
  }

  private handleServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'lobby_created':
        this.selfId = message.playerId;
        break;
      case 'lobby_state':
        this.lobby = message.lobby;
        this.selfId = message.selfId;
        if (this.screen !== 'match') {
          this.renderLobby();
        }
        break;
      case 'join_error':
      case 'server_error':
        this.showToast(message.message);
        break;
      case 'match_start':
        this.selfId = message.selfId;
        this.enterMatch();
        break;
      case 'snapshot':
        this.snapshot = message;
        this.syncFromSnapshot(message);
        break;
      case 'combat_event':
        this.handleCombatEvent(message);
        break;
      case 'match_end':
        this.renderEnd(message.scoreboard, message.winnerId);
        break;
    }
  }

  private renderMenu(): void {
    this.screen = 'menu';
    this.hud.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.overlay.innerHTML = `
      <section class="menu-card menu-card--wide">
        <div class="brand-line">
          <span class="brand-mark"></span>
          <span>Yardline Ops</span>
        </div>
        <h1>Container Yard</h1>
        <p class="lead">Tune your operator, create an online room code, or warm up against a bot in a close-quarters shipping yard.</p>
        <div class="profile-strip">
          <span style="--swatch:${this.profile.suitColor}"></span>
          <span style="--swatch:${this.profile.accentColor}"></span>
          <strong>${escapeHtml(this.profile.name)}</strong>
          <em>${weaponDefinitions[this.profile.loadout.weapon].shortLabel} / ${tacticalDefinitions[this.profile.loadout.tactical].label}</em>
        </div>
        <div class="menu-actions">
          <button class="primary-action" type="button" data-action="create">Create Lobby</button>
          <button class="secondary-action" type="button" data-action="singleplayer">Singleplayer Bot</button>
          <button class="ghost-action" type="button" data-action="customize">Customize</button>
        </div>
        <form class="join-form">
          <input name="code" maxlength="6" autocomplete="off" placeholder="JOIN CODE" />
          <button class="ghost-action" type="submit">Join</button>
        </form>
        <div class="server-state">${this.getStatusLabel()}</div>
      </section>
    `;

    this.mustFind<HTMLButtonElement>('[data-action="create"]').addEventListener('click', () => this.createLobby());
    this.mustFind<HTMLButtonElement>('[data-action="singleplayer"]').addEventListener('click', () => this.startSingleplayer());
    this.mustFind<HTMLButtonElement>('[data-action="customize"]').addEventListener('click', () => this.renderCustomize('menu'));
    this.mustFind<HTMLFormElement>('.join-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      const code = String(form.get('code') ?? '').trim().toUpperCase();
      if (code.length < 4) {
        this.showToast('Enter the room code first.');
        return;
      }
      this.joinLobby(code);
    });
  }

  private renderCustomize(backTo: 'menu' | 'lobby'): void {
    this.screen = 'customize';
    this.overlay.classList.remove('hidden');
    const weapons = Object.values(weaponDefinitions)
      .map(
        (weapon) => `
          <label class="option-tile">
            <input type="radio" name="weapon" value="${weapon.id}" ${this.profile.loadout.weapon === weapon.id ? 'checked' : ''} />
            <strong>${weapon.label}</strong>
            <span>${weapon.shortLabel} / ${weapon.magSize} rounds / ${weapon.damage} dmg</span>
          </label>
        `,
      )
      .join('');
    const tacticals = Object.values(tacticalDefinitions)
      .map(
        (mod) => `
          <label class="option-tile">
            <input type="radio" name="tactical" value="${mod.id}" ${this.profile.loadout.tactical === mod.id ? 'checked' : ''} />
            <strong>${mod.label}</strong>
            <span>${mod.description}</span>
          </label>
        `,
      )
      .join('');

    this.overlay.innerHTML = `
      <form class="menu-card customize-form">
        <div class="card-header">
          <div>
            <span class="eyebrow">Runner Setup</span>
            <h2>Customize Player</h2>
          </div>
          <button class="icon-action" type="button" data-action="back" aria-label="Back">X</button>
        </div>
        <label class="field-label">
          <span>Name</span>
          <input name="name" maxlength="18" autocomplete="off" value="${escapeHtml(this.profile.name)}" />
        </label>
        <div class="color-row">
          <label class="field-label"><span>Suit</span><input type="color" name="suitColor" value="${this.profile.suitColor}" /></label>
          <label class="field-label"><span>Accent</span><input type="color" name="accentColor" value="${this.profile.accentColor}" /></label>
        </div>
        <span class="eyebrow">Weapon Class</span>
        <div class="option-grid">${weapons}</div>
        <span class="eyebrow">Tactical Mod</span>
        <div class="option-grid option-grid--mods">${tacticals}</div>
        <span class="eyebrow">Connection</span>
        <label class="field-label">
          <span>Custom WebSocket Server URL</span>
          <input name="customWsUrl" placeholder="Auto-detect (wss://...)" value="${escapeHtml(localStorage.getItem('yardline-custom-ws-url') ?? '')}" />
        </label>
        <div class="menu-actions">
          <button class="primary-action" type="submit">Save Loadout</button>
          <button class="ghost-action" type="button" data-action="cancel">Cancel</button>
        </div>
      </form>
    `;

    this.mustFind<HTMLButtonElement>('[data-action="back"]').addEventListener('click', () => this.goBackFromCustomize(backTo));
    this.mustFind<HTMLButtonElement>('[data-action="cancel"]').addEventListener('click', () => this.goBackFromCustomize(backTo));
    this.mustFind<HTMLFormElement>('.customize-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget as HTMLFormElement);
      this.profile = {
        name: cleanName(String(form.get('name') ?? defaultProfile.name)),
        suitColor: String(form.get('suitColor') ?? defaultProfile.suitColor),
        accentColor: String(form.get('accentColor') ?? defaultProfile.accentColor),
        loadout: {
          weapon: String(form.get('weapon') ?? defaultProfile.loadout.weapon) as WeaponClass,
          tactical: String(form.get('tactical') ?? defaultProfile.loadout.tactical) as TacticalMod,
        },
      };
      localStorage.setItem('matrix-fps-profile', JSON.stringify(this.profile));
      const customWsUrl = String(form.get('customWsUrl') ?? '').trim();
      if (customWsUrl) {
        localStorage.setItem('yardline-custom-ws-url', customWsUrl);
      } else {
        localStorage.removeItem('yardline-custom-ws-url');
      }
      if (this.lobby) {
        this.network.send({ type: 'update_profile', profile: this.profile });
      }
      this.goBackFromCustomize(backTo);
    });
  }

  private renderLobby(): void {
    this.screen = 'lobby';
    this.hud.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    const lobby = this.lobby;
    if (!lobby) {
      this.overlay.innerHTML = `
        <section class="menu-card">
          <span class="eyebrow">Lobby</span>
          <h2>Connecting</h2>
          <p class="lead">Opening a path to the multiplayer server.</p>
          <div class="server-state">${this.getStatusLabel()}</div>
        </section>
      `;
      return;
    }
    const self = lobby.players.find((player) => player.id === this.selfId);
    const isHost = self?.host === true;
    const playerRows = lobby.players
      .map(
        (player) => `
          <div class="lobby-player">
            <span class="player-swatch" style="--suit:${player.profile.suitColor};--accent:${player.profile.accentColor}"></span>
            <strong>${escapeHtml(player.profile.name)}</strong>
            <span>${weaponDefinitions[player.profile.loadout.weapon].shortLabel}</span>
            <em>${player.host ? 'HOST' : player.ready ? 'READY' : 'WAITING'}</em>
          </div>
        `,
      )
      .join('');

    this.overlay.innerHTML = `
      <section class="menu-card menu-card--wide lobby-card">
        <div class="card-header">
          <div>
            <span class="eyebrow">Private Lobby</span>
            <h2>${lobby.code}</h2>
          </div>
          <div class="server-state">${this.getStatusLabel()}</div>
        </div>
        <div class="lobby-code">
          <span>Join Code</span>
          <strong>${lobby.code}</strong>
        </div>
        <div class="lobby-list">${playerRows}</div>
        <div class="menu-actions">
          <button class="primary-action" type="button" data-action="start" ${isHost ? '' : 'disabled'}>Start Match</button>
          <button class="ghost-action" type="button" data-action="ready">${self?.ready ? 'Unready' : 'Ready'}</button>
          <button class="ghost-action" type="button" data-action="customize">Customize</button>
          <button class="ghost-action" type="button" data-action="leave">Leave</button>
        </div>
        <p class="fine-print">Share the code with players on any internet-reachable deployment of this server.</p>
      </section>
    `;

    this.mustFind<HTMLButtonElement>('[data-action="start"]').addEventListener('click', () => {
      if (isHost) {
        this.network.send({ type: 'start_match' });
      }
    });
    this.mustFind<HTMLButtonElement>('[data-action="ready"]').addEventListener('click', () => {
      this.network.send({ type: 'ready', ready: self?.ready !== true });
    });
    this.mustFind<HTMLButtonElement>('[data-action="customize"]').addEventListener('click', () => this.renderCustomize('lobby'));
    this.mustFind<HTMLButtonElement>('[data-action="leave"]').addEventListener('click', () => {
      this.network.send({ type: 'leave_lobby' });
      this.lobby = undefined;
      this.selfId = '';
      this.renderMenu();
    });
  }

  private renderEnd(scoreboard: ScoreEntry[], winnerId?: string): void {
    this.screen = 'end';
    document.exitPointerLock();
    this.hud.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    const winner = scoreboard.find((entry) => entry.playerId === winnerId) ?? scoreboard[0];
    const rows = scoreboard
      .map(
        (entry, index) => `
          <div class="score-row">
            <span>${index + 1}</span>
            <strong>${escapeHtml(entry.name)}</strong>
            <em>${entry.kills} / ${entry.deaths}</em>
          </div>
        `,
      )
      .join('');

    this.overlay.innerHTML = `
      <section class="menu-card end-card">
        <span class="eyebrow">Match Complete</span>
        <h2>${winner ? `${escapeHtml(winner.name)} wins` : 'No winner'}</h2>
        <div class="score-list">${rows}</div>
        <div class="menu-actions">
          <button class="primary-action" type="button" data-action="menu">Main Menu</button>
        </div>
      </section>
    `;
    this.mustFind<HTMLButtonElement>('[data-action="menu"]').addEventListener('click', () => {
      if (!this.localMode) {
        this.network.send({ type: 'leave_lobby' });
      }
      this.localMode = false;
      this.localSelf = undefined;
      this.localBot = undefined;
      this.lobby = undefined;
      this.snapshot = undefined;
      this.selfId = '';
      this.renderMenu();
    });
  }

  private startSingleplayer(): void {
    const now = performance.now();
    this.localMode = true;
    this.localMatchOver = false;
    this.localEndsAt = now + matchConfig.durationMs;
    this.selfId = 'local-player';
    this.lobby = undefined;
    this.killFeed = [];
    this.localSelf = this.createLocalActor('local-player', 1, this.profile, 0, now);
    this.localBot = this.createLocalActor(
      'bot-opfor',
      2,
      {
        name: 'Bot Ramirez',
        suitColor: '#2d342f',
        accentColor: '#d6a24a',
        loadout: {
          weapon: 'ar',
          tactical: 'armor_plate',
        },
      },
      1,
      now,
    );
    this.controller.setPose(this.localSelf.x, this.localSelf.y, this.localSelf.z, this.localSelf.yaw, this.localSelf.pitch);
    this.snapshot = this.buildLocalSnapshot(now);
    this.enterMatch();
    this.syncFromSnapshot(this.snapshot);
  }

  private async createLobby(): Promise<void> {
    try {
      this.localMode = false;
      await this.network.connect();
      this.network.send({ type: 'create_lobby', profile: this.profile });
      this.renderLobby();
    } catch {
      let errorMsg = 'Could not reach the multiplayer server.';
      const isStaticHost = window.location.hostname.endsWith('netlify.app') || window.location.hostname.endsWith('github.io');
      const hasCustomUrl = !!localStorage.getItem('yardline-custom-ws-url');
      if (isStaticHost && !hasCustomUrl) {
        errorMsg = 'Could not reach server. Static hosts like Netlify require a configured custom WebSocket Server URL in Customize.';
      }
      this.showToast(errorMsg);
    }
  }

  private async joinLobby(code: string): Promise<void> {
    try {
      this.localMode = false;
      await this.network.connect();
      this.network.send({ type: 'join_lobby', code, profile: this.profile });
      this.renderLobby();
    } catch {
      let errorMsg = 'Could not reach the multiplayer server.';
      const isStaticHost = window.location.hostname.endsWith('netlify.app') || window.location.hostname.endsWith('github.io');
      const hasCustomUrl = !!localStorage.getItem('yardline-custom-ws-url');
      if (isStaticHost && !hasCustomUrl) {
        errorMsg = 'Could not reach server. Static hosts like Netlify require a configured custom WebSocket Server URL in Customize.';
      }
      this.showToast(errorMsg);
    }
  }

  private enterMatch(): void {
    this.screen = 'match';
    this.overlay.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.killFeed = [];
    this.footstepTimer = 0;
    this.previousReloading = false;
    this.leadPrimed = false;
    this.lastLeaderNumber = undefined;
    this.updateWeaponView(true);
    this.controller.requestLock();
  }

  private syncFromSnapshot(snapshot: MatchSnapshot): void {
    const self = snapshot.players.find((player) => player.id === snapshot.selfId);
    if (self) {
      this.profile = self.profile;
      localStorage.setItem('matrix-fps-profile', JSON.stringify(this.profile));
      if (!self.alive) {
        this.camera.position.set(self.x, 1.7, self.z);
      } else {
        this.controller.setPose(self.x, self.y, self.z, self.yaw, self.pitch);
      }
    }
    this.updateActors(snapshot.players);
    this.updateHud(snapshot);
    this.evaluateLead(snapshot);
  }

  private createLocalActor(id: string, playerNumber: number, profile: PlayerProfile, spawnIndex: number, now: number): LocalActorState {
    const weapon = weaponDefinitions[profile.loadout.weapon];
    const point = spawnPoints[spawnIndex % spawnPoints.length];
    const yaw = Math.atan2(-point[0], -point[2]);
    const maxHealth = getMaxHealth(profile);
    return {
      id,
      playerNumber,
      profile,
      x: point[0],
      y: point[1],
      z: point[2],
      yaw,
      pitch: 0,
      health: maxHealth,
      maxHealth,
      alive: true,
      respawnAt: 0,
      ammo: weapon.magSize,
      reserve: weapon.magSize * weapon.reserveMags,
      reloadingUntil: 0,
      lastShotAt: now - weapon.fireDelayMs,
      kills: 0,
      deaths: 0,
      ads: false,
      moveTimer: 0,
      strafe: 1,
    };
  }

  private updateSingleplayer(dt: number, now: number): void {
    if (!this.localSelf || !this.localBot || this.localMatchOver) {
      return;
    }

    if (this.localSelf.alive) {
      this.localSelf.x = this.camera.position.x;
      this.localSelf.y = this.camera.position.y;
      this.localSelf.z = this.camera.position.z;
      const input = this.controller.getInput();
      this.localSelf.yaw = input.yaw;
      this.localSelf.pitch = input.pitch;
      this.localSelf.ads = input.ads;
      this.applyLocalReload(this.localSelf, now);
    } else if (now >= this.localSelf.respawnAt) {
      this.respawnLocalActor(this.localSelf, 0, now);
      this.controller.setPose(
        this.localSelf.x,
        this.localSelf.y,
        this.localSelf.z,
        this.localSelf.yaw,
        this.localSelf.pitch,
      );
      this.handleCombatEvent({
        type: 'combat_event',
        kind: 'respawn',
        playerId: this.localSelf.id,
        message: `${this.localSelf.profile.name} respawned`,
      });
    }

    this.updateBot(dt, now);
    if (!this.localBot.alive && now >= this.localBot.respawnAt) {
      this.respawnLocalActor(this.localBot, 1, now);
      this.handleCombatEvent({
        type: 'combat_event',
        kind: 'respawn',
        playerId: this.localBot.id,
        message: `${this.localBot.profile.name} respawned`,
      });
    }

    const snapshot = this.buildLocalSnapshot(now);
    this.snapshot = snapshot;
    this.syncFromSnapshot(snapshot);
    const winner = this.getLocalWinner(now);
    if (winner || now >= this.localEndsAt) {
      this.localMatchOver = true;
      this.renderEnd(snapshot.scoreboard, winner);
    }
  }

  private updateBot(dt: number, now: number): void {
    if (!this.localSelf || !this.localBot || !this.localBot.alive) {
      return;
    }

    this.applyLocalReload(this.localBot, now);
    if (!this.localSelf.alive) {
      return;
    }

    const bot = this.localBot;
    const self = this.localSelf;
    const dx = self.x - bot.x;
    const dz = self.z - bot.z;
    const distance = Math.max(0.001, Math.hypot(dx, dz));
    bot.yaw = Math.atan2(-dx, -dz);
    bot.pitch = THREE.MathUtils.clamp((self.y - bot.y) / distance, -0.35, 0.35);
    bot.moveTimer = (bot.moveTimer ?? 0) - dt;
    if (bot.moveTimer <= 0) {
      bot.moveTimer = 0.9 + Math.random() * 1.2;
      bot.strafe = Math.random() > 0.5 ? 1 : -1;
    }

    const forward = distance > 18 ? 1 : distance < 8 ? -1 : 0.25;
    const strafe = bot.strafe ?? 1;
    const moveX = (dx / distance) * forward + (dz / distance) * 0.62 * strafe;
    const moveZ = (dz / distance) * forward - (dx / distance) * 0.62 * strafe;
    this.moveLocalActor(bot, moveX, moveZ, dt, 5.2);

    const canSee = distance < 54 && hasLineOfSight([bot.x, bot.y, bot.z], [self.x, self.y, self.z]);
    const weapon = weaponDefinitions[bot.profile.loadout.weapon];
    if (canSee && now - bot.lastShotAt >= weapon.fireDelayMs + 360 && bot.reloadingUntil <= now) {
      if (bot.ammo <= 0) {
        this.reloadLocalActor(bot);
        return;
      }
      bot.lastShotAt = now;
      bot.ammo -= 1;
      const accuracy = THREE.MathUtils.clamp(0.76 - distance / 95, 0.28, 0.72);
      const hit = Math.random() < accuracy;
      const from: [number, number, number] = [bot.x, bot.y - 0.1, bot.z];
      const to: [number, number, number] = hit
        ? [self.x, self.y - 0.14, self.z]
        : [self.x + (Math.random() - 0.5) * 7, self.y - 0.14, self.z + (Math.random() - 0.5) * 7];
      let killed = false;
      let damage = 0;
      if (hit) {
        damage = Math.round(weapon.damage * 0.82);
        self.health = Math.max(0, self.health - damage);
        if (self.health <= 0) {
          killed = true;
          self.alive = false;
          self.respawnAt = now + matchConfig.respawnMs;
          self.deaths += 1;
          bot.kills += 1;
        }
      }
      this.handleCombatEvent({
        type: 'combat_event',
        kind: 'shot',
        shooterId: bot.id,
        targetId: hit ? self.id : undefined,
        weapon: bot.profile.loadout.weapon,
        damage,
        killed,
        from,
        to,
        message: killed
          ? `${bot.profile.name} eliminated ${self.profile.name}`
          : hit
            ? `${bot.profile.name} hit ${self.profile.name} for ${damage}`
            : `${bot.profile.name} fired ${weapon.label}`,
      });
    }
  }

  private fireLocalWeapon(): void {
    if (!this.localSelf || !this.localBot || !this.localSelf.alive || this.localMatchOver) {
      return;
    }
    const now = performance.now();
    const shooter = this.localSelf;
    this.applyLocalReload(shooter, now);
    const weapon = weaponDefinitions[shooter.profile.loadout.weapon];
    if (shooter.reloadingUntil > now || now - shooter.lastShotAt < weapon.fireDelayMs) {
      return;
    }
    if (shooter.ammo <= 0) {
      if (this.reloadLocalActor(shooter)) {
        this.audio.playReload(shooter.profile.loadout.weapon);
      }
      return;
    }

    shooter.lastShotAt = now;
    shooter.ammo -= 1;
    const origin = new THREE.Vector3(this.camera.position.x, this.camera.position.y - 0.1, this.camera.position.z);
    const direction = this.controller.getForwardDirection();
    const hit = this.pickLocalHit(origin, direction, this.localBot);
    const to: [number, number, number] = hit
      ? [this.localBot.x, this.localBot.y - 0.16, this.localBot.z]
      : [
          origin.x + direction.x * weapon.range,
          origin.y + direction.y * weapon.range,
          origin.z + direction.z * weapon.range,
        ];
    let damage = 0;
    let killed = false;
    if (hit) {
      damage = hit.damage;
      this.localBot.health = Math.max(0, this.localBot.health - damage);
      if (this.localBot.health <= 0) {
        killed = true;
        this.localBot.alive = false;
        this.localBot.respawnAt = now + matchConfig.respawnMs;
        this.localBot.deaths += 1;
        shooter.kills += 1;
      }
    }
    this.handleCombatEvent({
      type: 'combat_event',
      kind: 'shot',
      shooterId: shooter.id,
      targetId: hit ? this.localBot.id : undefined,
      weapon: shooter.profile.loadout.weapon,
      damage,
      killed,
      from: [origin.x, origin.y, origin.z],
      to,
      message: killed
        ? `${shooter.profile.name} eliminated ${this.localBot.profile.name}`
        : hit
          ? `${shooter.profile.name} hit ${this.localBot.profile.name} for ${damage}`
          : `${shooter.profile.name} fired ${weapon.label}`,
    });
    this.snapshot = this.buildLocalSnapshot(now);
    this.syncFromSnapshot(this.snapshot);
  }

  private pickLocalHit(origin: THREE.Vector3, direction: THREE.Vector3, target: LocalActorState): { damage: number } | undefined {
    if (!target.alive) {
      return undefined;
    }
    const weapon = weaponDefinitions[this.profile.loadout.weapon];
    const center = new THREE.Vector3(target.x, target.y - 0.16, target.z);
    const toTarget = center.clone().sub(origin);
    const projection = toTarget.dot(direction);
    if (projection < 0.4 || projection > weapon.range) {
      return undefined;
    }
    const closest = origin.clone().add(direction.clone().multiplyScalar(projection));
    const missDistance = center.distanceTo(closest);
    const input = this.controller.getInput();
    const allowedRadius = 0.68 + weapon.spread * projection * (input.ads ? 0.55 : 1);
    if (missDistance > allowedRadius || !hasLineOfSight([origin.x, origin.y, origin.z], [center.x, center.y, center.z])) {
      return undefined;
    }
    const falloff = weapon.id === 'sniper' ? 1 : Math.max(0.72, 1 - (projection / weapon.range) * 0.24);
    return { damage: Math.max(1, Math.round(weapon.damage * falloff)) };
  }

  private reloadLocalActor(actor?: LocalActorState): boolean {
    if (!actor || !actor.alive) {
      return false;
    }
    const now = performance.now();
    const weapon = weaponDefinitions[actor.profile.loadout.weapon];
    if (actor.reloadingUntil > now || actor.ammo >= weapon.magSize || actor.reserve <= 0) {
      return false;
    }
    const multiplier = actor.profile.loadout.tactical === 'quick_hands' ? 0.75 : 1;
    actor.reloadingUntil = now + Math.round(weapon.reloadMs * multiplier);
    return true;
  }

  private applyLocalReload(actor: LocalActorState, now: number): void {
    if (actor.reloadingUntil === 0 || actor.reloadingUntil > now) {
      return;
    }
    const weapon = weaponDefinitions[actor.profile.loadout.weapon];
    const needed = weapon.magSize - actor.ammo;
    const used = Math.min(needed, actor.reserve);
    actor.ammo += used;
    actor.reserve -= used;
    actor.reloadingUntil = 0;
  }

  private respawnLocalActor(actor: LocalActorState, spawnIndex: number, now: number): void {
    const point = spawnPoints[spawnIndex % spawnPoints.length];
    const weapon = weaponDefinitions[actor.profile.loadout.weapon];
    actor.x = point[0];
    actor.y = point[1];
    actor.z = point[2];
    actor.yaw = Math.atan2(-point[0], -point[2]);
    actor.pitch = 0;
    actor.health = getMaxHealth(actor.profile);
    actor.maxHealth = actor.health;
    actor.alive = true;
    actor.respawnAt = 0;
    actor.ammo = weapon.magSize;
    actor.reserve = weapon.magSize * weapon.reserveMags;
    actor.reloadingUntil = 0;
    actor.lastShotAt = now - weapon.fireDelayMs;
  }

  private moveLocalActor(actor: LocalActorState, x: number, z: number, dt: number, speed: number): void {
    const length = Math.hypot(x, z);
    if (length <= 0.001) {
      return;
    }
    const nextX = actor.x + (x / length) * speed * dt;
    const nextZ = actor.z + (z / length) * speed * dt;
    if (!this.arena.isBlocked(nextX, actor.z, 0.44)) {
      actor.x = nextX;
    }
    if (!this.arena.isBlocked(actor.x, nextZ, 0.44)) {
      actor.z = nextZ;
    }
  }

  private buildLocalSnapshot(now: number): MatchSnapshot {
    const players = [this.localSelf, this.localBot]
      .filter((player): player is LocalActorState => Boolean(player))
      .map((player) => ({
        id: player.id,
        profile: player.profile,
        playerNumber: player.playerNumber,
        x: round(player.x),
        y: round(player.y),
        z: round(player.z),
        yaw: round(player.yaw),
        pitch: round(player.pitch),
        health: Math.ceil(player.health),
        maxHealth: player.maxHealth,
        alive: player.alive,
        respawnAt: player.respawnAt,
        ammo: player.ammo,
        reserve: player.reserve,
        reloading: player.reloadingUntil > now,
        ads: player.ads,
        kills: player.kills,
        deaths: player.deaths,
      }));
    return {
      type: 'snapshot',
      serverTime: now,
      selfId: 'local-player',
      roomCode: 'BOT',
      timeRemaining: Math.max(0, Math.ceil((this.localEndsAt - now) / 1000)),
      players,
      scoreboard: this.buildLocalScoreboard(),
    };
  }

  private buildLocalScoreboard(): ScoreEntry[] {
    return [this.localSelf, this.localBot]
      .filter((player): player is LocalActorState => Boolean(player))
      .map((player) => ({
        playerId: player.id,
        name: player.profile.name,
        kills: player.kills,
        deaths: player.deaths,
        playerNumber: player.playerNumber,
      }))
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
  }

  private getLocalWinner(now: number): string | undefined {
    const players = [this.localSelf, this.localBot].filter((player): player is LocalActorState => Boolean(player));
    const limitWinner = players.find((player) => player.kills >= matchConfig.scoreLimit);
    if (limitWinner) {
      return limitWinner.id;
    }
    if (now < this.localEndsAt) {
      return undefined;
    }
    return this.buildLocalScoreboard()[0]?.playerId;
  }

  private updateActors(players: PlayerSnapshot[]): void {
    const seen = new Set<string>();
    for (const player of players) {
      if (player.id === this.selfId) {
        continue;
      }
      seen.add(player.id);
      const key = getProfileKey(player.profile);
      let actor = this.actors.get(player.id);
      if (!actor || actor.profileKey !== key) {
        if (actor) {
          this.scene.remove(actor.group);
        }
        actor = { group: this.createActor(player), profileKey: key };
        this.actors.set(player.id, actor);
        this.scene.add(actor.group);
      }
      actor.group.visible = player.alive;
      actor.group.position.set(player.x, 0, player.z);
      actor.group.rotation.y = player.yaw;
    }

    for (const [id, actor] of this.actors.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(actor.group);
        this.actors.delete(id);
      }
    }
  }

  private createActor(player: PlayerSnapshot): THREE.Group {
    const group = new THREE.Group();
    const suit = new THREE.Color(player.profile.suitColor);
    const accent = new THREE.Color(player.profile.accentColor);
    const bodyMaterial = new THREE.MeshStandardMaterial({ color: suit, roughness: 0.46, metalness: 0.36 });
    const accentMaterial = new THREE.MeshBasicMaterial({ color: accent, toneMapped: false });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.55, 1.45, 12), bodyMaterial);
    body.position.y = 0.9;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), bodyMaterial);
    head.position.y = 1.75;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.05), accentMaterial);
    visor.position.set(0, 1.78, -0.27);
    const weapon = this.createGunModel(player.profile.loadout.weapon, player.profile.accentColor, false);
    weapon.position.set(0.34, 1.14, -0.34);
    weapon.scale.setScalar(0.55);
    group.add(body, head, visor, weapon, this.createNameSprite(player.profile.name, player.profile.accentColor));
    return group;
  }

  private createNameSprite(name: string, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not create name tag.');
    }
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = color;
    ctx.strokeRect(2, 2, 252, 60);
    ctx.fillStyle = '#f8fff9';
    ctx.font = '800 24px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 128, 32);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true }));
    sprite.position.y = 2.35;
    sprite.scale.set(2.4, 0.6, 1);
    return sprite;
  }

  private handleCombatEvent(event: CombatEvent): void {
    this.killFeed.unshift(event.message);
    this.killFeed = this.killFeed.slice(0, 4);
    if (event.kind === 'shot') {
      this.audio.playGunshot(event.weapon, event.shooterId !== this.selfId);
      if (event.shooterId === this.selfId && event.damage > 0) {
        this.audio.playHitmarker(event.killed);
      }
      if (event.shooterId === this.selfId) {
        const recoil = weaponDefinitions[event.weapon].recoil;
        this.weaponKick = Math.min(0.18, this.weaponKick + recoil * 0.06);
        this.controller.addRecoil(recoil * 0.006);
      }
      this.createMuzzleFlash(event.from);
      if (event.damage > 0) {
        this.createImpactSpark(event.to, event.killed);
      }
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(event.from[0], event.from[1], event.from[2]),
        new THREE.Vector3(event.to[0], event.to[1], event.to[2]),
      ]);
      const material = new THREE.LineBasicMaterial({
        color: event.killed ? '#ff3f6e' : '#7dffb2',
        transparent: true,
        opacity: 0.9,
      });
      const line = new THREE.Line(geometry, material);
      this.scene.add(line);
      this.tracers.push({ line, material, age: 0, life: 0.16 });
    }
    if (this.snapshot) {
      this.updateHud(this.snapshot);
    }
  }

  private updateHud(snapshot: MatchSnapshot): void {
    const self = snapshot.players.find((player) => player.id === snapshot.selfId);
    const top = this.mustFind<HTMLDivElement>('.combat-hud__top', this.hud);
    const bottom = this.mustFind<HTMLDivElement>('.combat-hud__bottom', this.hud);
    const feed = this.mustFind<HTMLDivElement>('.kill-feed', this.hud);
    const death = this.mustFind<HTMLDivElement>('.death-overlay', this.hud);
    const crosshair = this.mustFind<HTMLDivElement>('.combat-crosshair', this.hud);
    const scoreboard = snapshot.scoreboard.slice(0, 3).map((entry) => `${escapeHtml(entry.name)} ${entry.kills}`).join(' | ');

    top.innerHTML = `
      <div><strong>${formatTime(snapshot.timeRemaining)}</strong><span>${escapeHtml(snapshot.roomCode)}</span></div>
      <div><strong>FFA</strong><span>${scoreboard || 'Waiting for score'}</span></div>
    `;
    if (self) {
      const weapon = weaponDefinitions[self.profile.loadout.weapon];
      const healthPercent = Math.max(0, Math.min(1, self.health / self.maxHealth));
      bottom.innerHTML = `
        <div class="health-box">
          <span>Health</span>
          <strong>${self.health}</strong>
          <i style="width:${healthPercent * 100}%"></i>
        </div>
        <div class="ammo-box">
          <span>${weapon.label}</span>
          <strong>${self.reloading ? 'Reloading' : `${self.ammo} / ${self.reserve}`}</strong>
        </div>
      `;
      const respawnSeconds = Math.max(0, Math.ceil((self.respawnAt - snapshot.serverTime) / 1000));
      death.classList.toggle('hidden', self.alive);
      death.innerHTML = `<strong>Respawning</strong><span>${respawnSeconds}s</span>`;
      crosshair.classList.toggle('combat-crosshair--ads', self.ads);
      if (this.previousReloading && !self.reloading) {
        this.audio.playReloadFinish();
      }
      this.previousReloading = self.reloading;
    }
    feed.innerHTML = this.killFeed.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
  }

  private evaluateLead(snapshot: MatchSnapshot): void {
    const top = snapshot.scoreboard[0];
    if (!top || top.kills <= 0) {
      return;
    }

    const leaders = snapshot.scoreboard.filter((entry) => entry.kills === top.kills);
    if (leaders.length !== 1) {
      this.lastLeaderNumber = undefined;
      return;
    }

    const leader = leaders[0];
    if (leader.playerNumber !== 1 && leader.playerNumber !== 2) {
      this.lastLeaderNumber = leader.playerNumber;
      return;
    }

    if (!this.leadPrimed) {
      this.leadPrimed = true;
      this.lastLeaderNumber = leader.playerNumber;
      return;
    }

    if (leader.playerNumber !== this.lastLeaderNumber) {
      this.audio.playLeadCallout(leader.playerNumber);
      this.lastLeaderNumber = leader.playerNumber;
    }
  }

  private createHud(): HTMLDivElement {
    const hud = document.createElement('div');
    hud.className = 'combat-hud hidden';
    hud.innerHTML = `
      <div class="combat-hud__top"></div>
      <div class="combat-crosshair"><span></span></div>
      <div class="kill-feed"></div>
      <div class="combat-hud__bottom"></div>
      <div class="death-overlay hidden"></div>
      <div class="toast"></div>
    `;
    return hud;
  }

  private updateWeaponView(force = false): void {
    const key = `${this.profile.loadout.weapon}:${this.profile.accentColor}:${this.profile.suitColor}`;
    if (!force && key === this.lastWeaponKey) {
      return;
    }
    this.lastWeaponKey = key;
    this.weaponView.clear();
    const gun = this.createGunModel(this.profile.loadout.weapon, this.profile.accentColor, true);
    gun.position.set(0.35, -0.35, -0.72);
    gun.rotation.y = -0.04;
    this.weaponView.add(gun);
  }

  private createGunModel(weaponClass: WeaponClass, accentColor: string, firstPerson: boolean): THREE.Group {
    const group = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: '#171a1c', roughness: 0.36, metalness: 0.62 });
    const matte = new THREE.MeshStandardMaterial({ color: '#24282a', roughness: 0.68, metalness: 0.18 });
    const polymer = new THREE.MeshStandardMaterial({ color: '#3f3931', roughness: 0.72, metalness: 0.04 });
    const tape = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.58, metalness: 0.1 });
    const scale = firstPerson ? 1 : 0.72;
    const length = weaponClass === 'sniper' ? 1.55 : weaponClass === 'mg' ? 1.28 : weaponClass === 'smg' ? 0.86 : 1.08;

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, length * 0.48), metal);
    receiver.position.set(0, 0, -0.1 * scale);
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, length * 0.34), matte);
    handguard.position.set(0, 0.01, -length * 0.42);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.027, length * 0.48, 12), metal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.015, -length * 0.73);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 12), metal);
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, 0.015, -length * 0.98);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.3, 0.12), polymer);
    grip.position.set(0, -0.22, 0.06);
    grip.rotation.x = -0.28;
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, weaponClass === 'smg' ? 0.32 : 0.46), polymer);
    stock.position.set(0, 0.005, length * 0.28);
    const tapeBand = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.12), tape);
    tapeBand.position.set(0, 0.11, -length * 0.28);

    group.add(receiver, handguard, barrel, muzzle, grip, stock, tapeBand);

    if (weaponClass === 'smg') {
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.38, 0.12), metal);
      mag.position.set(0, -0.31, -0.02);
      mag.rotation.x = 0.12;
      const foregrip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.23, 0.08), polymer);
      foregrip.position.set(0, -0.22, -0.32);
      group.add(mag, foregrip);
    } else if (weaponClass === 'mg') {
      const boxMag = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.28), polymer);
      boxMag.position.set(0.18, -0.22, -0.05);
      const bipodA = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.42, 8), metal);
      const bipodB = bipodA.clone();
      bipodA.position.set(-0.07, -0.24, -0.56);
      bipodB.position.set(0.07, -0.24, -0.56);
      bipodA.rotation.z = 0.34;
      bipodB.rotation.z = -0.34;
      group.add(boxMag, bipodA, bipodB);
    } else {
      const magHeight = weaponClass === 'sniper' ? 0.2 : 0.34;
      const mag = new THREE.Mesh(new THREE.BoxGeometry(0.13, magHeight, 0.16), metal);
      mag.position.set(0, -0.23, -0.03);
      mag.rotation.x = 0.08;
      group.add(mag);
    }

    if (weaponClass === 'sniper') {
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.44, 16), metal);
      scope.rotation.z = Math.PI / 2;
      scope.position.set(0, 0.18, -0.1);
      const scopeMountA = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.04), metal);
      const scopeMountB = scopeMountA.clone();
      scopeMountA.position.set(0, 0.1, -0.22);
      scopeMountB.position.set(0, 0.1, 0.02);
      group.add(scope, scopeMountA, scopeMountB);
    } else {
      const sight = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.08), metal);
      sight.position.set(0, 0.15, -0.24);
      group.add(sight);
    }

    group.scale.setScalar(scale);
    return group;
  }

  private animate(): void {
    requestAnimationFrame(() => this.animate());
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    if (this.screen === 'match') {
      const self = this.snapshot?.players.find((player) => player.id === this.selfId);
      if (self?.alive) {
        this.controller.updateLocal(dt);
        this.updateFootsteps(dt);
      }
      if (this.localMode) {
        this.updateSingleplayer(dt, now);
      } else {
        this.inputTimer += dt;
        if (this.inputTimer >= 1 / matchConfig.inputHz) {
          this.inputTimer = 0;
          this.network.send({ type: 'input', input: this.controller.getInput() });
        }
      }
      this.updateWeaponView();
      this.animateWeapon(now, self?.ads === true);
    }

    this.updateTracers(dt);
    this.updateBursts(dt);
    this.composer.render();
  }

  private animateWeapon(now: number, ads: boolean): void {
    const weapon = weaponDefinitions[this.profile.loadout.weapon];
    const targetFov = ads ? weapon.adsFov : 74;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 0.14);
    this.camera.updateProjectionMatrix();
    this.weaponKick = THREE.MathUtils.lerp(this.weaponKick, 0, 0.18);
    this.weaponView.position.set(
      ads ? -0.17 : 0,
      (ads ? 0.03 : Math.sin(now * 0.006) * 0.012) - this.weaponKick * 0.32,
      (ads ? 0.12 : 0) + this.weaponKick,
    );
  }

  private updateFootsteps(dt: number): void {
    const input = this.controller.getInput();
    const moving = input.forward || input.backward || input.left || input.right;
    if (!moving) {
      this.footstepTimer = 0;
      return;
    }

    this.footstepTimer -= dt;
    if (this.footstepTimer > 0) {
      return;
    }

    if (input.crouch) {
      this.footstepTimer = 0.64;
      this.audio.playFootstep('crouch');
    } else if (input.sprint) {
      this.footstepTimer = 0.27;
      this.audio.playFootstep('sprint');
    } else {
      this.footstepTimer = 0.43;
      this.audio.playFootstep('walk');
    }
  }

  private updateTracers(dt: number): void {
    for (const tracer of this.tracers) {
      tracer.age += dt;
      tracer.material.opacity = Math.max(0, 1 - tracer.age / tracer.life);
    }
    const live = this.tracers.filter((tracer) => tracer.age < tracer.life);
    for (const tracer of this.tracers) {
      if (!live.includes(tracer)) {
        this.scene.remove(tracer.line);
        tracer.line.geometry.dispose();
        tracer.material.dispose();
      }
    }
    this.tracers = live;
  }

  private createComposer(): EffectComposer {
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.16, 0.38, 0.86);
    composer.addPass(bloom);
    composer.addPass(new SMAAPass());
    composer.addPass(new OutputPass());
    return composer;
  }

  private createMuzzleFlash(position: [number, number, number]): void {
    const material = new THREE.MeshBasicMaterial({ color: '#ffd36a', transparent: true, opacity: 0.82, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), material);
    mesh.position.set(position[0], position[1], position[2]);
    this.scene.add(mesh);
    this.bursts.push({ mesh, material, age: 0, life: 0.075, maxScale: 2.4 });
  }

  private createImpactSpark(position: [number, number, number], killed: boolean): void {
    const material = new THREE.MeshBasicMaterial({
      color: killed ? '#ff5f4a' : '#f2c14e',
      transparent: true,
      opacity: 0.78,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(killed ? 0.26 : 0.18, 10, 8), material);
    mesh.position.set(position[0], position[1], position[2]);
    this.scene.add(mesh);
    this.bursts.push({ mesh, material, age: 0, life: killed ? 0.18 : 0.12, maxScale: killed ? 3.2 : 2.1 });
  }

  private updateBursts(dt: number): void {
    for (const burst of this.bursts) {
      burst.age += dt;
      const progress = Math.min(1, burst.age / burst.life);
      const scale = THREE.MathUtils.lerp(1, burst.maxScale, progress);
      burst.mesh.scale.setScalar(scale);
      burst.material.opacity = Math.max(0, 1 - progress);
    }
    const live = this.bursts.filter((burst) => burst.age < burst.life);
    for (const burst of this.bursts) {
      if (!live.includes(burst)) {
        this.scene.remove(burst.mesh);
        burst.mesh.geometry.dispose();
        burst.material.dispose();
      }
    }
    this.bursts = live;
  }

  private goBackFromCustomize(backTo: 'menu' | 'lobby'): void {
    if (backTo === 'lobby' && this.lobby) {
      this.renderLobby();
      return;
    }
    this.renderMenu();
  }

  private showToast(message: string): void {
    const toast = this.root.querySelector<HTMLDivElement>(':scope > .toast') ?? document.createElement('div');
    toast.className = 'toast visible';
    toast.textContent = message;
    if (!toast.parentElement) {
      this.root.appendChild(toast);
    }
    window.setTimeout(() => toast.classList.remove('visible'), 2600);
  }

  private getStatusLabel(): string {
    if (this.networkStatus === 'online') return 'Server online';
    if (this.networkStatus === 'connecting') return 'Connecting';
    return 'Not connected';
  }

  private resize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  private mustFind<T extends HTMLElement>(selector: string, root: ParentNode = this.overlay): T {
    const element = root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`Missing UI element: ${selector}`);
    }
    return element;
  }
}

function loadProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem('matrix-fps-profile');
    if (!raw) {
      return { ...defaultProfile, loadout: { ...defaultProfile.loadout } };
    }
    const parsed = JSON.parse(raw) as PlayerProfile;
    const isOldDefault = parsed.suitColor === '#151a1f' && parsed.accentColor === '#2cff8f';
    return {
      name: cleanName(parsed.name),
      suitColor: isOldDefault ? defaultProfile.suitColor : isHex(parsed.suitColor) ? parsed.suitColor : defaultProfile.suitColor,
      accentColor: isOldDefault
        ? defaultProfile.accentColor
        : isHex(parsed.accentColor)
          ? parsed.accentColor
          : defaultProfile.accentColor,
      loadout: {
        weapon: parsed.loadout?.weapon in weaponDefinitions ? parsed.loadout.weapon : defaultProfile.loadout.weapon,
        tactical: parsed.loadout?.tactical in tacticalDefinitions ? parsed.loadout.tactical : defaultProfile.loadout.tactical,
      },
    };
  } catch {
    return { ...defaultProfile, loadout: { ...defaultProfile.loadout } };
  }
}

function cleanName(value: string): string {
  const cleaned = value.replace(/[^\w -]/g, '').trim().slice(0, 18);
  return cleaned || defaultProfile.name;
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remaining}`;
}

function getProfileKey(profile: PlayerProfile): string {
  return `${profile.name}:${profile.suitColor}:${profile.accentColor}:${profile.loadout.weapon}:${profile.loadout.tactical}`;
}

function getMaxHealth(profile: PlayerProfile): number {
  return profile.loadout.tactical === 'armor_plate' ? 125 : 100;
}

function hasLineOfSight(from: [number, number, number], to: [number, number, number]): boolean {
  return !arenaColliders.some((rect) => segmentIntersectsRect(from[0], from[2], to[0], to[2], rect));
}

function segmentIntersectsRect(x1: number, z1: number, x2: number, z2: number, rect: { x1: number; x2: number; z1: number; z2: number }): boolean {
  if (
    (x1 > rect.x1 && x1 < rect.x2 && z1 > rect.z1 && z1 < rect.z2) ||
    (x2 > rect.x1 && x2 < rect.x2 && z2 > rect.z1 && z2 < rect.z2)
  ) {
    return true;
  }
  const edges: Array<[number, number, number, number]> = [
    [rect.x1, rect.z1, rect.x2, rect.z1],
    [rect.x2, rect.z1, rect.x2, rect.z2],
    [rect.x2, rect.z2, rect.x1, rect.z2],
    [rect.x1, rect.z2, rect.x1, rect.z1],
  ];
  return edges.some((edge) => segmentsIntersect(x1, z1, x2, z2, edge[0], edge[1], edge[2], edge[3]));
}

function segmentsIntersect(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const denominator = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
  if (Math.abs(denominator) < 0.0001) {
    return false;
  }
  const ua = ((dx - cx) * (az - cz) - (dz - cz) * (ax - cx)) / denominator;
  const ub = ((bx - ax) * (az - cz) - (bz - az) * (ax - cx)) / denominator;
  return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
