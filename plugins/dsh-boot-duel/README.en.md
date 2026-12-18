[简体中文](README.md) · **English**

# Clock In

Every time the DSH Web UI loads, you get one **office-worker stick-figure duel**: press `Enter` to start, let the four opening lines play out, then empty your rival’s health bar to reach the home page. Lose and you still get stamped 「负」; press `Esc`, click **Skip** in the lower-right, or wait out the outro to reach the home page either way.

One office, two people, an argument that could be about changing requirements, integration, or launch — it’s a project; who hasn’t butted heads with the other side? Finish the round, then get back to work.

> Repository: <https://github.com/lanxiake/dsh-vyra-plugins> (the plugin lives in `plugins/dsh-boot-duel`)
> Community: QQ group 1121362543

## What’s in this build

- **Eleven-point Verlet skeleton.** The whole body is 11 points with mass distribution and distance constraints, simulated at a fixed 60Hz (`DT = 1/60`, gravity `2400`). Standing and attacking use procedural poses; launches and knockdowns go through the Verlet integrator, so bodies really fly instead of swapping sprites. The skeleton also responds to the floor and walls.
- **Single-scalar poses and two-bone IK.** Each move writes just one `e ∈ [-1, 1]`; hip, spine, feet, and counterweight arm all derive from it and are placed by two-bone IK. A strike always moves the whole body together.
- **Capsule hit testing and reaction ladder.** The hit-test center is the **drawn fist or foot**, measured against the victim’s bone segments; hits produce stagger, launch, and knockdown reactions. Blocking cuts incoming damage to 20% (minimum 1), but kicks and low attacks ignore guard. Both fighters have 150 HP, with no round timer.
- **Two-button combos.** A landed hit opens a ~0.55s cancel window in which any move can cancel the previous recovery; repeated `J` alternates straight and hook, and `J+S` becomes a follow-up kick inside a chain; the rival is briefly pinned during a string. Hits within 1.1s build the combo counter, and the left-side indicator grows and shifts color as the chain climbs.
- **Office stage, wuxia look.** Window wall and city skyline, three desk stations (monitor / chair / mug / papers), a whiteboard, wall clock, shelf, door, two plants, and a pale tiled floor grid. The player is ink-black, the rival paper-white; both wear topknots and a two-pass outline.
- **KOF-style impact, ink, and qi.** Hit-stop, slow motion, screen shake, zoom punch, amber starbursts with a white-hot core, radial speed lines, edge flashes, and three-frame afterimages; dry-brush ink slashes (heavy hits add a second crossing cut) and splatter; qi rings, trailing streaks, ground rings, and air ripples. Higher combos bring heavier hit-stop and screen response.
- **Three project stories, 258 lines total.** Changing requirements / Product, integration / Backend, and launch / QA — 87, 85, and 86 lines respectively, with both sides talking. Lines fire on **game events**: open (4 ordered standoff lines; no one can act during the first 3, and the fight unlocks when the 4th appears), chain, guard, hit, take, super, KO, defeat, and taunt. Dialogue uses reply-thread shuffle bags to avoid two lines in a row from the same speaker; each round picks a random story without repeating the previous one.
- **Super “Rend” (破军).** Qi caps at 100: clean hits +22, blocked hits +6, and player hits taken +9. At full qi, press `U` (or `I`) with a 0.22s input buffer. The five-beat cinematic runs charge (420ms) → name card (520ms) → release (300ms) → impact (460ms) → recovery (340ms). Desk items — keyboard, mug, monitor, chair — and the 「已驳回」 (Rejected) work-order stamp enter in sequence; the chair lands on the same beat as damage resolution, which still travels the normal attack path. A whiff still plays the full cinematic, and activating it empties the meter.
- **Win, loss, and outro.** Whichever side reaches zero HP triggers the KO: the rival going down stamps 「胜 / 这一版，过了」, while the player going down stamps 「负 / 这版，他先发了」. The outro runs launch (0–0.5s), freeze (0.5–1.1s), seal (from 1.1s), and hold beats, finishing automatically at ~2.8s; once the state is `done`, any key or the watchdog returns to the home page.
- **Difficulty, settings, and audio.** The in-game gear panel and Host **Settings → Plugins → Stick-figure opening** share player settings in `localStorage['dsh-boot-duel:settings']`: show switch, sound switch, opponent difficulty (`easy`: normal damage; `normal`: your damage halved, rival attacks more often and has a 40% chance to retaliate early), 9 rebindable actions, one more round, and reset keys. Sound samples come from Kenney’s CC0 pack; the battle music `boss_appears.ogg` comes from Beatscribe’s CC0 library and plays once per round from the bell without looping. If the sample route fails, cues fall back to WebAudio synthesis; the HUD also has a mute button.
- **Reduced motion and resilience.** With `prefers-reduced-motion`, screen shake is ×0.2, flash is ×0.25, and zoom punch and camera tilt are disabled (hit-stop and slow motion are unchanged). If the stylesheet fails to inject (checked after 1.5s), the `shell.overlay` slot is missing, or the duel/draw throws, the layer lets the user through instead of trapping them; window blur or a hidden tab pauses the round and clears held keys.

## Screenshots

| | |
| --- | --- |
| ![Opening](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/01-opening.jpg) | ![Exchange](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/02-exchange.jpg) |
| Opening: press `Enter` to start; four lines appear one by one, then the fight opens; `Esc` skips at once | Exchange: speech bubbles follow whoever is talking |
| ![Combo](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/03-combo.jpg) | ![Rend](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/04-finisher.jpg) |
| Combo: hits within 1.1s accumulate; the left-side counter escalates with the chain | Super “Rend”: cinematic freeze, name card, enlarged impact frame |
| ![Victory](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/05-victory.jpg) | |
| Outro: rival down, 「胜」 stamp lands; press any key or wait ~2.8s for the home page | |

## Install

Install from a local directory; this plugin is not published to npm:

```js
plugin_manager({ action: 'install_bundle', target: '<absolute-path>/plugins/dsh-boot-duel' })
```

Or use **Add plugin** on DSH’s **Plugins** page to select a local directory, then refresh the page.

Uninstall: remove the bundle on the **Plugins** page and refresh; the overlay disappears completely. The plugin writes no Host files or Host state; player preferences live in browser `localStorage` and can be cleared from the browser.

## Controls

| Input | Action |
| --- | --- |
| `Enter` / **Begin** | Start: 4 opening standoff lines play in order (no actions during the first 3; the fight starts when the 4th appears) |
| `A` / `D`, `←` / `→` | Move |
| `J` | Jab; pressing `J` again in a chain alternates to Hook |
| `J` + `S` (hold crouch) | Uppercut (launcher; becomes a follow-up kick in a chain) |
| `K` | Kick |
| `K` + `S` (hold crouch) | Sweep (knockdown) |
| `K` + `←` / `→` | Slide (low lunge; either left or right triggers it, moving in the current facing direction) |
| `H` / `F` / `G` / `N` | Legacy single moves: Hook / Uppercut / Sweep / Slide (still active by default; not in the rebind list) |
| `L` (hold) | Block (incoming damage becomes 20%, minimum 1; kicks and low attacks ignore guard) |
| `S` (hold) | Crouch |
| `Shift` | Back-hop (open distance) |
| `Space` | Jump |
| `J` / `K` (in air) | Air punch / stomp |
| `U` or `I` | Super “Rend” (requires full qi) |
| `Esc` / **Skip** button | Skip the whole round; once the outro is `done`, any key advances earlier |

Nine base actions can be rebound in the settings panel: left, right, jump, jab, kick, block, crouch, back-hop, and super. A rebound key takes precedence, and non-conflicting default keys remain as fallbacks; legacy `H / F / G / N`, the alternate super key `I`, and `Enter` / `Esc` are not rebindable.

## Configuration

```yaml
- insert:
    - id: boot-duel
      name: dsh-boot-duel
      config:
        enabled: true    # false hides the whole opening layer at startup
        difficulty: easy # easy | normal (Host field, not yet wired into the client)
        sound: true      # Host field, not yet wired into the client
```

The browser reads resources and config from two read-only routes registered by this plugin. Both run `connection.requestRejection` first and fail closed with 403 when the service is missing or throws:

- `GET` / `HEAD /plugins/dsh-boot-duel/config` → `{ enabled, difficulty, sound }` (`cache-control: no-store`; non-GET/HEAD returns 405)
- `GET` / `HEAD /plugins/dsh-boot-duel/sfx/<name>.ogg` → bundled CC0 sound effects; accepts only a plain `.ogg` basename under `sfx/`, rejects `..`, returns 404 when missing, and serves with an `immutable` cache header

If config cannot be read, defaults are `{ enabled: true, difficulty: 'easy', sound: true }`; a 404 sample falls back to synthesis, and neither can stall the animation.

**Current config boundary:** The browser currently consumes only `enabled` from Host config (`false` hides the overlay). Runtime difficulty and sound come from player settings (defaults: `easy`, sound on). Host `difficulty` / `sound` appear in the Config schema and `/config` response but are not yet wired into the client; that is why the default `cordis.patch.yml` omits `sound`. Player settings panels share `localStorage`, while Host `enabled` decides whether the overlay appears at startup.

## Development

```bash
# Build the single-file client.js (inlines js/*.js and sim/session.mjs in dependency order)
node scripts/build-client.mjs

# All unit tests (client.js/source consistency, skeleton / IK / hit / dialogue / difficulty tests)
node --test test/*.test.mjs
npm test            # equivalent to check:client + all unit tests

# Engine self-checks: skeleton, poses, hits, input, keys, round pacing
node scripts/check-core.mjs
node scripts/check-arena.mjs
node scripts/check-input.mjs
node scripts/check-keys.mjs
```

Browser regressions:

```bash
# Offline fake-host E2E (DSH does not need to be running)
npm run test:e2e:offline

# Live DSH E2E (requires DSH to be running)
npm run test:e2e

# Screenshots and demo scripts
node scripts/shoot.mjs          # real plugin + fake shell screenshots
node scripts/shoot-story.mjs    # speech bubbles across all three stories
node scripts/shoot-fx.mjs       # hit effects frame by frame
node scripts/shoot-super.mjs    # five-beat super
node scripts/shoot-defeat.mjs   # defeat outro
```

### Structure

```
index.js               Host half: Config, read-only config route, CC0 sfx route (all admission-gated)
src/client.body.js     Client template: overlay entry, HUD, settings panel, Host settings section, keyboard contract
js/rig.js              Skeleton: 11-point Verlet, mass table, distance constraints, floor/wall response
js/fighter.js          Fighter: procedural poses, two-bone IK, move table, AI
js/combat.js           Capsule hit tests, guard damage reduction, damage, reaction ladder (stagger / launch / knockdown)
js/juice.js            Hit-stop, slow motion, shake, zoom punch, easing
js/story.js            Three office stories, 258 lines, shuffle bags
js/riot.js             Super "Rend": desk-riot furniture timeline, debris, 「已驳回」 stamp
js/arena.js            Arena: fixed 60Hz world, round state, qi meter, combos, dialogue scheduling, KO beats
js/backdrop.js         Office stage (window wall, desks, props, floor)
js/effects.js          KOF-style hit effects, ink strokes, combo display, speech bubbles
js/render.js           Canvas renderer (stage, fighters, camera, HUD)
js/adapter.js          Wraps Arena in the client's duel facade and resolves two-button moves
js/audio.js            Sound (CC0 samples + synth fallback) and one-shot battle music
js/loop.js             Fixed-step frame loop
sim/session.mjs        Active keyboard / pause / exit controller (inlined into client.js by the build)
scripts/build-client.mjs   Inlines js/*.js into the single-file client.js
sfx/*.ogg              Kenney and Beatscribe CC0 samples + CREDITS.txt
locale/{zh,en}.json    UI strings
docs/DETAIL.md         Old plugin detail text (not yet updated for the new engine)
```

The model layer under `js/` does not touch the DOM or depend on React, so `node --test` can drive full rounds and frame-by-frame poses directly. Inlining order in `client.js` follows `scripts/build-client.mjs`.

### Deprecated legacy engine

The root-level `rig.js`, `render.js`, and everything under `sim/` except `session.mjs` (`ai`, `combat`, `constants`, `duel`, `fighter`, `ragdoll`) are the previous engine, kept only for older tests; `package.json`’s `files` excludes them, so they never enter the package. `sim/session.mjs` is still the active keyboard / pause / exit controller and is inlined into `client.js`. All new code goes under `js/` and `src/`. See `sim/README.md`.

### Client capability boundary

The `window.__ModuleLoader__` factory **only receives `require`**. `host.call` / `styles.insert` exist only in the dynamic plugin runner (`evaluateClientHalf`); referencing them in a bundle client throws `ReferenceError`. Therefore:

- Styles are injected by the client itself via `document.head.appendChild(<style id="dsh-boot-duel-style" data-plugin="dsh-boot-duel">)`;
- Config and sound go through read-only routes registered on the Host;
- Keyboard listeners attach to `window` in the capture phase, excluding inputs, editable areas, and other Host modals; `Esc` exits in every phase (except while a Host modal is open);
- Losing focus or hiding the page pauses the round and clears held keys, resuming from the current state; repeated key events do not re-trigger actions.

## License

MIT. The animation and combat techniques reference `Waleee7/ragdoll-riot` (which offers no open-source license; it was read for study and reimplemented independently). Stage, effects, story, and sound are original or CC0; sound samples are by Kenney and the battle music is by Beatscribe. See `THIRD_PARTY_NOTICES.md` and `sfx/CREDITS.txt` for full attribution and disclosure.

## Community

Questions, feature ideas, or curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
