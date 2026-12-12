/* Last Stand — application shell: input, screens, HUD, persistence and the single
 * requestAnimationFrame loop. Created once; restarting only resets game state. */
(function (root) {
  'use strict';
  const LS = root.LS;
  const CFG = LS.CONFIG;
  const $ = id => document.getElementById(id);
  const STORE_BEST = 'lastStand.best', STORE_SOUND = 'lastStand.sound', STORE_SHAKE = 'lastStand.shake';

  const storage = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch (_) { return fallback; } },
    set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) { /* private mode / disabled */ } },
  };

  const ICONS = {
    damage: '<path d="M12 2l3 7h7l-5.5 4.5 2 7.5L12 16.5 5.5 21l2-7.5L2 9h7z"/>',
    fireRate: '<path d="M4 7h10M4 12h14M4 17h10"/><path d="M17 5l4 2-4 2M19 10l3 2-3 2M17 15l4 2-4 2"/>',
    speed: '<path d="M3 17h6M2 12h8M3 7h6"/><path d="M12 5l9 7-9 7z"/>',
    maxHp: '<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/><path d="M12 9v6M9 12h6"/>',
    heal: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',
    dash: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    bulletSpeed: '<path d="M3 12h10"/><path d="M13 8h4a4 4 0 0 1 0 8h-4z"/><path d="M3 8h6M3 16h6"/>',
    multishot: '<path d="M4 20L12 4l8 16"/><path d="M12 4v16"/><circle cx="12" cy="4" r="1.5"/>',
  };

  /* ------------------------------------------------------------------ state */
  const canvas = $('game');
  const renderer = new LS.Renderer(canvas);
  const game = new LS.Game();
  const sfx = new LS.Sfx(storage.get(STORE_SOUND, true));
  let shakeOn = storage.get(STORE_SHAKE, true);
  let best = storage.get(STORE_BEST, null);
  let state = 'menu';            // menu | playing | paused | levelup | gameover
  let deathTimer = 0;
  let offered = [];
  let pickArmedAt = 0;

  const input = { up: false, down: false, left: false, right: false, fire: false, dash: false, aimX: CFG.ARENA_W / 2 + 100, aimY: CFG.ARENA_H / 2, clientX: -1, clientY: -1 };

  /* ------------------------------------------------------------------ input */
  const KEYMAP = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right' };

  window.addEventListener('keydown', e => {
    sfx.unlock();
    const dir = KEYMAP[e.code];
    if (dir) { input[dir] = true; if (state === 'playing') e.preventDefault(); return; }
    if (e.code === 'Space') { e.preventDefault(); if (state === 'playing' && !e.repeat) input.dash = true; return; }
    if (e.code === 'Escape') { if (state === 'playing') pause(); else if (state === 'paused') resume(); return; }
    if (e.code === 'KeyM') { toggleSound(); return; }
    if (state === 'levelup' && /^Digit[123]$/.test(e.code)) pick(+e.code.slice(5) - 1);
  });
  window.addEventListener('keyup', e => { const dir = KEYMAP[e.code]; if (dir) input[dir] = false; });
  window.addEventListener('mousemove', e => { input.clientX = e.clientX; input.clientY = e.clientY; });
  canvas.addEventListener('mousedown', e => { sfx.unlock(); if (e.button === 0 && state === 'playing') input.fire = true; });
  window.addEventListener('mouseup', e => { if (e.button === 0) input.fire = false; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('pointerdown', () => sfx.unlock());
  window.addEventListener('blur', () => { clearInput(); if (state === 'playing') pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearInput(); if (state === 'playing') pause(); } });
  window.addEventListener('resize', () => renderer.resize());

  function clearInput() { input.up = input.down = input.left = input.right = input.fire = input.dash = false; }

  /* ---------------------------------------------------------------- screens */
  const screens = ['menu', 'pause', 'levelup', 'gameover'];
  function show(name) {
    for (const s of screens) $(s).classList.toggle('visible', s === name);
    $('hud').classList.toggle('visible', name !== 'menu');
    document.body.classList.toggle('in-play', name === null);
  }

  function setState(s) {
    state = s;
    show({ menu: 'menu', playing: null, paused: 'pause', levelup: 'levelup', gameover: 'gameover' }[s]);
  }

  function startGame() {
    sfx.unlock();
    sfx.play('click');
    game.reset();
    clearInput();
    deathTimer = 0;
    hudCache = {};
    $('banner').className = 'banner';
    setState('playing');
    banner('GET READY', 'Survive the waves', 'cyan');
  }

  function pause() { if (state !== 'playing') return; clearInput(); setState('paused'); }
  function resume() { if (state !== 'paused') return; clearInput(); setState('playing'); }
  function toMenu() { game.reset(); clearInput(); setState('menu'); renderBest(); }

  function toggleSound() {
    sfx.setEnabled(!sfx.enabled);
    storage.set(STORE_SOUND, sfx.enabled);
    renderSoundButtons();
    sfx.play('click');
  }
  function renderSoundButtons() {
    document.querySelectorAll('[data-action="sound"]').forEach(b => { b.textContent = 'Sound: ' + (sfx.enabled ? 'On' : 'Off'); b.classList.toggle('off', !sfx.enabled); });
    document.querySelectorAll('[data-action="shake"]').forEach(b => { b.textContent = 'Screen Shake: ' + (shakeOn ? 'On' : 'Off'); b.classList.toggle('off', !shakeOn); });
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const a = btn.dataset.action;
    if (a === 'play' || a === 'restart') startGame();
    else if (a === 'resume') resume();
    else if (a === 'menu') toMenu();
    else if (a === 'sound') toggleSound();
    else if (a === 'shake') { shakeOn = !shakeOn; storage.set(STORE_SHAKE, shakeOn); renderSoundButtons(); }
    else if (a === 'pick') pick(+btn.dataset.index);
  });

  /* --------------------------------------------------------------- level up */
  function openLevelUp() {
    offered = LS.rollUpgrades(game.player, 3);
    if (offered.length === 0) { game.pendingLevels = 0; return; }
    const p = game.player;
    $('lvl-num').textContent = p.level - game.pendingLevels + 1;
    $('cards').innerHTML = offered.map((u, i) => `
      <button class="card" data-action="pick" data-index="${i}" style="animation-delay:${i * 70}ms">
        <span class="key">${i + 1}</span>
        <svg viewBox="0 0 24 24" class="icon">${ICONS[u.id]}</svg>
        <span class="card-name">${u.name}</span>
        <span class="card-desc">${u.desc}</span>
        <span class="card-detail">${u.detail(p)}</span>
      </button>`).join('');
    pickArmedAt = performance.now() + 250; // ignore accidental clicks right as it opens
    clearInput();
    setState('levelup');
  }

  function pick(i) {
    if (state !== 'levelup' || performance.now() < pickArmedAt || !offered[i]) return;
    const id = offered[i].id;
    offered = [];               // one choice per level-up
    game.applyUpgrade(id);
    sfx.play('click');
    if (game.pendingLevels > 0) openLevelUp();
    else setState('playing');
  }

  /* -------------------------------------------------------------- game over */
  function finishGame() {
    const result = { score: game.score, wave: game.wave, time: game.time, level: game.player.level, kills: game.kills };
    const isRecord = !best || result.score > best.score;
    if (isRecord) { best = result; storage.set(STORE_BEST, best); }
    $('go-score').textContent = result.score.toLocaleString('en-US');
    $('go-wave').textContent = result.wave;
    $('go-time').textContent = fmtTime(result.time);
    $('go-kills').textContent = result.kills;
    $('go-level').textContent = result.level;
    $('go-best').textContent = best.score.toLocaleString('en-US') + ' · wave ' + best.wave;
    $('go-record').classList.toggle('visible', isRecord && result.score > 0);
    setState('gameover');
  }

  function renderBest() {
    $('menu-best').textContent = best ? `${best.score.toLocaleString('en-US')}  ·  Wave ${best.wave}  ·  ${fmtTime(best.time)}` : 'No record yet';
  }

  /* -------------------------------------------------------------------- HUD */
  let hudCache = {};
  function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
  function setStyle(id, prop, v) { const k = id + prop; if (hudCache[k] !== v) { hudCache[k] = v; $(id).style[prop] = v; } }
  function fmtTime(t) { const s = Math.floor(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

  function updateHud() {
    const p = game.player;
    setText('hp-text', `${Math.ceil(p.hp)} / ${p.maxHp}`);
    setStyle('hp-fill', 'width', (100 * p.hp / p.maxHp).toFixed(1) + '%');
    setText('lvl', 'LV ' + p.level);
    setStyle('xp-fill', 'width', (100 * p.xp / p.xpNext).toFixed(1) + '%');
    setText('xp-text', `${Math.floor(p.xp)} / ${p.xpNext} XP`);
    setText('wave', game.wave || '–');
    setText('enemies', game.waveState === 'break' ? '–' : String(game.remaining));
    setText('score', game.score.toLocaleString('en-US'));
    setText('time', fmtTime(game.time));
    const dashFrac = p.dashCooldown > 0 ? 1 - p.dashCd / p.dashCooldown : 1;
    setStyle('dash', '--p', (dashFrac * 360).toFixed(0) + 'deg');
    setText('dash-label', p.dashCd > 0 ? p.dashCd.toFixed(1) : 'READY');
    $('dash').classList.toggle('ready', p.dashCd <= 0);
    $('hp-box').classList.toggle('low', p.hp / p.maxHp < 0.3);
    const boss = game.boss;
    $('bossbar').classList.toggle('visible', !!boss);
    if (boss) setStyle('boss-fill', 'width', (100 * Math.max(0, boss.hp) / boss.maxHp).toFixed(1) + '%');
    if (game.waveState === 'break' && game.wave > 0 && state === 'playing') setText('countdown', `Next wave in ${Math.ceil(game.breakTimer)}`);
    else setText('countdown', '');
  }

  function banner(title, sub, tone) {
    const b = $('banner');
    $('banner-title').textContent = title;
    $('banner-sub').textContent = sub;
    b.className = 'banner';
    void b.offsetWidth; // restart CSS animation
    b.className = 'banner show ' + (tone || '');
  }

  /* ----------------------------------------------------------------- events */
  function drainEvents() {
    for (const ev of game.events) {
      switch (ev.type) {
        case 'waveStart': sfx.play('waveStart'); if (ev.data % 5 !== 0) banner('WAVE ' + ev.data, LS.waveEnemyCount(ev.data) + ' hostiles incoming', 'cyan'); break;
        case 'bossSpawn': sfx.play('bossSpawn'); banner('WAVE ' + game.wave + ' — BOSS', 'The Overseer has entered the arena', 'red'); break;
        case 'waveClear': sfx.play('waveClear'); banner('WAVE CLEARED', 'Next wave in ' + CFG.WAVE_BREAK + ' seconds', 'green'); break;
        case 'bossKill': sfx.play('bossKill'); break;
        case 'levelUp': sfx.play('levelUp'); break;
        case 'gameOver': sfx.play('gameOver'); deathTimer = 1.3; break;
        default: sfx.play(ev.type);
      }
    }
    game.events.length = 0;
  }

  /* ------------------------------------------------------------------- loop */
  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = Math.max(0, (now - last) / 1000);
    last = now;
    const dt = Math.min(raw, CFG.MAX_FRAME);

    if (input.clientX >= 0) { const w = renderer.toWorld(input.clientX, input.clientY); input.aimX = w.x; input.aimY = w.y; }

    if (state === 'playing') {
      let left = dt;
      while (left > 1e-6) {           // fixed-size sub-steps: logic is frame-rate independent
        const step = Math.min(left, CFG.MAX_STEP);
        game.update(step, input);
        left -= step;
      }
      drainEvents();
      if (game.over) {
        deathTimer -= dt;
        if (deathTimer <= 0) finishGame();
      } else if (game.pendingLevels > 0) {
        openLevelUp();
      }
    }
    renderer.render(game, state === 'playing' ? dt : 0, { shake: shakeOn, showCursor: state === 'playing', aimX: input.aimX, aimY: input.aimY });
    if (state !== 'menu') updateHud();
  }

  /* -------------------------------------------------------------------- go */
  renderBest();
  renderSoundButtons();
  setState('menu');
  requestAnimationFrame(frame);

  // exposed for console debugging / automated smoke checks
  LS.app = { game, input, get state() { return state; }, startGame, pause, resume, toMenu, pick, renderer };
})(window);
