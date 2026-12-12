/* Last Stand — game simulation. No DOM / canvas access: update(dt, input) advances the
 * world; the renderer only reads state. Side effects for audio/UI are pushed to `events`. */
(function (root) {
  'use strict';
  const LS = root.LS;
  const CFG = LS.CONFIG;
  const W = CFG.ARENA_W, H = CFG.ARENA_H;
  const TAU = Math.PI * 2;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);

  /** First intersection parameter t∈[0,1] of segment P0→P1 with circle, or -1. */
  function segCircle(x0, y0, x1, y1, cx, cy, r) {
    const dx = x1 - x0, dy = y1 - y0;
    const fx = x0 - cx, fy = y0 - cy;
    const c = fx * fx + fy * fy - r * r;
    if (c <= 0) return 0;
    const a = dx * dx + dy * dy;
    if (a < 1e-9) return -1;
    const b = 2 * (fx * dx + fy * dy);
    const disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    return t >= 0 && t <= 1 ? t : -1;
  }

  /** Remove items where dead(item) is true, in place, without allocating. */
  function compact(arr, dead) {
    let j = 0;
    for (let i = 0; i < arr.length; i++) { const it = arr[i]; if (!dead(it)) arr[j++] = it; }
    arr.length = j;
  }

  /** Uniform grid for broad-phase enemy queries (rebuilt every step). */
  class Grid {
    constructor(cell) {
      this.cell = cell;
      this.cols = Math.ceil(W / cell) + 1;
      this.rows = Math.ceil(H / cell) + 1;
      this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    }
    clear() { for (const c of this.cells) c.length = 0; }
    insert(e) {
      const cx = clamp((e.x / this.cell) | 0, 0, this.cols - 1);
      const cy = clamp((e.y / this.cell) | 0, 0, this.rows - 1);
      this.cells[cy * this.cols + cx].push(e);
    }
    /** Calls fn(e) for enemies whose cell overlaps the box; fn returning true stops. */
    query(x0, y0, x1, y1, fn) {
      const c0 = clamp((x0 / this.cell) | 0, 0, this.cols - 1), c1 = clamp((x1 / this.cell) | 0, 0, this.cols - 1);
      const r0 = clamp((y0 / this.cell) | 0, 0, this.rows - 1), r1 = clamp((y1 / this.cell) | 0, 0, this.rows - 1);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const list = this.cells[r * this.cols + c];
        for (let i = 0; i < list.length; i++) if (fn(list[i])) return;
      }
    }
  }
  const QUERY_PAD = 60; // >= largest enemy radius + bullet radius

  class Game {
    constructor() {
      this.grid = new Grid(80);
      this.events = [];
      this.reset();
    }

    reset() {
      const P = CFG.PLAYER;
      this.player = {
        x: W / 2, y: H / 2, r: P.radius, aim: 0, moving: false,
        hp: P.hp, maxHp: P.hp, speed: P.speed, damage: P.damage, fireRate: P.fireRate,
        bulletSpeed: P.bulletSpeed, dashCooldown: P.dashCooldown, extraShots: 0,
        dashCd: 0, dashT: 0, dashDx: 0, dashDy: 0, invuln: 0, fireCd: 0, recoil: 0,
        level: 1, xp: 0, xpNext: LS.xpForLevel(1),
      };
      this.enemies = [];
      this.bullets = [];
      this.enemyBullets = [];
      this.particles = [];
      this.effects = [];
      this.ghosts = [];
      this.wave = 0;
      this.waveState = 'break';
      this.breakTimer = CFG.FIRST_WAVE_DELAY;
      this.toSpawn = 0;
      this.spawnTimer = 0;
      this.spawnedThisWave = 0;
      this.boss = null;
      this.score = 0;
      this.kills = 0;
      this.time = 0;
      this.pendingLevels = 0;
      this.over = false;
      this.shake = 0;
      this.hurtFlash = 0;
      this.nextId = 1;
      this.events.length = 0;
    }

    emit(type, data) { this.events.push({ type, data }); }

    get remaining() { return this.toSpawn + this.enemies.length; }

    /* ------------------------------------------------------------------ update */
    update(dt, input) {
      this.time += this.over ? 0 : dt;
      if (!this.over) this.updatePlayer(dt, input);
      this.updateWaves(dt);
      this.buildGrid();
      this.updateEnemies(dt);
      this.separate();
      this.updateBullets(dt);
      this.updateEnemyBullets(dt);
      if (!this.over) this.contactDamage();
      this.updateFx(dt);
      compact(this.enemies, e => e.dead);
      if (this.boss && this.boss.dead) this.boss = null;
      if (this.waveState === 'active' && this.toSpawn === 0 && this.enemies.length === 0) this.endWave();
    }

    updatePlayer(dt, input) {
      const p = this.player;
      p.invuln = Math.max(0, p.invuln - dt);
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.recoil = Math.max(0, p.recoil - dt * 10);

      let mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      let my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      const len = Math.hypot(mx, my);
      if (len > 0) { mx /= len; my /= len; }  // diagonal is not faster
      p.moving = len > 0;
      p.aim = Math.atan2(input.aimY - p.y, input.aimX - p.x);

      if (input.dash) {
        input.dash = false;
        if (p.dashCd <= 0 && p.dashT <= 0) {
          const dx = len > 0 ? mx : Math.cos(p.aim), dy = len > 0 ? my : Math.sin(p.aim);
          p.dashDx = dx; p.dashDy = dy;
          p.dashT = CFG.PLAYER.dashTime;
          p.dashCd = p.dashCooldown;
          this.emit('dash');
          for (let i = 0; i < 14; i++) this.particle(p.x, p.y, -dx * rand(60, 220) + rand(-60, 60), -dy * rand(60, 220) + rand(-60, 60), rand(0.2, 0.45), rand(2, 4), '#3df5ff');
        }
      }

      if (p.dashT > 0) {
        const step = Math.min(dt, p.dashT);
        const v = CFG.PLAYER.dashDist / CFG.PLAYER.dashTime;
        p.x += p.dashDx * v * step; p.y += p.dashDy * v * step;
        p.dashT -= dt;
        if (p.dashT <= 0) p.invuln = Math.max(p.invuln, 0.08); // tiny grace after dash
        this.ghosts.push({ x: p.x, y: p.y, a: p.aim, life: 0.25 });
      } else {
        p.x += mx * p.speed * dt; p.y += my * p.speed * dt;
      }
      p.x = clamp(p.x, p.r, W - p.r);
      p.y = clamp(p.y, p.r, H - p.r);

      if (input.fire) {
        p.fireCd -= dt;
        while (p.fireCd <= 0) { this.fire(); p.fireCd += 1 / p.fireRate; }
      } else {
        p.fireCd = Math.max(0, p.fireCd - dt);
      }
    }

    fire() {
      const p = this.player, P = CFG.PLAYER;
      const n = 1 + p.extraShots;
      const mxp = p.x + Math.cos(p.aim) * 26, myp = p.y + Math.sin(p.aim) * 26;
      for (let i = 0; i < n; i++) {
        const a = p.aim + (i - (n - 1) / 2) * CFG.MULTISHOT_SPREAD;
        const vx = Math.cos(a) * p.bulletSpeed, vy = Math.sin(a) * p.bulletSpeed;
        // start the sweep at the player centre so point-blank enemies are still hit
        this.bullets.push({ x: mxp, y: myp, px: p.x, py: p.y, vx, vy, dmg: p.damage, r: P.bulletRadius, life: P.bulletLife, dead: false });
      }
      p.recoil = 1;
      this.effects.push({ kind: 'muzzle', x: mxp, y: myp, a: p.aim, life: 0.06, max: 0.06 });
      this.emit('shoot');
    }

    /* ------------------------------------------------------------------- waves */
    updateWaves(dt) {
      if (this.waveState === 'break') {
        this.breakTimer -= dt;
        if (this.breakTimer <= 0) this.startWave();
        return;
      }
      if (this.toSpawn <= 0) return;
      this.spawnTimer -= dt;
      while (this.toSpawn > 0 && this.spawnTimer <= 0) {
        const group = 1 + Math.floor(Math.random() * Math.min(4, 1 + this.wave / 4));
        for (let k = 0; k < group && this.toSpawn > 0; k++) {
          this.spawnEnemy(this.pickType());
          this.toSpawn--;
        }
        this.spawnTimer += Math.max(0.35, 1.3 - this.wave * 0.06);
      }
    }

    startWave() {
      this.wave++;
      this.waveState = 'active';
      this.toSpawn = LS.waveEnemyCount(this.wave);
      this.spawnedThisWave = 0;
      this.spawnTimer = 0.4;
      this.emit('waveStart', this.wave);
      if (this.wave % 5 === 0) this.spawnBoss();
    }

    endWave() {
      this.waveState = 'break';
      this.breakTimer = CFG.WAVE_BREAK;
      this.enemyBullets.length = 0;
      this.emit('waveClear', this.wave);
    }

    pickType() {
      const w = this.wave;
      const intro = { 2: 'runner', 3: 'tank', 4: 'shooter' }[w];
      if (intro && this.spawnedThisWave === 1) return intro; // guarantee the new type shows up
      const pool = [['hunter', 1]];
      if (w >= 2) pool.push(['runner', 0.55]);
      if (w >= 3) pool.push(['tank', Math.min(0.5, 0.22 + 0.015 * w)]);
      if (w >= 4) pool.push(['shooter', Math.min(0.55, 0.28 + 0.015 * w)]);
      let total = 0;
      for (const [, wt] of pool) total += wt;
      let r = Math.random() * total;
      for (const [t, wt] of pool) { if ((r -= wt) <= 0) return t; }
      return 'hunter';
    }

    spawnPoint(margin) {
      const p = this.player;
      for (let i = 0; i < 12; i++) {
        let x, y;
        const side = (Math.random() * 4) | 0;
        if (side === 0) { x = rand(margin, W - margin); y = margin; }
        else if (side === 1) { x = rand(margin, W - margin); y = H - margin; }
        else if (side === 2) { x = margin; y = rand(margin, H - margin); }
        else { x = W - margin; y = rand(margin, H - margin); }
        if (Math.hypot(x - p.x, y - p.y) >= CFG.SPAWN_SAFE_DIST) return { x, y };
      }
      // fallback: the corner farthest from the player (always > 340 away in this arena)
      return { x: p.x < W / 2 ? W - margin : margin, y: p.y < H / 2 ? H - margin : margin };
    }

    makeEnemy(type, x, y) {
      const d = CFG.ENEMIES[type], s = LS.waveScale(Math.max(1, this.wave));
      const hp = Math.round(d.hp * s.hp);
      return {
        id: this.nextId++, type, x, y, r: d.radius, hp, maxHp: hp,
        speed: d.speed * s.speed, damage: d.damage * s.damage, mass: d.mass,
        kvx: 0, kvy: 0, flash: 0, dead: false, spawnT: CFG.SPAWN_TELEGRAPH,
        angle: Math.atan2(this.player.y - y, this.player.x - x), t: Math.random() * 10,
        fireT: rand(1.2, 2.2), strafe: Math.random() < 0.5 ? 1 : -1,
      };
    }

    spawnEnemy(type) {
      const pt = this.spawnPoint(type === 'tank' ? 40 : 30);
      const e = this.makeEnemy(type, pt.x, pt.y);
      this.enemies.push(e);
      this.spawnedThisWave++;
      return e;
    }

    spawnBoss() {
      const p = this.player;
      const x = p.x < W / 2 ? W - 160 : 160, y = p.y < H / 2 ? H - 160 : 160;
      const e = this.makeEnemy('boss', x, y);
      e.spawnT = 1.4;
      e.state = 'chase'; e.stateT = 2.5; e.volleys = 0; e.volleyT = 0; e.rot = 0;
      e.chargeDx = 0; e.chargeDy = 0; e.chargeLeft = 0; e.nextAttack = Math.random() < 0.5 ? 'radial' : 'charge';
      this.enemies.push(e);
      this.boss = e;
      this.emit('bossSpawn');
    }

    /* ----------------------------------------------------------------- enemies */
    buildGrid() {
      this.grid.clear();
      for (const e of this.enemies) if (!e.dead) this.grid.insert(e);
    }

    updateEnemies(dt) {
      const p = this.player;
      const kDecay = Math.exp(-8 * dt);
      for (const e of this.enemies) {
        if (e.dead) continue;
        e.t += dt;
        e.flash = Math.max(0, e.flash - dt);
        if (e.spawnT > 0) { e.spawnT -= dt; continue; }
        const dx = p.x - e.x, dy = p.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        const ux = dx / dist, uy = dy / dist;
        let vx = 0, vy = 0;
        const sp = this.over ? e.speed * 0.4 : e.speed;

        switch (e.type) {
          case 'hunter': case 'tank':
            vx = ux * sp; vy = uy * sp; break;
          case 'runner': {
            const wob = Math.sin(e.t * 5 + e.id) * 0.45;
            const c = Math.cos(wob), s = Math.sin(wob);
            vx = (ux * c - uy * s) * sp; vy = (ux * s + uy * c) * sp; break;
          }
          case 'shooter': {
            const range = CFG.ENEMIES.shooter.range;
            let f = 0;
            if (dist > range + 35) f = 1; else if (dist < range - 35) f = -1;
            vx = (ux * f - uy * e.strafe * 0.6) * sp;
            vy = (uy * f + ux * e.strafe * 0.6) * sp;
            if (Math.random() < dt * 0.25) e.strafe = -e.strafe;
            if (!this.over) {
              e.fireT -= dt;
              if (e.fireT <= 0) { e.fireT = CFG.ENEMIES.shooter.fireInterval; this.enemyShoot(e, Math.atan2(dy, dx), CFG.ENEMIES.shooter.bulletSpeed, CFG.ENEMIES.shooter.bulletDamage); }
            }
            break;
          }
          case 'boss': {
            const v = this.updateBoss(e, dt, ux, uy, dist);
            vx = v.x; vy = v.y; break;
          }
        }
        if (e.type !== 'boss' || e.state === 'chase') {
          const target = Math.atan2(dy, dx);
          let da = target - e.angle;
          da = ((da + Math.PI) % TAU + TAU) % TAU - Math.PI;
          e.angle += da * Math.min(1, dt * 8);
        }
        e.x += (vx + e.kvx) * dt; e.y += (vy + e.kvy) * dt;
        e.kvx *= kDecay; e.kvy *= kDecay;
        e.x = clamp(e.x, e.r, W - e.r); e.y = clamp(e.y, e.r, H - e.r);
      }
    }

    updateBoss(e, dt, ux, uy, dist) {
      const B = CFG.ENEMIES.boss, s = LS.waveScale(this.wave);
      const enraged = e.hp < e.maxHp * 0.5;
      e.rot += dt * (e.state === 'radialWarn' ? 4 : 0.8);
      e.stateT -= dt;
      const out = { x: 0, y: 0 };
      if (this.over) { e.state = 'chase'; return out; }
      switch (e.state) {
        case 'chase':
          out.x = ux * e.speed; out.y = uy * e.speed;
          if (e.stateT <= 0) {
            e.state = e.nextAttack === 'radial' ? 'radialWarn' : 'chargeWarn';
            e.stateT = e.state === 'radialWarn' ? 0.8 : 1.0;
            e.nextAttack = e.nextAttack === 'radial' ? 'charge' : 'radial';
            if (e.state === 'chargeWarn') { e.chargeDx = ux; e.chargeDy = uy; }
            this.emit('bossWarn');
          }
          break;
        case 'radialWarn':
          if (e.stateT <= 0) { e.state = 'radial'; e.volleys = enraged ? 4 : 3; e.volleyT = 0; }
          break;
        case 'radial':
          e.volleyT -= dt;
          if (e.volleyT <= 0) {
            const n = (enraged ? 18 : 14) + Math.min(6, Math.floor(this.wave / 10) * 2);
            const off = (e.volleys % 2) * (Math.PI / n) + e.rot * 0.2;
            for (let i = 0; i < n; i++) this.enemyShoot(e, off + (i / n) * TAU, B.bulletSpeed, B.bulletDamage, true);
            e.volleys--; e.volleyT = 0.42;
            this.emit('bossShot');
            if (e.volleys <= 0) { e.state = 'chase'; e.stateT = enraged ? 1.6 : 2.4; }
          }
          break;
        case 'chargeWarn':
          // track the player for most of the warning, then lock the lane
          if (e.stateT > 0.35) { e.chargeDx = ux; e.chargeDy = uy; e.angle = Math.atan2(uy, ux); }
          if (e.stateT <= 0) { e.state = 'charge'; e.chargeLeft = B.chargeDist; this.emit('bossCharge'); }
          break;
        case 'charge': {
          const v = B.chargeSpeed * Math.min(1.3, s.speed);
          out.x = e.chargeDx * v; out.y = e.chargeDy * v;
          e.chargeLeft -= v * dt;
          const hitWall = e.x <= e.r + 1 || e.x >= W - e.r - 1 || e.y <= e.r + 1 || e.y >= H - e.r - 1;
          if (Math.random() < 0.8) this.particle(e.x - e.chargeDx * e.r, e.y - e.chargeDy * e.r, rand(-40, 40), rand(-40, 40), 0.4, rand(3, 6), '#ff2a4a');
          if (e.chargeLeft <= 0 || (hitWall && e.chargeLeft < B.chargeDist - 40)) {
            e.state = 'recover'; e.stateT = 0.7;
            if (hitWall) { this.addShake(7); this.ring(e.x, e.y, 90, '#ff2a4a'); }
          }
          break;
        }
        case 'recover':
          if (e.stateT <= 0) { e.state = 'chase'; e.stateT = enraged ? 1.6 : 2.4; }
          break;
      }
      return out;
    }

    enemyShoot(e, angle, speed, damage, isBoss) {
      const s = LS.waveScale(this.wave);
      const ox = e.x + Math.cos(angle) * (e.r + 4), oy = e.y + Math.sin(angle) * (e.r + 4);
      this.enemyBullets.push({ x: ox, y: oy, px: ox, py: oy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: isBoss ? 7 : 6, dmg: damage * s.damage, life: 6, dead: false, boss: !!isBoss });
      if (!isBoss) this.emit('enemyShot');
    }

    separate() {
      const g = this.grid;
      for (const e of this.enemies) {
        if (e.dead || e.spawnT > 0) continue;
        const reach = e.r + 52;
        g.query(e.x - reach, e.y - reach, e.x + reach, e.y + reach, o => {
          if (o === e || o.dead || o.spawnT > 0) return false;
          let dx = e.x - o.x, dy = e.y - o.y;
          const min = e.r + o.r;
          let d2 = dx * dx + dy * dy;
          if (d2 >= min * min) return false;
          if (d2 < 1e-6) { const a = (e.id * 2.399) % TAU; dx = Math.cos(a); dy = Math.sin(a); d2 = 1; } // exact overlap: deterministic spread
          const d = Math.sqrt(d2);
          const push = (min - d) * 0.5 * (o.mass / (e.mass + o.mass)) * 2;
          e.x += (dx / d) * push * 0.5; e.y += (dy / d) * push * 0.5;
          return false;
        });
      }
    }

    /* ---------------------------------------------------------------- bullets */
    updateBullets(dt) {
      const g = this.grid;
      for (const b of this.bullets) {
        if (b.dead) continue;
        if (!b.swept) { b.swept = true; } else { b.px = b.x; b.py = b.y; }
        b.x += b.vx * dt; b.y += b.vy * dt;
        b.life -= dt;
        if (b.life <= 0 || b.x < -30 || b.x > W + 30 || b.y < -30 || b.y > H + 30) { b.dead = true; continue; }
        // swept test along px,py -> x,y so fast bullets can't tunnel through enemies
        let best = null, bestT = 2;
        g.query(Math.min(b.px, b.x) - QUERY_PAD, Math.min(b.py, b.y) - QUERY_PAD, Math.max(b.px, b.x) + QUERY_PAD, Math.max(b.py, b.y) + QUERY_PAD, e => {
          if (e.dead || e.spawnT > 0) return false;
          const t = segCircle(b.px, b.py, b.x, b.y, e.x, e.y, e.r + b.r);
          if (t >= 0 && t < bestT) { bestT = t; best = e; }
          return false;
        });
        if (best) {
          b.dead = true;
          const hx = b.px + (b.x - b.px) * bestT, hy = b.py + (b.y - b.py) * bestT;
          const sp = Math.hypot(b.vx, b.vy) || 1;
          this.hitEnemy(best, b.dmg, b.vx / sp, b.vy / sp, hx, hy);
        }
      }
      compact(this.bullets, b => b.dead);
    }

    updateEnemyBullets(dt) {
      const p = this.player;
      for (const b of this.enemyBullets) {
        b.px = b.x; b.py = b.y;
        b.x += b.vx * dt; b.y += b.vy * dt;
        b.life -= dt;
        if (b.life <= 0 || b.x < -30 || b.x > W + 30 || b.y < -30 || b.y > H + 30) { b.dead = true; continue; }
        if (this.over) continue;
        if (segCircle(b.px, b.py, b.x, b.y, p.x, p.y, p.r * 0.8 + b.r) >= 0) {
          if (this.damagePlayer(b.dmg)) {
            b.dead = true;
            for (let i = 0; i < 6; i++) this.particle(b.x, b.y, rand(-120, 120), rand(-120, 120), 0.3, 3, '#ff9a3d');
          }
        }
      }
      compact(this.enemyBullets, b => b.dead);
    }

    contactDamage() {
      const p = this.player;
      this.grid.query(p.x - QUERY_PAD - p.r, p.y - QUERY_PAD - p.r, p.x + QUERY_PAD + p.r, p.y + QUERY_PAD + p.r, e => {
        if (e.dead || e.spawnT > 0) return false;
        const dx = e.x - p.x, dy = e.y - p.y, min = e.r + p.r * 0.85;
        if (dx * dx + dy * dy < min * min) {
          if (this.damagePlayer(e.damage)) {
            const d = Math.hypot(dx, dy) || 1, kb = 260 / e.mass;
            e.kvx += (dx / d) * kb; e.kvy += (dy / d) * kb;
          }
        }
        return false;
      });
    }

    hitEnemy(e, dmg, dirx, diry, hx, hy) {
      if (e.dead) return;
      e.hp -= dmg;
      e.flash = 0.09;
      const kb = 120 / e.mass;
      e.kvx += dirx * kb; e.kvy += diry * kb;
      const col = ENEMY_COLORS[e.type];
      for (let i = 0; i < 4; i++) this.particle(hx, hy, -dirx * rand(40, 200) + rand(-90, 90), -diry * rand(40, 200) + rand(-90, 90), rand(0.15, 0.35), rand(1.5, 3), i % 2 ? '#ffffff' : col);
      this.emit('hit');
      if (e.hp <= 0) this.killEnemy(e);
    }

    killEnemy(e) {
      if (e.dead) return; // never reward twice
      e.dead = true;
      e.hp = 0;
      const d = CFG.ENEMIES[e.type];
      this.score += d.score;
      this.kills++;
      const col = ENEMY_COLORS[e.type];
      const n = e.type === 'boss' ? 90 : Math.round(10 + e.r);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, s = rand(40, e.type === 'boss' ? 520 : 280);
        this.particle(e.x, e.y, Math.cos(a) * s, Math.sin(a) * s, rand(0.3, e.type === 'boss' ? 1.3 : 0.7), rand(2, e.type === 'boss' ? 6 : 4), i % 3 ? col : '#ffffff');
      }
      this.ring(e.x, e.y, e.r * 3, col);
      this.effects.push({ kind: 'text', x: e.x, y: e.y - e.r, text: '+' + d.score, life: 0.8, max: 0.8, color: col });
      if (e.type === 'boss') {
        this.addShake(16);
        this.ring(e.x, e.y, 420, '#ffffff');
        this.enemyBullets.length = 0;
        this.emit('bossKill');
      } else {
        this.emit('kill', e.type);
      }
      this.addXp(d.xp);
    }

    addXp(amount) {
      const p = this.player;
      p.xp += amount;
      while (p.xp >= p.xpNext) {  // carry the remainder across multiple level-ups
        p.xp -= p.xpNext;
        p.level++;
        p.xpNext = LS.xpForLevel(p.level);
        this.pendingLevels++;
        this.emit('levelUp', p.level);
      }
    }

    applyUpgrade(id) {
      const up = LS.UPGRADES.find(u => u.id === id);
      if (!up || this.pendingLevels <= 0) return false;
      up.apply(this.player);
      this.pendingLevels--;
      return true;
    }

    isInvulnerable() { const p = this.player; return p.invuln > 0 || p.dashT > 0; }

    damagePlayer(amount) {
      const p = this.player;
      if (this.over || this.isInvulnerable()) return false;
      p.hp = Math.max(0, p.hp - amount);
      p.invuln = CFG.PLAYER.hitInvuln;
      this.hurtFlash = 1;
      this.addShake(6);
      this.emit('hurt');
      for (let i = 0; i < 12; i++) this.particle(p.x, p.y, rand(-200, 200), rand(-200, 200), rand(0.2, 0.5), rand(2, 4), '#ff3d6e');
      if (p.hp <= 0) {
        this.over = true;
        this.addShake(14);
        for (let i = 0; i < 80; i++) { const a = Math.random() * TAU, s = rand(50, 420); this.particle(p.x, p.y, Math.cos(a) * s, Math.sin(a) * s, rand(0.5, 1.4), rand(2, 5), i % 2 ? '#3df5ff' : '#ffffff'); }
        this.ring(p.x, p.y, 300, '#3df5ff');
        this.emit('gameOver');
      }
      return true;
    }

    /* --------------------------------------------------------------------- fx */
    addShake(v) { this.shake = Math.min(16, Math.max(this.shake, v)); }

    particle(x, y, vx, vy, life, size, color) {
      if (this.particles.length >= CFG.MAX_PARTICLES) return;
      this.particles.push({ x, y, vx, vy, life, max: life, size, color });
    }

    ring(x, y, r, color) { this.effects.push({ kind: 'ring', x, y, r, color, life: 0.45, max: 0.45 }); }

    updateFx(dt) {
      const drag = Math.exp(-3 * dt);
      for (const q of this.particles) { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= drag; q.vy *= drag; q.life -= dt; }
      compact(this.particles, q => q.life <= 0);
      for (const f of this.effects) { f.life -= dt; if (f.kind === 'text') f.y -= 40 * dt; }
      compact(this.effects, f => f.life <= 0);
      for (const g of this.ghosts) g.life -= dt;
      compact(this.ghosts, g => g.life <= 0);
      this.shake = Math.max(0, this.shake - dt * 40);
      this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3);
    }
  }

  const ENEMY_COLORS = { hunter: '#ff3d6e', runner: '#ffd23d', tank: '#b06bff', shooter: '#ff8a1f', boss: '#ff2a4a' };

  Object.assign(LS, { Game, segCircle, compact, ENEMY_COLORS });
})(typeof window !== 'undefined' ? window : globalThis);
