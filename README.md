# Darkverse — Gali Quest

A free, browser-based 3D RPG built with [Three.js](https://threejs.org/), set on a real map of one small
neighbourhood: the Molarband Extension area of South East Delhi, between Faridabad Road and the Agra Canal.

You play a young local who knows every gali in the neighbourhood. People keep asking you for help, and every
quest is a reason to walk the real lanes. There's no combat: the drama is verbal. The streets, parks, canal and
landmarks follow the real layout; the people and story are fictional.

> Status: early build (v0.3). See [`docs/PRD.md`](docs/PRD.md) for the full design.

![Riding a Royal Enfield Bullet along the by-pass, with a street dog chasing it](docs/screenshots/riding.jpg)

## Screenshots

All taken in the game, on the High graphics level.

| | |
|---|---|
| ![The market road in the morning](docs/screenshots/market-road.jpg) The market road in the morning | ![The same road on a rainy night](docs/screenshots/rainy-night.jpg) The same road on a rainy night |
| ![A lane between houses](docs/screenshots/lane.jpg) One of the lanes | ![Molarband Extension from above](docs/screenshots/rooftops.jpg) Over the rooftops, towards the canal |
| ![The footbridge over the by-pass](docs/screenshots/footbridge.jpg) The footbridge over the by-pass | ![Shops and buses along the by-pass](docs/screenshots/by-pass.jpg) Shops and buses along the by-pass |
| ![Evening sky over the by-pass](docs/screenshots/evening.jpg) Evening | ![The by-pass at dusk](docs/screenshots/dusk.jpg) Lights coming on at dusk |

Through the driver's own eyes (press V while driving). Every kind of vehicle has its own cockpit, with working dials and mirrors:

| | | |
|---|---|---|
| ![Driving a Maruti Swift, hands on the wheel](docs/screenshots/drivers-view-car.jpg) A small car | ![Riding a Royal Enfield Bullet, with round chrome mirrors](docs/screenshots/drivers-view-motorbike.jpg) A Bullet | ![Driving an auto, with a garland over the windscreen and a fare meter](docs/screenshots/drivers-view-auto.jpg) An auto |

![The game's own map](docs/screenshots/map.jpg)

## Features

- Real street layout built from OpenStreetMap, Overture Maps building outlines and ESA WorldCover land cover
- Map streamed in chunks around the player
- Quests and dialogue written as data (`data/story/`)
- Character creator, walking crowds, traffic and drivable vehicles
- Day/night sky, mini-map and full map, save files
- Runs in desktop and mobile browsers (landscape, touch controls); can be added to the home screen

## Getting started

Requires Node.js 20+.

```bash
npm install
npm run dev
```

Then open:

| URL | What it is |
|---|---|
| http://localhost:5173 | The game |
| http://localhost:5173/#lat,lon,… | Opens straight into the map view at that spot |
| http://localhost:5173/layout.html | The 2D plan, for measuring and checking the map |

The built map chunks in `public/chunks/` are committed, so the game runs without downloading any map data.

### Controls (desktop)

| Key | Action |
|---|---|
| W A S D / arrow keys | Move |
| Shift | Run |
| Space | Jump |
| C | Crouch / stand up |
| E | Talk |
| F | Action (e.g. get in or out of a vehicle) |
| H | Horn |
| V | While driving: change the view (behind, driver's eyes, from above) |
| M | Map |
| I | Inventory |
| Esc | Pause menu |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check and build for production into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run map:download` | Download OpenStreetMap data → `data/sources/osm/` |
| `npm run map:download-buildings` | Download Overture building outlines → `data/sources/overture/` |
| `npm run map:download-landcover` | Download ESA WorldCover land cover → `data/sources/landcover/` |
| `npm run map:survey` | Measure road widths and house sizes → `data/reality/` |
| `npm run map:build` | Build the map chunks into `public/chunks/`, then validate them |
| `npm run map:check` | Validate data files and the built map |
| `npm run schemas` | Regenerate JSON Schemas for the data files from the zod schemas |

### Rebuilding the map

The downloaded source data is already in `data/sources/`. Only download again when you want fresh data:

```bash
npm run map:download && npm run map:download-buildings && npm run map:download-landcover
npm run map:survey
npm run map:build
```

## Deployment

Every push to `main` builds the game and publishes it to GitHub Pages via
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
https://darkm4tter07.github.io/Darkverse/

Production builds use the `/Darkverse/` base path (set in `vite.config.ts`); the dev server still runs at `/`.

## How it's organised

The one rule: **data describes the world, code only reads data and draws it.** Every colour, size, width and
rule lives in a JSON file under `data/`; to change how the world looks or where things are, edit data, not code.

| Folder | Contents |
|---|---|
| `data/config/` | How the world is built and how it looks |
| `data/reality/` | Corrections for specific places, plus survey results |
| `data/story/` | One quest per file: characters, positions and dialogue |
| `data/sources/` | Downloaded OSM, satellite and land cover data |
| `src/` | The game (Three.js + TypeScript): `world/`, `player/`, `npcs/`, `story/`, `ui/`, `schema/` |
| `tools/` | Map download, survey, build and validation scripts |
| `public/chunks/` | Built map chunks the game loads |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for details.

## Data attribution

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL
- Building outlines © [Overture Maps Foundation](https://overturemaps.org/), ODbL
- Land cover © ESA WorldCover project 2021 / Copernicus Sentinel data, CC BY 4.0
