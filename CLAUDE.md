# Darkverse (package name `gali-quest`) — project rules

A free browser RPG on the real map of Molarband Extension, South East Delhi.
Three.js + TypeScript + Vite. Web app only for now.

Read `docs/HANDOFF.md` first: it says what is built, what is left, and what is not tested yet.

## The one big rule: nothing hardcoded

- Every world or UI value lives in a JSON file under `data/` — sizes, colours, speeds,
  counts, texts, timings. Code reads it through `src/config/worldConfig.ts`.
- Every JSON file has a zod schema in `src/schema/`. A new value means: add it to the JSON,
  add it to the schema with a plain-language `description`, then run `npm run schemas`.
- No magic numbers in components. If a number is a game decision, it belongs in `data/`.

## Code style

- Plain, boring, readable code. Clever code that saves three lines is a bad trade.
- Names come from the game, not the mechanics: `vehicleComing`, not `obj2`.
  No single-letter or throwaway names, loops and callbacks included.
- Comment the **why** (a reason, a rule, a warning), in a line or two. Not the what.
- Reuse before building: look for an existing helper first and extend it.
- Smallest diff that solves the problem. If a bigger refactor is really better,
  describe both options and let the owner pick — don't just do it.

## Game rules

- No combat of any kind.
- "Like GTA" means the mechanics only (open map, vehicles, people on the street) — not the violence.
- UI text is English everywhere. Only NPCs speak Hindi / Hinglish.
- Google Maps, Street View and DSSDI are look-only references. Never copy their data in.
  Map data comes from the open sources in `data/sources/` (OSM, Overture, landcover).
- `data/config/driving.json`: auto `topSpeed` 40 and engine volume 0.16 are the owner's own
  choices. Keep them.

## Checking a change

Run these before calling anything done:

```bash
npm run build
```

```bash
npm run schemas
```

```bash
npm run map:check
```

- `npm run build` = type check + production build.
- `npm run schemas` regenerates the JSON schema files from the zod schemas.
- `npm run map:check` validates the map data. `npm run map:build` rebuilds the map chunks
  (needed only after changing `data/reality/`, `data/sources/` or the generation rules).
- Then look at it in a real browser (`npm run dev`, Chrome). Say plainly what was and
  was not watched live.

## Explaining things to the owner

- Simple, plain language. Explain a technical term the first time it appears.
- Point at real code (`src/npcs/crowd.ts:120`), not abstract descriptions.
- Say when something is this project's own convention versus general practice.
- Say when unsure, and when a change is risky.
