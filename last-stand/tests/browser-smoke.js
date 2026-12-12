/* Browser smoke test via the Chrome DevTools Protocol — no npm packages (Node >= 22 has WebSocket).
 * Usage: node tests/browser-smoke.js [path-to-chrome] [screenshot-dir]
 * Opens index.html from disk, drives real keyboard/mouse events, checks state + JS errors. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CHROME = process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.argv[3] || null;
const PORT = 9333;
const url = 'file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-smoke-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1400,900', '--autoplay-policy=no-user-gesture-required', '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let ws, seq = 0;
const pending = new Map();
const errors = [];
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + expr + ' → ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description));
  return r.result.value;
}
const key = async (code, k, type = 'both') => {
  if (type !== 'up') await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key: k, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : (k === ' ' ? 32 : 0) });
  if (type !== 'down') await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key: k });
};
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
async function shot(name) {
  if (!SHOTS) return;
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
}

let passed = 0, failed = 0;
function check(name, cond, info) { if (cond) { passed++; console.log('  ok   ' + name); } else { failed++; console.log('  FAIL ' + name + (info !== undefined ? ' — ' + JSON.stringify(info) : '')); } }

async function main() {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); target = list.find(t => t.type === 'page'); } catch (_) { await sleep(200); }
  }
  if (!target) throw new Error('Chrome did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', m => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); }
    else if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception ? msg.params.exceptionDetails.exception.description : msg.params.exceptionDetails.text);
    else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map(a => a.value || a.description).join(' '));
  });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(800);
  console.log('Last Stand browser smoke test');

  check('menu shown on load', await evaluate(`document.getElementById('menu').classList.contains('visible') && LS.app.state === 'menu'`));
  await shot('01-menu');

  // Start via a real click on the Play button
  const playPos = await evaluate(`(() => { const r = document.querySelector('[data-action=play]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await mouse('mousePressed', playPos.x, playPos.y); await mouse('mouseReleased', playPos.x, playPos.y);
  await sleep(200);
  check('Play starts the game', await evaluate(`LS.app.state`) === 'playing');

  // Movement with real key events
  const x0 = await evaluate(`LS.app.game.player.x`);
  await key('KeyD', 'd', 'down'); await sleep(500); await key('KeyD', 'd', 'up');
  const x1 = await evaluate(`LS.app.game.player.x`);
  check('D key moves player right (~115 units in 0.5s)', x1 - x0 > 60 && x1 - x0 < 170, x1 - x0);

  // Aim at canvas coordinates; verify aim conversion
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1300, y: 450 });
  await sleep(100);
  const aim = await evaluate(`({ ax: LS.app.input.aimX, ay: LS.app.input.aimY, w: LS.app.renderer.toWorld(1300, 450) })`);
  check('mouse aim maps to arena coordinates', Math.abs(aim.ax - aim.w.x) < 1e-6 && aim.ax > 1400, aim);

  // Hold fire
  await mouse('mousePressed', 1300, 450); await sleep(1000);
  const shots = await evaluate(`LS.app.game.bullets.length`);
  await mouse('mouseReleased', 1300, 450);
  check('holding LMB fires continuously', shots >= 2, shots);
  await shot('02-shooting');

  // Dash
  await key('Space', ' '); await sleep(60);
  check('Space triggers dash + cooldown', await evaluate(`LS.app.game.player.dashCd > 2`));

  // Wait for wave 1 enemies, check spawn
  await sleep(2500);
  const w1 = await evaluate(`({ wave: LS.app.game.wave, n: LS.app.game.remaining })`);
  check('wave 1 started with 8 hostiles', w1.wave === 1 && w1.n > 0 && w1.n <= 8, w1);
  await shot('03-wave1');

  // Pause: escape stops time
  await key('Escape', 'Escape'); await sleep(100);
  const tA = await evaluate(`LS.app.game.time`); await sleep(500); const tB = await evaluate(`LS.app.game.time`);
  check('Escape pauses and freezes game time', (await evaluate(`LS.app.state`)) === 'paused' && tA === tB, { tA, tB });
  await shot('04-pause');
  await key('Escape', 'Escape'); await sleep(200);
  check('Escape resumes', (await evaluate(`LS.app.state`)) === 'playing');

  // Level up flow
  await evaluate(`LS.app.game.addXp(100 + 125)`); await sleep(150);
  check('level-up screen opens with 3 cards', (await evaluate(`LS.app.state`)) === 'levelup' && (await evaluate(`document.querySelectorAll('.card').length`)) === 3);
  await shot('05-levelup');
  await sleep(300);
  await key('Digit1', '1'); await sleep(100);
  check('second pending level re-offers cards', (await evaluate(`LS.app.state`)) === 'levelup' && (await evaluate(`LS.app.game.pendingLevels`)) === 1);
  await sleep(300);
  const card = await evaluate(`(() => { const r = document.querySelectorAll('.card')[2].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await mouse('mousePressed', card.x, card.y); await mouse('mouseReleased', card.x, card.y); await sleep(100);
  check('clicking a card applies it and resumes', (await evaluate(`LS.app.state`)) === 'playing' && (await evaluate(`LS.app.game.player.level`)) === 3);

  // Boss wave: jump to wave 4 cleared → wave 5
  await evaluate(`(() => { const g = LS.app.game; g.wave = 4; g.toSpawn = 0; g.enemies.length = 0; g.waveState = 'break'; g.breakTimer = 0.05; g.player.hp = 1e6; g.player.maxHp = 1e6; })()`);
  await sleep(2200);
  const boss = await evaluate(`({ wave: LS.app.game.wave, boss: !!LS.app.game.boss, bar: document.getElementById('bossbar').classList.contains('visible') })`);
  check('wave 5 spawns boss and shows its health bar', boss.wave === 5 && boss.boss && boss.bar, boss);
  await sleep(3500);
  await shot('06-boss');
  const bstate = await evaluate(`LS.app.game.boss && LS.app.game.boss.state`);
  check('boss runs its attack state machine', !!bstate, bstate);

  // Stress: 200 enemies, measure frame time
  await evaluate(`(() => { const g = LS.app.game; const T = ['hunter','runner','tank','shooter']; for (let i = 0; i < 200; i++) { const e = g.makeEnemy(T[i % 4], 100 + Math.random() * 1400, 80 + Math.random() * 840); g.enemies.push(e); } g.player.fireRate = 14; g.player.extraShots = 6; })()`);
  await mouse('mousePressed', 1300, 450);
  const perf = await evaluate(`new Promise(res => { const ts = []; let last = performance.now(); function f(now) { ts.push(now - last); last = now; if (ts.length < 120) requestAnimationFrame(f); else { const work = []; const t0 = performance.now(); LS.app.renderer.render(LS.app.game, 0.016, { shake: false, showCursor: true, aimX: 0, aimY: 0 }); work.push(performance.now() - t0); const t1 = performance.now(); for (let i = 0; i < 10; i++) LS.app.game.update(1/60, LS.app.input); res({ avgFrame: ts.slice(10).reduce((a, b) => a + b, 0) / (ts.length - 10), render: work[0], update: (performance.now() - t1) / 10, enemies: LS.app.game.enemies.length, bullets: LS.app.game.bullets.length, particles: LS.app.game.particles.length }); } } requestAnimationFrame(f); })`);
  await mouse('mouseReleased', 1300, 450);
  console.log('       stress:', JSON.stringify(perf));
  check('200+ enemies: render + update under 16ms', perf.render + perf.update < 16, perf);
  await shot('07-stress');

  // Resize + DPR change
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 2, mobile: false });
  await sleep(300);
  const rs = await evaluate(`({ cw: document.getElementById('game').width, ch: document.getElementById('game').height, dpr: LS.app.renderer.dpr, w: LS.app.renderer.toWorld(450, 350) })`);
  check('resize/DPR updates backing store and aim mapping', rs.cw === 1800 && rs.ch === 1400 && Math.abs(rs.w.x - 800) < 1 && Math.abs(rs.w.y - 500) < 1, rs);
  await shot('08-resized');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });

  // Game over + record (first close any level-up the stress kills queued)
  if ((await evaluate(`LS.app.state`)) === 'levelup') { await evaluate(`LS.app.game.pendingLevels = 1`); await sleep(300); await evaluate(`LS.app.pick(0)`); }
  await evaluate(`(() => { const g = LS.app.game; g.enemies.length = 0; g.player.maxHp = 100; g.player.hp = 1; g.player.invuln = 0; g.player.dashT = 0; g.score = 4321; g.damagePlayer(10); })()`);
  await sleep(1800);
  check('game over screen after death', (await evaluate(`LS.app.state`)) === 'gameover');
  const stored = await evaluate(`JSON.parse(localStorage.getItem('lastStand.best'))`);
  check('best score saved to localStorage', stored && stored.score === 4321, stored);
  await shot('09-gameover');

  // Restart resets everything
  const again = await evaluate(`(() => { const r = document.querySelector('#gameover [data-action=restart]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await mouse('mousePressed', again.x, again.y); await mouse('mouseReleased', again.x, again.y); await sleep(200);
  const st = await evaluate(`({ s: LS.app.state, score: LS.app.game.score, hp: LS.app.game.player.hp, lvl: LS.app.game.player.level, wave: LS.app.game.wave, e: LS.app.game.enemies.length, dmg: LS.app.game.player.damage })`);
  check('Play Again fully resets state', st.s === 'playing' && st.score === 0 && st.hp === 100 && st.lvl === 1 && st.wave === 0 && st.e === 0 && st.dmg === 20, st);

  // Reload: record persists, menu shows it
  await send('Page.reload'); await sleep(800);
  check('record persists across reloads', (await evaluate(`document.getElementById('menu-best').textContent`)).includes('4,321'));

  // Focus loss auto-pauses
  await evaluate(`LS.app.startGame()`); await sleep(100);
  await evaluate(`window.dispatchEvent(new Event('blur'))`); await sleep(50);
  check('window blur pauses the game', (await evaluate(`LS.app.state`)) === 'paused');
  await evaluate(`LS.app.toMenu()`);

  await key('KeyM', 'm'); await sleep(50);
  const off = await evaluate(`document.querySelector('#menu [data-action=sound]').textContent + '|' + localStorage.getItem('lastStand.sound')`);
  await key('KeyM', 'm'); await sleep(50);
  check('M toggles sound (button + saved setting)', off === 'Sound: Off|false', off);

  check('no JavaScript errors', errors.length === 0, errors);
}

main().catch(e => { failed++; console.log('  FAIL ' + e.message); })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    try { ws && ws.close(); } catch (_) {}
    chrome.kill();
    setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {} process.exit(failed ? 1 : 0); }, 500);
  });
