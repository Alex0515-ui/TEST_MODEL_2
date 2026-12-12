/* Dependency-free logic tests. Run: node tests/logic.test.js
 * Loads the DOM-free modules (config.js, game.js) and drives the simulation directly. */
'use strict';
const path = require('path');
require(path.join(__dirname, '..', 'js', 'config.js'));
require(path.join(__dirname, '..', 'js', 'game.js'));
const LS = globalThis.LS;
const { CONFIG } = LS;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg || ''} expected ${b}, got ${a}`); }
function near(a, b, eps, msg) { if (Math.abs(a - b) > eps) throw new Error(`${msg || ''} expected ≈${b}, got ${a}`); }
function ok(v, msg) { if (!v) throw new Error(msg || 'assertion failed'); }

const idle = () => ({ up: false, down: false, left: false, right: false, fire: false, dash: false, aimX: 2000, aimY: 500 });
function run(game, seconds, input = idle(), step = 1 / 60) { for (let t = 0; t < seconds - 1e-9; t += step) game.update(step, input); }
/** A game with waves frozen so tests control the world. */
function quietGame() { const g = new LS.Game(); g.breakTimer = 1e9; return g; }

console.log('Last Stand logic tests');

test('wave formula and scaling', () => {
  eq(LS.waveEnemyCount(1), 8); eq(LS.waveEnemyCount(10), 35);
  const s = LS.waveScale(6);
  near(s.hp, 1.5, 1e-9); near(s.damage, 1.25, 1e-9); near(s.speed, 1.15, 1e-9);
  eq(LS.waveScale(100).speed, 1.6, 'speed capped');
});

test('xp curve: 100 then +25% per level', () => {
  eq(LS.xpForLevel(1), 100); eq(LS.xpForLevel(2), 125); eq(LS.xpForLevel(3), 156);
});

test('diagonal movement is not faster than straight', () => {
  const g = quietGame(); const p = g.player;
  const inp = idle(); inp.right = true; inp.down = true;
  const x0 = p.x, y0 = p.y;
  run(g, 0.5, inp);
  near(Math.hypot(p.x - x0, p.y - y0), 230 * 0.5, 0.5, 'distance');
});

test('player stays inside arena', () => {
  const g = quietGame(); const inp = idle(); inp.left = true; inp.up = true;
  run(g, 6, inp);
  eq(g.player.x, g.player.r); eq(g.player.y, g.player.r);
});

test('fire rate is 4 shots/s and frame-rate independent', () => {
  for (const step of [1 / 30, 1 / 60, 1 / 144]) {
    const g = quietGame(); const inp = idle(); inp.fire = true;
    let shots = 0;
    for (let t = 0; t < 2 - 1e-9; t += step) { g.update(step, inp); shots += g.events.filter(e => e.type === 'shoot').length; g.events.length = 0; }
    ok(shots >= 8 && shots <= 9, `step ${step}: ${shots} shots`);
  }
});

test('bullet hits exactly one enemy and disappears', () => {
  const g = quietGame(); const p = g.player;
  const a = g.makeEnemy('hunter', p.x + 100, p.y); a.spawnT = 0;
  const b = g.makeEnemy('hunter', p.x + 104, p.y); b.spawnT = 0;
  g.enemies.push(a, b);
  g.bullets.push({ x: p.x + 40, y: p.y, px: p.x + 40, py: p.y, vx: 650, vy: 0, dmg: 20, r: 4, life: 2, dead: false, swept: true });
  for (let i = 0; i < 20; i++) { g.buildGrid(); g.updateBullets(1 / 60); }
  eq(a.hp + b.hp, 60, 'total damage dealt once');
  eq(g.bullets.length, 0);
});

test('fast bullets do not tunnel through small enemies (swept collision)', () => {
  const g = quietGame();
  const e = g.makeEnemy('runner', 800, 500); e.spawnT = 0; g.enemies.push(e);
  // 1600 u/s at 1/60 s moves ~27 units per step — larger than the runner's diameter
  g.bullets.push({ x: 700, y: 500, px: 700, py: 500, vx: 1600, vy: 0, dmg: 5, r: 4, life: 2, dead: false, swept: true });
  for (let i = 0; i < 10; i++) { g.buildGrid(); g.updateBullets(1 / 60); }
  eq(e.hp, 15);
});

test('segCircle geometry', () => {
  ok(LS.segCircle(0, 0, 100, 0, 50, 5, 10) > 0);
  eq(LS.segCircle(0, 0, 100, 0, 50, 50, 10), -1);
  eq(LS.segCircle(0, 0, 10, 0, 5, 0, 20), 0, 'start inside');
});

test('killed enemy rewards score/xp once and is removed', () => {
  const g = quietGame();
  const e = g.makeEnemy('tank', 300, 300); e.spawnT = 0; g.enemies.push(e);
  g.hitEnemy(e, 1000, 1, 0, 300, 300);
  g.hitEnemy(e, 1000, 1, 0, 300, 300);
  g.killEnemy(e);
  eq(g.score, 300); eq(g.kills, 1); eq(g.player.xp, 30);
  g.update(1 / 60, idle());
  eq(g.enemies.length, 0);
});

test('multiple level-ups keep leftover xp', () => {
  const g = quietGame();
  g.addXp(100 + 125 + 7);
  eq(g.player.level, 3); eq(g.pendingLevels, 2); eq(g.player.xp, 7); eq(g.player.xpNext, 156);
  ok(g.applyUpgrade('damage')); ok(g.applyUpgrade('fireRate'));
  eq(g.pendingLevels, 0); ok(!g.applyUpgrade('damage'), 'no free upgrades');
});

test('all eight upgrades change stats; caps hold', () => {
  const g = quietGame(); const p = g.player;
  const before = { ...p };
  p.hp = 50;
  for (const u of LS.UPGRADES) { g.pendingLevels = 1; ok(g.applyUpgrade(u.id), u.id); }
  near(p.damage, before.damage * 1.2, 1e-9); near(p.fireRate, before.fireRate * 1.15, 1e-9);
  near(p.speed, before.speed * 1.1, 1e-9); eq(p.maxHp, 120); eq(p.hp, 110, 'maxHp +20 then heal +40');
  near(p.dashCooldown, 3 * 0.85, 1e-9); near(p.bulletSpeed, 650 * 1.2, 1e-9); eq(p.extraShots, 1);
  for (let i = 0; i < 200; i++) for (const u of LS.UPGRADES) u.apply(p);
  ok(p.dashCooldown >= CONFIG.CAPS.dashCooldownMin, 'dash cd floor');
  ok(p.extraShots <= CONFIG.CAPS.extraShots, 'multishot cap');
  ok(p.fireRate <= CONFIG.CAPS.fireRate && p.hp <= p.maxHp, 'fire rate cap / hp <= max');
  const offer = LS.rollUpgrades(p, 3);
  ok(offer.every(u => u.available(p)), 'capped upgrades are not offered');
});

test('multishot fires extra pellets', () => {
  const g = quietGame(); g.player.extraShots = 2;
  g.fire(); eq(g.bullets.length, 3);
});

test('dash moves 120 units, grants invulnerability, has cooldown', () => {
  const g = quietGame(); const p = g.player; const x0 = p.x;
  const inp = idle(); inp.right = true; inp.dash = true;
  g.update(1 / 60, inp); ok(g.isInvulnerable(), 'invulnerable while dashing');
  ok(!g.damagePlayer(50), 'no damage during dash'); eq(p.hp, 100);
  inp.right = false; run(g, 0.3, inp);
  near(p.x - x0, 120, 4, 'dash distance');
  inp.dash = true; g.update(1 / 60, inp);
  ok(p.dashT <= 0, 'cooldown blocks second dash');
  run(g, 3, idle()); inp.dash = true; g.update(1 / 60, inp); ok(p.dashT > 0, 'dash ready after cooldown');
});

test('0.5s invulnerability after a hit', () => {
  const g = quietGame();
  ok(g.damagePlayer(10)); ok(!g.damagePlayer(10)); eq(g.player.hp, 90);
  run(g, 0.51); ok(g.damagePlayer(10)); eq(g.player.hp, 80);
});

test('contact damage from overlapping enemies', () => {
  const g = quietGame(); const p = g.player;
  for (let i = 0; i < 5; i++) { const e = g.makeEnemy('hunter', p.x + 5, p.y); e.spawnT = 0; g.enemies.push(e); }
  g.update(1 / 60, idle());
  eq(p.hp, 90, 'only one hit lands thanks to i-frames');
});

test('enemy projectile damages player', () => {
  const g = quietGame(); g.wave = 1; const p = g.player;
  g.enemyBullets.push({ x: p.x - 40, y: p.y, px: p.x - 40, py: p.y, vx: 260, vy: 0, r: 6, dmg: 12, life: 6, dead: false });
  run(g, 0.3);
  eq(p.hp, 88); eq(g.enemyBullets.length, 0);
});

test('enemies spawn away from the player', () => {
  const g = new LS.Game(); g.wave = 3;
  for (let i = 0; i < 300; i++) {
    g.player.x = Math.random() * CONFIG.ARENA_W; g.player.y = Math.random() * CONFIG.ARENA_H;
    const pt = g.spawnPoint(30);
    ok(Math.hypot(pt.x - g.player.x, pt.y - g.player.y) >= CONFIG.SPAWN_SAFE_DIST - 1e-6, 'too close');
  }
});

test('separation keeps enemies from stacking', () => {
  const g = quietGame();
  for (let i = 0; i < 10; i++) { const e = g.makeEnemy('hunter', 300, 300); e.spawnT = 0; e.speed = 0; g.enemies.push(e); }
  g.player.x = 1500; g.player.y = 900;
  run(g, 1.5);
  let minD = Infinity;
  for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) minD = Math.min(minD, Math.hypot(g.enemies[i].x - g.enemies[j].x, g.enemies[i].y - g.enemies[j].y));
  ok(minD > 10, 'min distance ' + minD.toFixed(1));
});

test('wave flow: types introduced, waves complete, 5s break, boss every 5th', () => {
  const g = new LS.Game();
  const seen = {};
  let bossWaves = [];
  for (let w = 1; w <= 6; w++) {
    let guard = 0;
    while (g.wave < w || g.waveState === 'break') { g.update(1 / 60, idle()); if (++guard > 1e5) throw new Error('wave never started'); }
    // spawn everything, then kill everything (the player is made invulnerable)
    guard = 0;
    while (g.toSpawn > 0) { g.player.invuln = 10; g.update(1 / 60, idle()); if (++guard > 1e5) throw new Error('spawning stuck'); }
    for (const e of g.enemies) seen[e.type] = Math.min(seen[e.type] || 99, w);
    if (g.boss) bossWaves.push(w);
    eq(g.remaining, g.enemies.length, 'remaining counter');
    for (const e of [...g.enemies]) g.killEnemy(e);
    g.update(1 / 60, idle());
    eq(g.waveState, 'break', 'wave ' + w + ' ended');
    near(g.breakTimer, 5, 0.02, 'break length');
  }
  eq(seen.hunter, 1); eq(seen.runner, 2); eq(seen.tank, 3); eq(seen.shooter, 4);
  eq(bossWaves.join(','), '5');
  ok(g.pendingLevels > 0, 'xp accrued');
});

test('boss uses both radial and charge attacks', () => {
  const g = quietGame(); g.wave = 5;
  g.spawnBoss(); const b = g.boss; b.spawnT = 0;
  const states = new Set();
  let radialBullets = 0;
  for (let i = 0; i < 60 * 20; i++) {
    g.player.invuln = 10;
    g.update(1 / 60, idle());
    states.add(b.state);
    radialBullets = Math.max(radialBullets, g.enemyBullets.length);
  }
  ok(states.has('radialWarn') && states.has('radial'), 'radial');
  ok(states.has('chargeWarn') && states.has('charge'), 'charge');
  ok(radialBullets >= 14, 'radial volley size ' + radialBullets);
  g.killEnemy(b); g.update(1 / 60, idle());
  eq(g.boss, null); eq(g.score, 2000);
});

test('game over and full reset', () => {
  const g = quietGame();
  g.score = 999; g.player.hp = 5;
  g.damagePlayer(50);
  ok(g.over); eq(g.player.hp, 0);
  const t = g.time; run(g, 1); eq(g.time, t, 'clock stops after death');
  g.reset();
  ok(!g.over); eq(g.score, 0); eq(g.player.hp, 100); eq(g.wave, 0); eq(g.enemies.length, 0); eq(g.player.level, 1);
});

test('stress: 200 enemies + many bullets stay fast, entities are cleaned up', () => {
  const g = quietGame(); g.wave = 10;
  const types = ['hunter', 'runner', 'tank', 'shooter'];
  for (let i = 0; i < 200; i++) { const e = g.makeEnemy(types[i % 4], 100 + Math.random() * 1400, 100 + Math.random() * 800); e.spawnT = 0; g.enemies.push(e); }
  const inp = idle(); inp.fire = true; g.player.fireRate = 14; g.player.extraShots = 6;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 600; i++) { g.player.invuln = 10; inp.aimX = Math.random() * 1600; inp.aimY = Math.random() * 1000; g.update(1 / 60, inp); g.events.length = 0; }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`       600 steps with up to 200 enemies: ${(ms / 600).toFixed(3)} ms/step`);
  ok(ms / 600 < 4, 'too slow');
  ok(g.particles.length <= CONFIG.MAX_PARTICLES, 'particle cap');
  ok(g.enemies.every(e => !e.dead), 'no dead enemies retained');
  ok(g.bullets.every(b => !b.dead && b.x > -40 && b.x < 1640), 'no stale bullets');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
