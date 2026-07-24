# Build Journal: Neon Hex VR (#128)
**Date:** 2026-07-24 (AM)

## Concept
Classic Hex board game - a strategy game where two players compete to form an unbroken connection across a hexagonal grid. Player 1 connects left-to-right, Player 2 connects top-to-bottom. The game has the elegant property of being a guaranteed win for the first player with perfect play (Nash's theorem), making it a deep strategic challenge.

## Build Notes
- Scaffolded from neon-dots template (npx @iwsdk/create network issue persists)
- Clean TypeScript compile on first full rewrite attempt after fixing API patterns
- Key patterns: createTransformEntity + RayInteractable for cells, sfx() not play() for audio, eq() queries for panel wiring, object3D.position.y=-50 for panel hide
- AI uses positional scoring on medium, adds bridge detection + path evaluation on hard
- BFS used for both win detection and AI path evaluation

## Rounds
1. Full build - all source files, TS check, build, deploy. Clean.

## Stats
- TypeScript: 1,201 lines across 4 systems + index
- UIKitML: 8 panels
- Build time: ~30 min
- Rounds: 1

## Round 2 (1AM Sentinel)

### Critical Fix: UI Panel Bindings
All 6 interactive uikitml panels had mismatched element `name` attributes vs TypeScript `getElementById` calls. The menu panel used direct-select buttons (btn-classic, btn-speed, etc.) but the TS code expected prev/next cycling (btn-mode-prev, btn-mode-next, txt-mode). HUD, results, settings, achievements, and stats panels all had similar mismatches. Game UI was entirely non-functional.

Fixed by rewriting all uikitml panels to match TS element IDs:
- **menu.uikitml**: Prev/next cycling for mode, size, difficulty + play button
- **hud.uikitml**: txt-turn, txt-moves, txt-timer, txt-mode, txt-hint
- **results.uikitml**: txt-result, txt-time, txt-total-moves, txt-difficulty, btn-replay, btn-menu
- **settings.uikitml**: Prev/next for color scheme + sound toggle
- **achpanel.uikitml**: txt-ach-1..5, txt-ach-desc-1..5, txt-page pagination
- **stats.uikitml**: All stat fields including txt-achievements

### New Features
1. **Ray-click placement**: Direct click/point on hex cells via RayInteractable + Hovered/Pressed tags. No more cursor-only navigation required.
2. **Hover highlighting**: Empty cells highlight in player color when ray-hovered.
3. **Stone scale-up animation**: Stones animate from 0→1 scale with elastic ease-out on placement.
4. **Placement particle bursts**: Sparks spawn at stone placement positions.
5. **Improved AI**: Added urgent move detection (win-in-one and block-in-one for hard), group connection evaluation for smarter bridge play.
6. **Left Y button undo**: Added left controller Y button for undo in Zen mode.
7. **Browser locomotion**: Enabled WASD/Space browser controls via features.locomotion.browserControls.
8. **Floor geometry fix**: Replaced PlaneGeometry with BoxGeometry (avoids single-sided rendering).

### Key Patterns
- `Hovered` / `Pressed` are transient tags on entities, checked via `entity.hasComponent(Hovered)` — NOT via `getValue(RayInteractable, 'hovered')`
- `features.locomotion.browserControls` is the correct World options path (under `features`, not top-level)
- Entity has no `.id` property — store cell coords on the group with `(group as any)._hexQ = q`
- Press debounce needed to prevent double-placement on held clicks

### Stats
- TypeScript: ~1,500 lines across 5 files
- UIKitML: 8 panels (193 lines)
- Total: ~1,693 lines
- Clean TS compile, clean build
