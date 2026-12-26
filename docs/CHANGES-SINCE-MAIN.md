# What changed since `main` (handoff note, 26 Dec 2026)

- **Compared with:** `main` at `1aa46e0`, which was also the newest on GitHub on 26 Dec 2026.
- **This code:** branch `real-map-and-people`, 45 commits up to `681caf8`, plus this note. None of it is on GitHub yet.
- **Size:** 332 files changed; about half of those are rebuilt map tiles in `public/chunks/`.
- **More detail:** `docs/HANDOFF.md` has a section on each piece of work. The rules for working here are in `CLAUDE.md`.

## Update, later on 26 Dec 2026

This note was written for commit `681caf8`. That work is on GitHub's `main` now (`097f57b`). Newer than that, and only in this zip:

- The Low graphics level looks far better: wall and road texture, smooth edges, shadows, real trees. It used to turn into a smear on ordinary screens.
- Less work for the processor and for weak graphics chips. Details and measurements are at the "Work for..." sections of `docs/HANDOFF.md`.
- Computers with graphics built into the processor start on Low until a level is picked. Your earlier graphics choice is forgotten once.

## Run it on Windows

You need [Node.js](https://nodejs.org) 22.12 or newer (20.19 or newer also works). Unzip, open a terminal in the `darkverse` folder, then:

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 in Chrome.

- Do not copy `node_modules` from the Mac: parts of it are made for the Mac only.
- The four `map:download…` commands do not work in a Windows terminal as written (`NODE_OPTIONS=…` in front of a command is Mac/Linux style).
  They are only for downloading the open map data again; that data is in the zip already.
- `npm run map:build`, `map:check`, `schemas`, `models:pack`, `trees:grow` and `build` should work, but nothing has been tried on Windows yet.
- Your saved game stays in the Mac's browser. To move it: Settings → **Export save** on the Mac, then Settings → **Import save** on the PC.

For Claude Code, the preview needs `.claude/launch.json`, which is not in the zip:

```json
{
  "version": "0.0.1",
  "configurations": [
    { "name": "gali-quest", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev", "--", "--port", "5173", "--strictPort"], "port": 5173 }
  ]
}
```

A good first message there: *"Read CLAUDE.md, docs/CHANGES-SINCE-MAIN.md and docs/HANDOFF.md, then tell me where we are."*

## Test first on the PC

The game has only been run on a fast Mac (120 FPS). These are the open questions:

1. **Speed.** Note the FPS, shown at the top right while playing, at the start, on the by-pass and in the market. Then try `?graphics=low`
   and `?graphics=medium` at the end of the address (they do not change your saved setting). Before this work other PCs got 30–35 FPS.
2. **A long drive.** New streets are now built one at a time, out of sight. Whether driving is smooth has not been measured.
3. **The picture.** Look for black patches in the sky, specks at the edges of clouds, or flicker on roads: another graphics card may show what the Mac does not.
4. **Sounds.** Nobody has listened to the dogs' bark yet.
5. **Kerbs.** Driving over a pavement was tested in a simulation, not in the game.

## What is new

### The map
- Heights from open terrain data, flyovers and the metro viaduct, ramps and banks.
- Roads at their painted widths in F Block; the 1st and 2nd 60 Feet Roads at full width; houses off the roads, wall to wall, some empty plots.
- The by-pass checked on both sides: five lanes each way, dividers, U-turn, footbridge (vehicles can ride over it), the Badarpur toll.
- The school at the end of the 1st 60 Feet Road, and the entry lane to the 3rd, house by house.
- Raised pavements, open shops with goods, name boards, awnings, balconies, coolers, fallen plaster.

### People, animals, traffic
- Real human bodies with clothes, and sculpted cows, buffaloes and dogs.
- Traffic plans trips, keeps to one-way roads, steers by its front wheels, slows before corners, and brakes and waits instead of swerving.
- Trucks, tempos and tourist buses.
- Cows and buffaloes step aside for a horn (H); some need two. Dogs walk about, bark, and sometimes run after fast vehicles.

### The player
- Jump on Space, crouch on C. Grip in turns, crashes by angle, leaning, speed breakers you feel.
- Bikes, cars and trucks can drive over pavements, with a bump and lost speed. Scooters, autos and e-rickshaws cannot: their wheels are too small.

### The look
- Bumps, shine, rust, stains and wet streets, all worked out by the game: no image files.
- See-through windows, haze, puddles that mirror the street, soft shade in corners, film colours. Blur only on fast vehicles.
- A new sky: blue above and pale at the roofs, two layers of clouds, coloured evenings, and kites, pigeons and crows.
- Trees with real branches.

### Speed and loading
- Far vehicles, trees and heaps are flat cards with their picture; small things are drawn only nearby. By-pass view: 1.42 M → about 0.6 M triangles.
- The picture gets less sharp by itself on a slow computer, and sharp again when there is time to spare.
- The loading screen waits for everything heavy. Model files are packed: 2.0 MB → 0.7 MB.

## New things for a developer to know

- **New packages, both for tools only:** `@dgreenheck/ez-tree` grows the trees, `meshoptimizer` packs the models. The game itself needs nothing new.
- **New commands:** `trees:grow`, `models:pack`, `map:download-terrain`.
- **New settings files:** `data/config/surfaces.json`, `data/config/camera-look.json`, `data/reality/blocks.json`.
- **Where to look:** `src/world/skyPicture.ts` (sky), `cameraPicture.ts` (camera effects), `surfaces.ts` (materials), `standIns.ts` (cards),
  `nearOnly.ts` (small things), `src/game/startupWork.ts` (loading), `src/game/frameRateKeeper.ts` (speed).
- **After touching `src/world` or `src/game`** run `npm run map:build` too, not only `map:check`: the map builder shares some of that code.

## Known and not fixed

- More than half of the house outlines on the map, and nearly all floors and colours, are still guesses (`npm run map:check` prints the count).
- A hairpin at the edge of the map, near (115, 555), sometimes gets slow, and vehicles cut the kerb there.
- At a few tight bends a vehicle's corner brushes a kerb; a wedged vehicle was once inside a house for 0.3 seconds in a 25-minute test.
- `map:check` gives 0 errors and 174 warnings, most of them old.

## Next

1. The tests above, then speed on the PC if it needs it.
2. The 1st, 2nd and 3rd 60 Feet Roads, the nala road and Mathura Road, checked against the real place like the by-pass.
3. The older plan in `docs/HANDOFF.md` → "Exact next step" and "What is left".

## Putting it on GitHub

The zip has no git history. To keep `main` safe, put it on a branch: clone the repository, make a branch, delete everything in it except the
`.git` folder, copy in the contents of `darkverse`, then commit and push the branch. Deleting first matters, or files that were removed here would stay.

- Merging into `main` publishes the game: `.github/workflows/deploy.yml` puts every push to `main` on GitHub Pages.
- The repository uses git's newer SHA-256 format, so an old git or a desktop app may refuse to clone it. Use a current [Git for Windows](https://git-scm.com).
- GitHub also has a few other branches, which are not part of this work and were not looked at.
