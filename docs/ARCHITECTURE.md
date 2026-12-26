# How the code is organised

The one rule: **data describes the world, code only reads data and draws it.**
Every colour, size, width and rule lives in a JSON file under `data/`. The code in
`src/` and `tools/` holds the steps, not the values. To change how the world looks
or where things are, you edit data, not code.

## The three stages

```
 1. DOWNLOAD   (on your laptop, only when you want fresh data)
    npm run map:download             → data/sources/osm/area.json            roads, parks, canals, OSM buildings
    npm run map:download-buildings   → data/sources/overture/buildings.json  building outlines traced from satellite images
    npm run map:download-landcover   → data/sources/landcover/worldcover.json built-up / trees / water per 10 m square

 2. SURVEY + BUILD   (on your laptop, a few seconds)
    npm run map:survey   → data/reality/measured-road-widths.json + measured-road-positions.json + area-survey.json
    npm run map:build    → public/chunks/   (then checks it: same as npm run map:check)

 3. GAME   (in the browser)
    npm run dev   → http://localhost:5173              the game: walk around (M = map view)
                  → http://localhost:5173/#lat,lon,…   opens straight into the map view at that spot
                  → http://localhost:5173/layout.html  the 2D plan, for measuring and checking
```

After `npm run map:build`, restart `npm run dev`: the build deletes and rewrites
`public/chunks/`, and a dev server that was already running stops serving those files.

All decisions (where houses go, how wide roads are, which house has a shop) happen
in stage 2. The browser only draws what the chunk files say, so every player sees
the same map.

## Folders

| Folder | What's in it | Who edits it |
|---|---|---|
| `data/config/` | How the world is built and how it looks | You (and me) |
| `data/reality/` | Corrections for specific places, plus survey results | You (and me); survey files are written by `map:survey` |
| `data/story/` | One quest per file: its characters, where they stand, and their dialogue | You (and me) |
| `data/sources/` | Downloaded OSM, satellite and land cover data | Download scripts only |
| `data/*/schemas/` | JSON Schemas so your editor autocompletes | `npm run schemas` only |
| `src/schema/` | The rules for every data file (zod) | Code |
| `src/config/worldConfig.ts` | The one place that reads `data/config/` | Code |
| `src/world/` | Drawing the map in 3D (buildings, street furniture), projection, geometry helpers | Code |
| `src/player/` | Character creator, figure, input, collision, chase camera | Code |
| `src/ui/` | Location panel, mini-map, RPG screens (stats, objective, notices, dialogue box, jhola) | Code |
| `src/npcs/` | The crowd walking the galis | Code |
| `src/story/` | Loading quests, placing quest characters and the quest marker | Code |
| `src/game/` | Game state (money, XP, jhola, flags, quest progress, saving) and running conversations | Code |
| `src/layout/` | The 2D plan view | Code |
| `tools/` | Download, survey, build and check scripts | Code |
| `public/chunks/` | The built map the game loads | `map:build` only |
| `docs/` | The PRD and this file | Anyone |

## What to edit for which change

| You want to change… | Edit | Then |
|---|---|---|
| A colour anywhere | `data/config/palettes.json` (everything else refers to colours by name) | Refresh the browser |
| Windows, doors, shutters, signboards, floor height | `data/config/building-styles.json` | Refresh |
| Road, park, water, tree looks | `data/config/street-styles.json` | Refresh |
| Sky, sun, fog, map-view camera, loading distance | `data/config/scene.json` | Refresh |
| Character options, walking speed, chase camera, mini-map, spawn point, all on-screen Hinglish text | `data/config/character.json` | Refresh |
| Poles, cables, vehicle models (as lists of boxes) | `data/config/street-styles.json` | Refresh |
| Driving any vehicle: per type speed, steering, seat and pose, engine sound, horn, prompt; the starting auto; driving camera | `data/config/driving.json` (every vehicle in street-styles.json needs a profile here; the checker enforces it) | Refresh |
| Camera drag speed, walking speed, character options | `data/config/character.json` | Refresh |
| Kinds of people in the crowd: names, looks, pace, small talk | `data/config/npc-types.json` | Refresh |
| How many people, where, the crowd's seed, how they walk | `data/config/npc-spawns.json` | Refresh |
| How tall each kind of person is, and at which hours they are out on the street | `data/config/npc-types.json` → `heightShare`, `shareOutByHour` | Refresh |
| People stopping to buy from a seller or to chat, giving each other room, how boldly they cross | `data/config/npc-spawns.json` → `crowd` → `stops`, `personalSpace`, `crossing` → `impatience` / `hurry` | Refresh |
| How many vehicles of each kind, how strongly they keep to main roads, where across the road they ride, who slips past slower traffic | `data/config/traffic.json` → `fleet` (`count`, `mostlyOn`, `ownLaneShare`, `filtersPastSlowerTraffic`) | Refresh |
| How much traffic is out at each hour; scooters and autos pulling over at the roadside | `data/config/traffic.json` → `dayRhythm`, `roadsideHalts` | Refresh |
| Cows, buffaloes and street dogs: how many, coats, when they wander, how they step; their shapes are in `public/models/animals.glb` | `data/config/street-animals.json` | Refresh |
| Where people go, how long they stand about, groups, setting off and slowing down, jumping out of a vehicle's way | `data/config/npc-spawns.json` → `crowd` → `trips`, `pace`, `dodge`, `blocked` | Refresh |
| Where traffic goes, giving way at junctions, squeezing past parked vehicles, keeping the road filled out of sight | `data/config/traffic.json` → `trips`, `crossingTraffic`, `noAccidents`, `drawing` | Refresh |
| Grip in turns, engine pull, crashes and scrapes, bikes leaning, braking before getting out | `data/config/driving.json` → `grip`, `crash`, `bodyLean`, `gettingOut` | Refresh |
| Things that can go in the jhola | `data/config/items.json` | Refresh |
| Starting money, XP per level, talking reach, autosave, quest marker, all RPG on-screen text | `data/config/progression.json` | Refresh |
| A quest: who's in it, where they stand, what they say, what each choice does | `data/story/<quest-id>.json` (a new file = a new quest; it points at `./schemas/quest.schema.json`) | Refresh, then `npm run map:check` |
| How many poles, cables, parked vehicles, balconies, stair rooms | `data/config/generation-rules.json` | `npm run map:build` |
| Road widths by type, plot sizes, floor odds, shop odds | `data/config/generation-rules.json` | `npm run map:build` |
| One road's width or kind | `data/reality/roads.json` (get the OSM way id by hovering in the layout view) | `npm run map:build` |
| Some buildings' floors, colour, shop | `data/reality/buildings.json` | `npm run map:build` |
| An area with no generated houses or no trees | `data/reality/zones.json` | `npm run map:build` |
| The nala: which canal it is, its banks and depth, how broken its wall is, how much garbage lies about | `data/config/generation-rules.json` → `nala` | `npm run map:build` |
| How the nala looks: water, wall and garbage colours and shapes | `data/config/street-styles.json` → `nala` | Refresh |
| Wading and swimming; vehicles sinking in the nala | `data/config/character.json` → `movement.water` and `figure.swimming`; `data/config/driving.json` → `water` | Refresh |
| A road's real surface, painted by a person over the satellite picture: in `/layout.html` press P, then M for the marker or E for the eraser, `[` and `]` for the brush size (shown in metres, true to scale), Z to take back a stroke, V to hide or show the paint. The builder moves each painted road onto the middle of its paint and takes its width from it. What was found when the whole settlement was painted (22 Dec 2026) is in `docs/GALI-SURVEY.md` | `data/reality/painted-roads.json` (saved by the layout view) | `npm run map:build` |
| How the builder reads the paint, and the brush sizes | `data/config/generation-rules.json` → `paintedRoads` | `npm run map:build` |
| Fences and walls, rows of trees, and single things (flagpole, high-mast light, hoarding, shed, tent) beside a road, placed by hand | `data/reality/roadside.json` | `npm run map:build` |
| How each kind of fence and each roadside thing looks (things are built from plain coloured boxes) | `data/config/street-styles.json` → `fences`, `roadsideThings` | reload |
| A taxi stand or parking verge: one row, no sheds, its own vehicle mix | `data/reality/zones.json` → `parkingGround` (`rowGapMetres`, `withoutSheds`, `filledShare`, `types`) | `npm run map:build` |
| How many vehicles stand parked along one particular road | `data/reality/roads.json` → that road → `parkedVehicleGapMetres` | `npm run map:build` |
| How much of the real map is in the game | `data/config/map-area.json` → `box` | `npm run map:download`, `npm run map:download-buildings`, `npm run map:download-landcover`, `npm run map:survey`, then `npm run map:build` |
| How many shops have a shopkeeper sitting out front, and who sits there | `data/config/generation-rules.json` → `shopkeepers` | `npm run map:build` |
| One person who stays put (a vendor by a thela, someone sitting at a stall) | `data/reality/roadside.json` → `people` | `npm run map:build` |
| The stool under someone sitting, and how solid such a person is | `data/config/street-styles.json` → `stillPeople`; the sitting pose is `data/config/character.json` → `figure.poses.resting` | reload |
| A loaded vegetable or fruit thela, a spread on the ground | look: `data/config/street-styles.json` → `roadsideThings.kinds`; place: `data/reality/roadside.json` → `things` | `npm run map:build` |
| How tall a building may be for the ground it stands on, and the mix of 1 to 5 floors | `data/config/generation-rules.json` → `buildings.mostFloorsByFootprint` and `buildings.floors` | `npm run map:build` |
| Real building outlines that cover each other (leave the smaller out, pull a poking corner back) | `data/config/generation-rules.json` → `realBuildingOverlaps` | `npm run map:build` |
| A road's real width, marked by a person on the satellite picture: in `/layout.html` press P, click the road's two edges, press S (Z takes the last one back). Several marks along one road give it stretches of different width | `data/reality/observed-road-widths.json` (saved by the layout view) | `npm run map:build` |
| How near a mark must be to a road to count for it | `data/config/generation-rules.json` → `observedRoadWidths` | `npm run map:build` |
| Which measured gali widths are too wide to believe (missed roofs make galis look wide) | `data/config/generation-rules.json` → `roadWidthMeasurement` → `widestGaliBelievedMetres` | `npm run map:survey`, then `npm run map:build` |
| The satellite picture the 2D layout view can show under the map (press P there). Look-only: for checking and measuring against, never saved into the map | `data/config/map-area.json` → `referencePicture` | Reload `/layout.html` |
| How galis are measured from the traced houses: how often to look across, how sure to be of a width, when a gali is cut into stretches, how far a road may be moved to the middle of its gap | `data/config/generation-rules.json` → `roadWidthMeasurement` | `npm run map:survey`, then `npm run map:build` |
| A road that is wider than, or lies to one side of, the line OSM drew | `data/reality/roads.json` → `roads` (`widthMetres`, `shiftLeftMetres`) | `npm run map:build` |
| Treating one OSM road as two (only part of it is wide or raised) | `data/reality/roads.json` → `splits` | `npm run map:build` |
| A road that climbs above street level, with the ground sloping away from it | `data/reality/roads.json` → `raised`; bank sizes in `generation-rules.json` → `raisedRoads`; how the slope is drawn in `street-styles.json` → `raisedGround` | `npm run map:build` |
| Slopes: how much slower the player walks uphill, how hard a slope pulls a vehicle, engine strain on a climb | `data/config/character.json` → `movement.slopes`; `data/config/driving.json` → `slopes` | Refresh |
| A highway's divider: kerb and railing between two carriageways | `data/reality/roads.json` → `dividers`; sizes in `generation-rules.json` → `roadDetails.dividers`; looks in `street-styles.json` → `roadDetails.dividers` | `npm run map:build` (looks: refresh) |
| Open ground: no houses, a parking ground with sheds, a kachra dump yard | `data/reality/zones.json` (`parkingGround`, `dumpYard`, `dropRealBuildingsSmallerThanSquareMetres`); amounts in `generation-rules.json` → `parkingGrounds`, `dumpYards`; shed looks in `street-styles.json` → `sheds` | `npm run map:build` |
| The map area or the focus area | `data/config/map-area.json` | All three downloads, then `npm run map:build` |
| What the checker treats as a problem | `data/config/validation-rules.json` | `npm run map:check` |

## Who wins when two sources disagree

**Road width:** your correction in `reality/roads.json` → an OSM mapper's `width`
tag → a width marked on the satellite picture (`observed-road-widths.json`) → the
satellite measurement (`measured-road-widths.json`) → the guess for the
road type (`generation-rules.json`). The layout view colours each road by which one
it used.

**Buildings:** real outlines (OSM and satellite-traced, via Overture) go in exactly as
they are. Generated houses only fill gaps along galis, only where land cover says
"built-up", never inside a `noGeneratedHouses` zone, and never overlapping anything
already placed. Corrections in `reality/buildings.json` are applied last.

**Floors and looks** are guessed for every building (no open data has heights here)
until a correction sets them.

## The checker (`npm run map:check`)

It runs at the end of every `map:build`. It looks at:
- every data file against its schema; a misspelled field or a wrong type is an error
- colour names: each one used must exist in `palettes.json`
- reality files: every OSM way id they mention must still exist
- people and stories: crowd types exist, looks are real options, and every quest's targets,
  steps, dialogue lines, items and quests it mentions exist; quest characters don't stand
  inside a building or the canal
- the walking network the crowd uses is whole
- the built map: files agree with the manifest, ids are unique, each building is in the right chunk
- geometry: overlaps, buildings on roads or in water/parks, twisted outlines, odd sizes, outside the map

**Errors** are our bugs or broken data, and fail the command. **Warnings** are problems
in other people's data (satellite outlines overlapping each other or a road); they're
listed with a link that opens the game at that spot.

## Where the data comes from, and what we may do with it

| Source | Licence | Use |
|---|---|---|
| OpenStreetMap | ODbL | Roads, parks, water, some buildings. Credit shown in game |
| Overture Maps (incl. Google Open Buildings, Microsoft) | ODbL | Building outlines |
| ESA WorldCover 2021 | CC BY 4.0 | Built-up / trees / water |
| Google Maps, Street View, Earth | Not open | Look only: never traced, copied or bulk-extracted |
| Delhi UDD / Survey of India colony maps (DSSDI) | © Government of India, reproduction prohibited | Look only |
| Your own photos and measurements | Yours | Anything, including adding to OSM |
