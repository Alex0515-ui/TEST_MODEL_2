/* Last Stand — canvas renderer. Reads game state, never mutates gameplay.
 * The arena (fixed world size) is letterboxed to fit the window; glow-heavy shapes are
 * pre-rendered into cached sprites so hundreds of enemies stay cheap to draw. */
(function (root) {
  'use strict';
  const LS = root.LS;
  const W = LS.CONFIG.ARENA_W, H = LS.CONFIG.ARENA_H;
  const TAU = Math.PI * 2;
  const COL = LS.ENEMY_COLORS;
  const CYAN = '#3df5ff';

  function poly(ctx, pts) { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); }
  function ngon(ctx, n, r, rot = 0) { const pts = []; for (let i = 0; i < n; i++) { const a = rot + (i / n) * TAU; pts.push(Math.cos(a) * r, Math.sin(a) * r); } poly(ctx, pts); }

  /* Shape painters in local space, facing +x. `c` is the neon colour. */
  const SHAPES = {
    hunter(ctx, r, c) {
      poly(ctx, [r * 1.15, 0, -r * 0.8, r * 0.85, -r * 0.35, 0, -r * 0.8, -r * 0.85]);
      ctx.fillStyle = 'rgba(60,8,24,0.9)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 0.2, 0, r * 0.22, 0, TAU); ctx.fillStyle = c; ctx.fill();
    },
    runner(ctx, r, c) {
      poly(ctx, [r * 1.4, 0, 0, r * 0.55, -r * 1.0, r * 0.9, -r * 0.55, 0, -r * 1.0, -r * 0.9, 0, -r * 0.55]);
      ctx.fillStyle = 'rgba(60,46,6,0.9)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 0.2, 0); ctx.lineTo(r * 0.9, 0); ctx.strokeStyle = '#fff6c8'; ctx.lineWidth = 2; ctx.stroke();
    },
    tank(ctx, r, c) {
      ngon(ctx, 8, r, Math.PI / 8);
      ctx.fillStyle = 'rgba(34,14,60,0.95)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 3.5; ctx.stroke();
      ngon(ctx, 8, r * 0.68, Math.PI / 8); ctx.strokeStyle = 'rgba(176,107,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.68, Math.sin(a) * r * 0.68); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); ctx.stroke(); }
      ctx.fillStyle = c; ctx.fillRect(-r * 0.22, -r * 0.22, r * 0.44, r * 0.44);
      ctx.fillRect(r * 0.3, -r * 0.1, r * 0.5, r * 0.2);
    },
    shooter(ctx, r, c) {
      ctx.fillStyle = '#ffcf9e'; ctx.fillRect(r * 0.3, -r * 0.18, r * 0.95, r * 0.36);
      poly(ctx, [r, 0, 0, r, -r, 0, 0, -r]);
      ctx.fillStyle = 'rgba(60,28,4,0.92)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, TAU); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.18, 0, TAU); ctx.fillStyle = c; ctx.fill();
    },
  };

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.scale = 1; this.offX = 0; this.offY = 0; this.dpr = 1;
      this.sprites = {};
      this.bg = document.createElement('canvas');
      this.t = 0;
      this.resize();
    }

    resize() {
      const dpr = Math.min(root.devicePixelRatio || 1, 2.5);
      const cw = root.innerWidth, ch = root.innerHeight;
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
      this.canvas.style.width = cw + 'px';
      this.canvas.style.height = ch + 'px';
      const pad = 16;
      this.scale = Math.min((cw - pad * 2) / W, (ch - pad * 2) / H);
      this.offX = (cw - W * this.scale) / 2;
      this.offY = (ch - H * this.scale) / 2;
      this.dpr = dpr;
      this.cw = cw; this.ch = ch;
      this.buildBackground();
      this.buildSprites();
    }

    /** Client (CSS pixel) coordinates → arena coordinates. */
    toWorld(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      return { x: (clientX - rect.left - this.offX) / this.scale, y: (clientY - rect.top - this.offY) / this.scale };
    }

    buildBackground() {
      const k = this.scale * this.dpr;
      const bg = this.bg;
      bg.width = Math.max(1, Math.round(W * k)); bg.height = Math.max(1, Math.round(H * k));
      const g = bg.getContext('2d');
      g.setTransform(k, 0, 0, k, 0, 0);
      const grad = g.createRadialGradient(W / 2, H / 2, 50, W / 2, H / 2, W * 0.7);
      grad.addColorStop(0, '#0d1626'); grad.addColorStop(0.6, '#080e1a'); grad.addColorStop(1, '#04060c');
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      // fine + major grid
      g.lineWidth = 1;
      for (let x = 0; x <= W; x += 40) { g.strokeStyle = x % 200 === 0 ? 'rgba(61,245,255,0.13)' : 'rgba(61,245,255,0.045)'; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
      for (let y = 0; y <= H; y += 40) { g.strokeStyle = y % 200 === 0 ? 'rgba(61,245,255,0.13)' : 'rgba(61,245,255,0.045)'; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      for (let x = 200; x < W; x += 200) for (let y = 200; y < H; y += 200) { g.fillStyle = 'rgba(61,245,255,0.35)'; g.fillRect(x - 2, y - 2, 4, 4); }
      // central sigil
      g.strokeStyle = 'rgba(255,61,110,0.08)'; g.lineWidth = 3;
      g.beginPath(); g.arc(W / 2, H / 2, 180, 0, TAU); g.stroke();
      g.beginPath(); g.arc(W / 2, H / 2, 120, 0, TAU); g.stroke();
      g.save(); g.translate(W / 2, H / 2);
      ngon(g, 6, 240, 0); g.strokeStyle = 'rgba(61,245,255,0.06)'; g.stroke();
      g.restore();
      // vignette
      const v = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = v; g.fillRect(0, 0, W, H);
      // corner brackets
      g.strokeStyle = 'rgba(61,245,255,0.5)'; g.lineWidth = 3;
      const L = 60;
      [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]].forEach(([x, y, sx, sy]) => {
        g.beginPath(); g.moveTo(x + sx * 8, y + sy * (8 + L)); g.lineTo(x + sx * 8, y + sy * 8); g.lineTo(x + sx * (8 + L), y + sy * 8); g.stroke();
      });
    }

    buildSprites() {
      const k = Math.min(3, Math.max(1, this.scale * this.dpr));
      const make = (type, flash) => {
        const r = LS.CONFIG.ENEMIES[type].radius, pad = 18, size = Math.ceil((r * 1.5 + pad) * 2);
        const cv = document.createElement('canvas');
        cv.width = cv.height = Math.ceil(size * k);
        const g = cv.getContext('2d');
        g.setTransform(k, 0, 0, k, cv.width / 2, cv.height / 2);
        g.shadowColor = flash ? '#ffffff' : COL[type]; g.shadowBlur = 14;
        SHAPES[type](g, r, flash ? '#ffffff' : COL[type]);
        if (flash) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(-size, -size, size * 2, size * 2); }
        return { cv, size };
      };
      for (const t of Object.keys(SHAPES)) this.sprites[t] = { n: make(t, false), f: make(t, true) };
      // enemy bullet glow sprite
      const eb = document.createElement('canvas'); const s = 32; eb.width = eb.height = Math.ceil(s * k);
      const g = eb.getContext('2d'); g.setTransform(k, 0, 0, k, eb.width / 2, eb.height / 2);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,190,90,1)'); gr.addColorStop(0.5, 'rgba(255,110,40,0.55)'); gr.addColorStop(1, 'rgba(255,60,20,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 16, 0, TAU); g.fill();
      this.sprites.ebullet = { cv: eb, size: s };
    }

    render(game, dt, view) {
      this.t += dt;
      const ctx = this.ctx, k = this.scale * this.dpr;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#03050a';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      let sx = 0, sy = 0;
      if (game.shake > 0 && view.shake) { sx = (Math.random() * 2 - 1) * game.shake; sy = (Math.random() * 2 - 1) * game.shake; }
      ctx.setTransform(k, 0, 0, k, (this.offX + sx * this.scale) * this.dpr, (this.offY + sy * this.scale) * this.dpr);

      // arena frame glow
      ctx.save();
      ctx.shadowColor = CYAN; ctx.shadowBlur = 24;
      ctx.strokeStyle = 'rgba(61,245,255,0.85)'; ctx.lineWidth = 3;
      ctx.strokeRect(-2, -2, W + 4, H + 4);
      ctx.restore();
      ctx.drawImage(this.bg, 0, 0, W, H);

      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      this.drawTelegraphs(ctx, game);
      this.drawGhosts(ctx, game);
      this.drawEnemies(ctx, game);
      if (!game.over) this.drawPlayer(ctx, game);
      this.drawBullets(ctx, game);
      this.drawParticles(ctx, game);
      this.drawEffects(ctx, game);
      ctx.restore();

      if (view.showCursor) this.drawCrosshair(ctx, view.aimX, view.aimY, game);

      // damage vignette (screen space)
      if (game.hurtFlash > 0) {
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const g = ctx.createRadialGradient(this.cw / 2, this.ch / 2, Math.min(this.cw, this.ch) * 0.3, this.cw / 2, this.ch / 2, Math.max(this.cw, this.ch) * 0.7);
        g.addColorStop(0, 'rgba(255,30,70,0)'); g.addColorStop(1, `rgba(255,30,70,${0.45 * game.hurtFlash})`);
        ctx.fillStyle = g; ctx.fillRect(0, 0, this.cw, this.ch);
      }
    }

    drawTelegraphs(ctx, game) {
      const t = this.t;
      for (const e of game.enemies) {
        if (e.dead) continue;
        if (e.spawnT > 0) { // spawn portal
          const total = e.type === 'boss' ? 1.4 : LS.CONFIG.SPAWN_TELEGRAPH;
          const prog = 1 - e.spawnT / total;
          ctx.globalAlpha = 0.35 + 0.5 * prog;
          ctx.strokeStyle = COL[e.type]; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (2.2 - 1.2 * prog), 0, TAU); ctx.stroke();
          ctx.setLineDash([6, 6]); ctx.lineDashOffset = -t * 40;
          ctx.beginPath(); ctx.arc(e.x, e.y, e.r * (1.4 - 0.4 * prog), 0, TAU); ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          continue;
        }
        if (e.type === 'shooter' && e.fireT < 0.5 && !game.over) {
          const a = Math.atan2(game.player.y - e.y, game.player.x - e.x);
          const p = 1 - e.fireT / 0.5;
          ctx.strokeStyle = `rgba(255,138,31,${0.12 + 0.3 * p})`; ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 8]);
          ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + Math.cos(a) * 300, e.y + Math.sin(a) * 300); ctx.stroke();
          ctx.setLineDash([]);
        }
        if (e.type === 'boss') {
          if (e.state === 'chargeWarn') {
            const locked = e.stateT <= 0.35;
            const len = LS.CONFIG.ENEMIES.boss.chargeDist + e.r;
            ctx.save();
            ctx.translate(e.x, e.y); ctx.rotate(Math.atan2(e.chargeDy, e.chargeDx));
            const pulse = 0.5 + 0.5 * Math.sin(t * (locked ? 40 : 18));
            ctx.fillStyle = `rgba(255,42,74,${0.10 + 0.14 * pulse})`;
            ctx.fillRect(0, -e.r, len, e.r * 2);
            ctx.strokeStyle = `rgba(255,42,74,${0.5 + 0.4 * pulse})`; ctx.lineWidth = 2;
            ctx.strokeRect(0, -e.r, len, e.r * 2);
            ctx.fillStyle = `rgba(255,120,140,${0.5 + 0.4 * pulse})`;
            for (let x = e.r + 30; x < len; x += 70) poly(ctx, [x + 16, 0, x - 6, -14, x - 6, 14]), ctx.fill();
            ctx.restore();
          } else if (e.state === 'radialWarn') {
            const p = 1 - e.stateT / 0.8;
            ctx.strokeStyle = `rgba(255,42,74,${0.3 + 0.6 * p})`; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(e.x, e.y, e.r + 10 + 60 * (1 - p), 0, TAU); ctx.stroke();
            ctx.strokeStyle = `rgba(255,42,74,${0.15 * p})`; ctx.lineWidth = 1;
            ctx.beginPath();
            for (let i = 0; i < 14; i++) { const a = e.rot * 0.2 + (i / 14) * TAU; ctx.moveTo(e.x + Math.cos(a) * e.r, e.y + Math.sin(a) * e.r); ctx.lineTo(e.x + Math.cos(a) * (e.r + 160), e.y + Math.sin(a) * (e.r + 160)); }
            ctx.stroke();
          }
        }
      }
    }

    drawGhosts(ctx, game) {
      ctx.globalCompositeOperation = 'lighter';
      for (const g of game.ghosts) {
        ctx.globalAlpha = (g.life / 0.25) * 0.35;
        ctx.fillStyle = CYAN;
        ctx.beginPath(); ctx.arc(g.x, g.y, 15, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawEnemies(ctx, game) {
      for (const e of game.enemies) {
        if (e.dead || e.spawnT > 0) continue;
        if (e.type === 'boss') { this.drawBoss(ctx, e); continue; }
        const sp = this.sprites[e.type], s = e.flash > 0 ? sp.f : sp.n;
        const rot = e.type === 'tank' ? e.angle : e.angle;
        ctx.save();
        ctx.translate(e.x, e.y); ctx.rotate(rot);
        if (e.type === 'runner') ctx.scale(1 + Math.sin(e.t * 20) * 0.06, 1);
        ctx.drawImage(s.cv, -s.size / 2, -s.size / 2, s.size, s.size);
        if (e.type === 'shooter' && e.fireT < 0.5) {
          const p = 1 - e.fireT / 0.5;
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = `rgba(255,170,80,${0.4 + 0.6 * p})`;
          ctx.beginPath(); ctx.arc(e.r * 1.3, 0, 2 + 5 * p, 0, TAU); ctx.fill();
        }
        ctx.restore();
        if (e.hp < e.maxHp && e.type === 'tank') {
          const w = e.r * 2;
          ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w, 4);
          ctx.fillStyle = COL.tank; ctx.fillRect(e.x - w / 2, e.y - e.r - 12, w * (e.hp / e.maxHp), 4);
        }
      }
    }

    drawBoss(ctx, e) {
      const r = e.r, t = this.t, flash = e.flash > 0;
      const c = flash ? '#ffffff' : COL.boss;
      const enraged = e.hp < e.maxHp * 0.5;
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.shadowColor = c; ctx.shadowBlur = 30;
      // outer rotating spikes
      ctx.save(); ctx.rotate(e.rot);
      const pts = [];
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, rr = i % 2 ? r * 0.92 : r * 1.25; pts.push(Math.cos(a) * rr, Math.sin(a) * rr); }
      poly(ctx, pts); ctx.fillStyle = 'rgba(50,4,14,0.95)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.stroke();
      ctx.restore();
      // counter-rotating hex
      ctx.save(); ctx.rotate(-e.rot * 1.6);
      ngon(ctx, 6, r * 0.7); ctx.strokeStyle = enraged ? '#ffd23d' : '#ff8aa0'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.restore();
      ctx.shadowBlur = 0;
      // eye facing the player
      ctx.rotate(e.angle);
      ctx.fillStyle = '#1a0006'; ctx.beginPath(); ctx.arc(0, 0, r * 0.45, 0, TAU); ctx.fill();
      const pulse = 0.7 + 0.3 * Math.sin(t * (enraged ? 14 : 6));
      ctx.fillStyle = flash ? '#fff' : `rgba(255,${enraged ? 210 : 60},${enraged ? 61 : 90},${pulse})`;
      ctx.beginPath(); ctx.arc(r * 0.12, 0, r * 0.26, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(r * 0.2, 0, r * 0.09, 0, TAU); ctx.fill();
      ctx.restore();
    }

    drawPlayer(ctx, game) {
      const p = game.player, t = this.t;
      const blink = p.invuln > 0 && p.dashT <= 0 && Math.floor(t * 30) % 2 === 0;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = blink ? 0.35 : 1;
      // aura
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 40);
      g.addColorStop(0, 'rgba(61,245,255,0.35)'); g.addColorStop(1, 'rgba(61,245,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 40, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      // rotating shield ring
      ctx.strokeStyle = 'rgba(61,245,255,0.45)'; ctx.lineWidth = 1.5;
      ctx.setLineDash([10, 8]); ctx.lineDashOffset = -t * 30;
      ctx.beginPath(); ctx.arc(0, 0, p.r + 8, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      ctx.rotate(p.aim);
      const rec = p.recoil * 3;
      // gun barrels (one per pellet up to 3 visible)
      ctx.shadowColor = CYAN; ctx.shadowBlur = 12;
      ctx.fillStyle = '#c9fbff';
      const barrels = Math.min(3, 1 + p.extraShots);
      for (let i = 0; i < barrels; i++) { const off = (i - (barrels - 1) / 2) * 6; ctx.fillRect(6 - rec, off - 2.5, 22, 5); }
      // body
      poly(ctx, [p.r * 1.05, 0, p.r * 0.35, p.r * 0.95, -p.r * 0.85, p.r * 0.7, -p.r * 0.55, 0, -p.r * 0.85, -p.r * 0.7, p.r * 0.35, -p.r * 0.95]);
      ctx.fillStyle = '#0a2a33'; ctx.fill();
      ctx.strokeStyle = CYAN; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(p.r * 0.15, 0, 4, 0, TAU); ctx.fill();
      // thruster
      if (p.moving || p.dashT > 0) {
        ctx.globalCompositeOperation = 'lighter';
        const fl = (p.dashT > 0 ? 18 : 8) + Math.random() * 5;
        ctx.fillStyle = 'rgba(61,245,255,0.7)';
        poly(ctx, [-p.r * 0.6, -4, -p.r * 0.6 - fl, 0, -p.r * 0.6, 4]); ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawBullets(ctx, game) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      // player bullets: trails batched into one path per pass
      ctx.strokeStyle = 'rgba(61,245,255,0.35)'; ctx.lineWidth = 7;
      ctx.beginPath();
      for (const b of game.bullets) { ctx.moveTo(b.x - b.vx * 0.035, b.y - b.vy * 0.035); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      ctx.strokeStyle = '#e8feff'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (const b of game.bullets) { ctx.moveTo(b.x - b.vx * 0.018, b.y - b.vy * 0.018); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      // enemy bullets
      const s = this.sprites.ebullet;
      for (const b of game.enemyBullets) {
        const sz = s.size * (b.r / 6) * 0.9;
        ctx.drawImage(s.cv, b.x - sz / 2, b.y - sz / 2, sz, sz);
      }
      ctx.globalCompositeOperation = 'source-over';
      // crisp core outline so enemy bullets read clearly over effects
      ctx.strokeStyle = 'rgba(255,240,220,0.9)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const b of game.enemyBullets) { ctx.moveTo(b.x + b.r * 0.7, b.y); ctx.arc(b.x, b.y, b.r * 0.7, 0, TAU); }
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    drawParticles(ctx, game) {
      ctx.globalCompositeOperation = 'lighter';
      for (const q of game.particles) {
        const a = q.life / q.max;
        ctx.globalAlpha = a;
        ctx.fillStyle = q.color;
        const s = q.size * (0.5 + 0.5 * a);
        ctx.fillRect(q.x - s / 2, q.y - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawEffects(ctx, game) {
      for (const f of game.effects) {
        const a = f.life / f.max;
        if (f.kind === 'ring') {
          ctx.globalAlpha = a * 0.8;
          ctx.strokeStyle = f.color; ctx.lineWidth = 3 * a + 1;
          ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1 - a * 0.85), 0, TAU); ctx.stroke();
        } else if (f.kind === 'muzzle') {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = a;
          ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.a);
          ctx.fillStyle = '#bffcff';
          poly(ctx, [0, -6, 16, 0, 0, 6, -3, 0]); ctx.fill();
          ctx.beginPath(); ctx.arc(0, 0, 6, 0, TAU); ctx.fillStyle = 'rgba(61,245,255,0.6)'; ctx.fill();
          ctx.restore();
          ctx.globalCompositeOperation = 'source-over';
        } else if (f.kind === 'text') {
          ctx.globalAlpha = Math.min(1, a * 1.5);
          ctx.fillStyle = f.color; ctx.font = '600 14px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(f.text, f.x, f.y);
        }
      }
      ctx.globalAlpha = 1;
    }

    drawCrosshair(ctx, x, y, game) {
      const r = 11, spin = this.t * 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.strokeStyle = 'rgba(61,245,255,0.95)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
      ctx.rotate(spin * 0.2);
      ctx.beginPath();
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; ctx.moveTo(Math.cos(a) * (r - 4), Math.sin(a) * (r - 4)); ctx.lineTo(Math.cos(a) * (r + 6), Math.sin(a) * (r + 6)); }
      ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    }
  }

  LS.Renderer = Renderer;
})(typeof window !== 'undefined' ? window : globalThis);
