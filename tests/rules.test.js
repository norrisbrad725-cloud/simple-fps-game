import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLobbyState,
  buildSnapshot,
  buildScoreboard,
  createPlayer,
  createRoom,
  fireWeapon,
  generateRoomCode,
  reload,
  removePlayerFromRoom,
  startMatch,
  updateRoom,
} from '../server/rules.js';

test('room codes are six join-safe characters and avoid collisions', () => {
  const existing = new Set(['ABC123']);
  for (let i = 0; i < 50; i += 1) {
    const code = generateRoomCode(existing);
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(existing.has(code), false);
    existing.add(code);
  }
});

test('lobby state exposes host and transfers host when the host leaves', () => {
  const host = createPlayer({ name: 'Host', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const guest = createPlayer({ name: 'Guest', loadout: { weapon: 'smg', tactical: 'lightweight' } });
  const room = createRoom('ROOM42', host);
  guest.playerNumber = room.nextPlayerNumber;
  room.nextPlayerNumber += 1;
  room.players.set(guest.id, guest);

  let lobby = buildLobbyState(room);
  assert.equal(lobby.hostId, host.id);
  assert.equal(lobby.players.length, 2);
  assert.equal(lobby.players.find((player) => player.id === host.id)?.host, true);
  assert.equal(lobby.players.find((player) => player.id === host.id)?.playerNumber, 1);
  assert.equal(lobby.players.find((player) => player.id === guest.id)?.playerNumber, 2);

  removePlayerFromRoom(room, host.id);
  lobby = buildLobbyState(room);
  assert.equal(lobby.hostId, guest.id);
  assert.equal(lobby.players[0].host, true);
  assert.equal(lobby.players[0].playerNumber, 2);
});

test('snapshots and scoreboard preserve player numbers', () => {
  const host = createPlayer({ name: 'Host', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const guest = createPlayer({ name: 'Guest', loadout: { weapon: 'smg', tactical: 'lightweight' } });
  const room = createRoom('NUMBR1', host);
  guest.playerNumber = room.nextPlayerNumber;
  room.nextPlayerNumber += 1;
  room.players.set(guest.id, guest);
  host.kills = 1;
  guest.kills = 2;

  const snapshot = buildSnapshot(room, host.id, 5000);
  assert.equal(snapshot.players.find((player) => player.id === host.id)?.playerNumber, 1);
  assert.equal(snapshot.players.find((player) => player.id === guest.id)?.playerNumber, 2);
  assert.equal(snapshot.scoreboard.find((entry) => entry.playerId === host.id)?.playerNumber, 1);
  assert.equal(snapshot.scoreboard.find((entry) => entry.playerId === guest.id)?.playerNumber, 2);
});

test('weapon fire applies damage and awards kills', () => {
  const shooter = createPlayer({ name: 'Shooter', loadout: { weapon: 'sniper', tactical: 'quick_hands' } });
  const target = createPlayer({ name: 'Target', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const room = createRoom('DAMAGE', shooter);
  room.players.set(target.id, target);
  startMatch(room, 1000);

  shooter.x = -10;
  shooter.z = 0;
  shooter.yaw = Math.PI / 2;
  shooter.input.yaw = Math.PI / 2;
  shooter.lastShotAt = 0;
  target.x = -18;
  target.z = 0;

  const firstShot = fireWeapon(room, shooter.id, 2000);
  assert.equal(firstShot?.targetId, target.id);
  assert.equal(firstShot?.damage, 92);
  assert.equal(firstShot?.killed, false);
  assert.equal(target.health, 8);

  const secondShot = fireWeapon(room, shooter.id, 3000);
  assert.equal(secondShot?.killed, true);
  assert.equal(target.alive, false);
  assert.equal(shooter.kills, 1);
  assert.equal(target.deaths, 1);
});

test('players respawn after the respawn timer', () => {
  const shooter = createPlayer({ name: 'Shooter', loadout: { weapon: 'sniper', tactical: 'quick_hands' } });
  const target = createPlayer({ name: 'Target', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const room = createRoom('RESPWN', shooter);
  room.players.set(target.id, target);
  startMatch(room, 1000);

  shooter.x = -10;
  shooter.z = 0;
  shooter.yaw = Math.PI / 2;
  shooter.input.yaw = Math.PI / 2;
  shooter.lastShotAt = 0;
  target.x = -18;
  target.z = 0;

  fireWeapon(room, shooter.id, 2000);
  fireWeapon(room, shooter.id, 3000);
  assert.equal(target.alive, false);

  const events = updateRoom(room, 0.016, target.respawnAt + 1);
  assert.equal(target.alive, true);
  assert.equal(target.health, target.maxHealth);
  assert.equal(events.some((event) => event.kind === 'respawn' && event.playerId === target.id), true);
});

test('reload waits for its timer before refilling ammo', () => {
  const player = createPlayer({ name: 'Reloader', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const room = createRoom('RELOAD', player);
  startMatch(room, 1000);
  player.ammo = 0;
  player.reserve = 30;

  assert.equal(reload(player, 1500), true);
  updateRoom(room, 0.016, 1800);
  assert.equal(player.ammo, 0);
  updateRoom(room, 0.016, player.reloadingUntil + 1);
  assert.equal(player.ammo, 30);
  assert.equal(player.reserve, 0);
});

test('scoreboard sorts by kills, then fewer deaths', () => {
  const alpha = createPlayer({ name: 'Alpha', loadout: { weapon: 'ar', tactical: 'quick_hands' } });
  const beta = createPlayer({ name: 'Beta', loadout: { weapon: 'smg', tactical: 'lightweight' } });
  const gamma = createPlayer({ name: 'Gamma', loadout: { weapon: 'mg', tactical: 'armor_plate' } });
  const room = createRoom('SCORE1', alpha);
  room.players.set(beta.id, beta);
  room.players.set(gamma.id, gamma);
  alpha.kills = 4;
  alpha.deaths = 2;
  beta.kills = 6;
  beta.deaths = 5;
  gamma.kills = 6;
  gamma.deaths = 1;

  const scoreboard = buildScoreboard(room);
  assert.deepEqual(
    scoreboard.map((entry) => entry.name),
    ['Gamma', 'Beta', 'Alpha'],
  );
});
