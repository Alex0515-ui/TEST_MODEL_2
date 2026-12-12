/* Last Stand — static game configuration, balance values and upgrade definitions.
 * Pure data + pure helpers, no DOM access (also loaded by the Node test runner). */
(function (root) {
  'use strict';
  const LS = (root.LS = root.LS || {});

  const CONFIG = {
    ARENA_W: 1600,
    ARENA_H: 1000,
    MAX_STEP: 1 / 60,        // largest logic sub-step (seconds)
    MAX_FRAME: 0.1,          // longer frame gaps are clamped (tab switch, hitch)
    PLAYER: {
      hp: 100, speed: 230, damage: 20, fireRate: 4, bulletSpeed: 650,
      dashDist: 120, dashCooldown: 3, dashTime: 0.14, radius: 16,
      hitInvuln: 0.5, bulletRadius: 4, bulletLife: 2.2,
    },
    CAPS: {
      damage: 500, fireRate: 14, speed: 420, bulletSpeed: 1600,
      dashCooldownMin: 0.6, extraShots: 6, maxHp: 500,
    },
    MULTISHOT_SPREAD: 0.09,  // radians between pellets
    ENEMIES: {
      hunter:  { hp: 40,  speed: 100, damage: 10, radius: 15, score: 100,  xp: 10,  mass: 1 },
      runner:  { hp: 20,  speed: 180, damage: 8,  radius: 11, score: 150,  xp: 15,  mass: 0.7 },
      tank:    { hp: 140, speed: 55,  damage: 25, radius: 27, score: 300,  xp: 30,  mass: 4 },
      shooter: { hp: 60,  speed: 75,  damage: 10, radius: 17, score: 250,  xp: 25,  mass: 1.2,
                 range: 250, fireInterval: 2, bulletDamage: 12, bulletSpeed: 260 },
      boss:    { hp: 800, speed: 65,  damage: 30, radius: 52, score: 2000, xp: 150, mass: 40,
                 bulletDamage: 12, bulletSpeed: 230, chargeSpeed: 720, chargeDist: 650 },
    },
    WAVE_BREAK: 5,
    FIRST_WAVE_DELAY: 2,
    SPAWN_SAFE_DIST: 340,
    SPAWN_TELEGRAPH: 0.6,
    MAX_PARTICLES: 1400,
    XP_BASE: 100,
    XP_GROWTH: 1.25,
  };

  /** Regular enemies per wave (boss is extra). */
  function waveEnemyCount(wave) { return 5 + 3 * wave; }

  /** Multipliers applied to an enemy's base stats for a given wave. */
  function waveScale(wave) {
    const n = Math.max(0, wave - 1);
    return { hp: 1 + 0.10 * n, damage: 1 + 0.05 * n, speed: Math.min(1 + 0.03 * n, 1.6) };
  }

  /** XP needed to go from `level` to `level + 1`. */
  function xpForLevel(level) {
    return Math.round(CONFIG.XP_BASE * Math.pow(CONFIG.XP_GROWTH, level - 1));
  }

  const C = CONFIG.CAPS;
  const pct = (a, b) => `${fmt(a)} → ${fmt(b)}`;
  function fmt(v) { return Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1); }

  /* Each upgrade: available(p) gates offering it (caps), apply(p) mutates player stats. */
  const UPGRADES = [
    { id: 'damage', name: 'Damage', desc: '+20% bullet damage',
      detail: p => pct(p.damage, Math.min(C.damage, p.damage * 1.2)),
      available: p => p.damage < C.damage,
      apply: p => { p.damage = Math.min(C.damage, p.damage * 1.2); } },
    { id: 'fireRate', name: 'Fire Rate', desc: '+15% shots per second',
      detail: p => pct(p.fireRate, Math.min(C.fireRate, p.fireRate * 1.15)) + '/s',
      available: p => p.fireRate < C.fireRate,
      apply: p => { p.fireRate = Math.min(C.fireRate, p.fireRate * 1.15); } },
    { id: 'speed', name: 'Movement Speed', desc: '+10% movement speed',
      detail: p => pct(p.speed, Math.min(C.speed, p.speed * 1.1)),
      available: p => p.speed < C.speed,
      apply: p => { p.speed = Math.min(C.speed, p.speed * 1.1); } },
    { id: 'maxHp', name: 'Max Health', desc: '+20 max and current HP',
      detail: p => pct(p.maxHp, Math.min(C.maxHp, p.maxHp + 20)) + ' HP',
      available: p => p.maxHp < C.maxHp,
      apply: p => { const add = Math.min(20, C.maxHp - p.maxHp); p.maxHp += add; p.hp = Math.min(p.maxHp, p.hp + add); } },
    { id: 'heal', name: 'Healing', desc: 'Restore 40 HP',
      detail: p => pct(p.hp, Math.min(p.maxHp, p.hp + 40)) + ' HP',
      available: p => p.hp < p.maxHp,
      apply: p => { p.hp = Math.min(p.maxHp, p.hp + 40); } },
    { id: 'dash', name: 'Dash Cooldown', desc: '-15% dash cooldown',
      detail: p => pct(p.dashCooldown, Math.max(C.dashCooldownMin, p.dashCooldown * 0.85)) + 's',
      available: p => p.dashCooldown > C.dashCooldownMin + 1e-6,
      apply: p => { p.dashCooldown = Math.max(C.dashCooldownMin, p.dashCooldown * 0.85); } },
    { id: 'bulletSpeed', name: 'Bullet Speed', desc: '+20% projectile speed',
      detail: p => pct(p.bulletSpeed, Math.min(C.bulletSpeed, p.bulletSpeed * 1.2)),
      available: p => p.bulletSpeed < C.bulletSpeed,
      apply: p => { p.bulletSpeed = Math.min(C.bulletSpeed, p.bulletSpeed * 1.2); } },
    { id: 'multishot', name: 'Multishot', desc: '+1 projectile per shot',
      detail: p => pct(1 + p.extraShots, 1 + p.extraShots + 1) + ' bullets',
      available: p => p.extraShots < C.extraShots,
      apply: p => { p.extraShots = Math.min(C.extraShots, p.extraShots + 1); } },
  ];

  /** Pick up to `n` distinct available upgrades. `rand` is injectable for tests. */
  function rollUpgrades(player, n = 3, rand = Math.random) {
    const pool = UPGRADES.filter(u => u.available(player));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, n);
  }

  Object.assign(LS, { CONFIG, UPGRADES, waveEnemyCount, waveScale, xpForLevel, rollUpgrades });
})(typeof window !== 'undefined' ? window : globalThis);
