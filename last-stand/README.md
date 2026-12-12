# Last Stand

A top-down neon survival shooter. Hold a closed arena against endless, escalating waves of machines, level up your gunship, and survive the Overseer boss every fifth wave.

Pure HTML5 + CSS3 + vanilla JavaScript (Canvas 2D, Web Audio, LocalStorage). It has no dependencies and no build step, and works fully offline.

## Running

Open `index.html` in a modern browser (Chrome, Edge, Firefox). It works straight from disk (`file://`) with no server.

## Controls

| Input | Action |
|---|---|
| `W A S D` / arrow keys | Move |
| Mouse | Aim |
| Left mouse button (hold for continuous fire) | Shoot |
| `Space` | Dash: 120 units, invulnerable while dashing |
| `Esc` | Pause / resume |
| `M` | Sound on/off |
| `1` `2` `3` | Pick an upgrade on the level-up screen |

## Mechanics

- **Player:** 100 HP, speed 230, damage 20, 4 shots/s, bullet speed 650, dash 120 units with a 3 s cooldown. Diagonal movement is normalized. After any hit the player is invulnerable for 0.5 s (blinks), and a red vignette and screen shake confirm the damage.
- **Enemies**, which differ in shape, size, colour and behaviour:
  - **Hunter** (pink arrowhead): chases directly. 40 HP, speed 100, contact damage 10.
  - **Runner** (yellow dart): fast and weaving. 20 HP, speed 180, contact damage 8.
  - **Tank** (purple octagon): large, slow and hard to knock back. 140 HP, speed 55, contact damage 25. Has its own HP bar.
  - **Shooter** (orange diamond with cannon): keeps about 250 units away and strafes. Fires every 2 s (12 dmg, 260 u/s); a charge glow and an aim line warn before each shot.
- **Waves:** each wave has `5 + 3 × wave` regular enemies, spawned gradually through 0.6 s spawn portals and never closer than 340 units to the player. Runners join at wave 2, Tanks at wave 3, Shooters at wave 4. Per wave, enemy HP rises +10% of base, damage +5%, and speed +3% (capped at +60%). A wave ends only when all of its enemies have spawned and died. Waves are separated by a 5 s break.
- **Boss "The Overseer"** (every 5th wave, in addition to the regular enemies): 800 HP before wave scaling, speed 65, contact damage 30. It alternates two attacks:
  - **Radial burst:** a pulsing ring and faint spokes warn first, then 3 volleys of 14 bullets with offset gaps between them.
  - **Charge:** a flashing red lane tracks the player, locks 0.35 s before launch, and the boss then rushes along it.
  Below 50% HP it enrages: more bullets and shorter pauses between attacks. A dedicated HP bar appears while it is alive.
- **Score / XP:** Hunter 100 / 10, Runner 150 / 15, Tank 300 / 30, Shooter 250 / 25, Boss 2000 / 150. Level 2 needs 100 XP, and each level needs 25% more than the last. Leftover XP carries over, and several level-ups in a row are offered one after another.
- **Upgrades** (3 random cards per level, choose one): Damage +20%, Fire Rate +15%, Movement Speed +10%, Max Health +20, Healing +40 HP, Dash Cooldown −15%, Bullet Speed +20%, Multishot +1 pellet. Caps: fire rate 14/s, speed 420, bullet speed 1600, dash cooldown ≥ 0.6 s, at most 7 pellets, 500 max HP. An upgrade at its cap is no longer offered, and Healing is not offered at full HP.
- The best score is kept in LocalStorage, along with the sound and screen-shake settings.

## Architecture

```
index.html        markup for the canvas, HUD and screens (menu / pause / level-up / game over)
css/style.css     neon theme, HUD, screen and card animations
js/config.js      balance data, wave/XP formulas, upgrade definitions (pure, no DOM)
js/game.js        simulation: Game.update(dt, input), entities, AI, waves, collisions (no DOM)
js/audio.js       procedural Web Audio sound effects, created on the first user gesture
js/render.js      canvas renderer: letterboxed arena, cached glow sprites, effects
js/main.js        app shell: input, state machine, HUD, persistence, the single rAF loop
tests/            Node logic tests + headless-Chrome smoke test
```

- **Separate update and render.** `Game` holds all state and never touches the DOM. `Renderer` only reads that state. Sound and UI reactions go through an event queue (`game.events`) that the shell drains each frame.
- **Frame-rate independence.** Each frame's delta is clamped to 0.1 s, so a hitch or a tab switch can't make the game jump, and is then simulated in sub-steps of at most 1/60 s. One `requestAnimationFrame` loop is created at startup. Restart calls `game.reset()`, and event listeners are registered once.
- **Collisions.** A uniform grid (80 px cells) is rebuilt every step and used for bullet hits, enemy separation and contact checks. Bullets use a swept segment-vs-circle test, so fast bullets can't skip past small enemies. Each bullet damages only the first enemy along its path. A dead enemy is flagged immediately, so it is never hit, scored or rewarded twice, and is removed in the same step.
- **No accumulation.** Bullets, particles (capped at 1400), effects and dead enemies are removed in place each step.
- **Canvas and DPI.** The canvas backing store follows `devicePixelRatio`. The arena (1600×1000 world units) is scaled to fit the window, and mouse coordinates are converted to world coordinates every frame with the current scale and offset. Glow shapes are pre-rendered per enemy type, with a white "hit flash" variant, and rebuilt on resize.
- **Pausing.** Losing window focus or hiding the tab pauses the game. While paused, game time, spawning, cooldowns, movement and firing all stop, because `update` simply isn't called.

## Tests

```
node tests/logic.test.js            # 22 logic tests (Node only, no packages)
node tests/browser-smoke.js [chrome.exe path] [screenshot dir]
```

- **`logic.test.js`** covers: the wave and XP formulas, diagonal speed, arena bounds, a fire rate that stays the same at 30, 60 and 144 FPS, bullets hitting exactly one enemy, swept collision, rewards granted only once, carrying XP over several level-ups, all 8 upgrades and their caps, dash distance, invulnerability and cooldown, post-hit invulnerability, contact and projectile damage, spawn distance, separation, the full wave flow with the boss, both boss attacks, game over and reset, and a 200-enemy stress test.
- **`browser-smoke.js`** drives headless Chrome through the DevTools Protocol, using Node 22's built-in WebSocket. It sends real keyboard and mouse input and checks: the menu, starting the game, moving, aim mapping, held fire, dash, wave 1, pausing (time is frozen), level-up by keyboard and by click, the boss wave and its HP bar, a 200-enemy frame-time check, resize with DPR 2, game over, the saved record, a full reset on restart, the record surviving a reload, pause on blur, and that no JavaScript errors occur.

## Known limitations

- The whole arena is always visible and scaled to the window. On very small windows everything is small, and the HUD sits over the arena's top edge.
- There's no gamepad or touch support, and no background music.
- Difficulty keeps rising with no ceiling (speed is capped). Balance has been checked through automated tests and short sessions, not long play-testing.
- Headless Chrome can't output audio, so the sounds were checked for errors only, not by listening.
