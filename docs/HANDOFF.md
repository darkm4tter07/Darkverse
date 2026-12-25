# Handoff — where Darkverse stands (25 Dec 2026)

Written at the end of the session on the old machine, so a fresh session can carry on.
Rules for working in this repo are in `CLAUDE.md`. The full plan is in `docs/PRD.md`
(its status text is stale — trust this file for status) and the code map in `docs/ARCHITECTURE.md`.

## Run it

```bash
npm install
```

```bash
npm run dev
```

Opens on http://localhost:5173. Test in Chrome.

Test options you can add to the address:

- `?hour=22` — fix the time of day (0–23)
- `?weather=<id>` — fix the weather (ids are in `data/config/sky.json`)
- `?at=<lat>,<lon>` — start at a place on the map

With `hour` or `at` in the address it is a test visit (`src/main.ts:149`).

## Where things are

| Folder | What is in it |
| --- | --- |
| `data/config/` | Every tunable value: driving, traffic, people, sky, screens, styles, graphics levels |
| `data/reality/` | The real area: roads, buildings, zones, measured road widths |
| `data/sources/` | Downloaded open map data (OSM, Overture, landcover) |
| `data/story/` | Quests. One so far: `sabzi-for-sharma-aunty.json` |
| `src/schema/` | zod schemas for every JSON file above |
| `src/world/` | Drawing the world: chunks, buildings, roads, sky, vehicles, lights |
| `src/npcs/` | People (`crowd.ts`), road crossing, traffic, the road network |
| `src/player/` | Character, camera, input, driving, collision |
| `src/game/` | Saved state, conversations, player preferences |
| `src/ui/` | Menus, mini map, full 2D/3D map, story screens, save files |
| `src/story/` | Quest logic |
| `tools/` | Map builder, validator, downloaders, schema generator |
| `src/main.ts` | Wires it all together and runs the frame loop |

## What is built

- Milestones M0–M3 done, M1.5 partly (milestone list: `docs/PRD.md`, around line 335).
- The real street map, streamed in chunks, with buildings, poles, wires, parked vehicles.
- Walking, and driving vehicles (with sound, turning wheels, headlights).
- Traffic and people on the streets. People cross roads: look, wait, hold a hand out to a
  coming vehicle (the player's too), walk across — half at a time on wide roads.
- Day and night, street lamps, weather, aeroplanes overhead.
- Character creator, start screens, pause menu, settings.
- Mini map and a full map with 2D and 3D views.
- One quest, with conversations.
- Saving: place, vehicles and time of day, in the browser (`gali-quest:save` in localStorage).
  Settings can also save progress to a file and read one back (`src/ui/saveFiles.ts`) —
  that is how a save moves between computers.
- Graphics levels Low / Medium / High and a Shadows switch (`data/config/scene.json` → `graphics`).
  Computers start on High, touch devices on Low.

## The plan being worked through (from 25 Dec 2026)

The owner's plan has five phases, plus two additions of 25 Dec: road widths (Part A), then terrain (Part B).
Work is on the branch `real-map-and-people`.

| Step | State |
| --- | --- |
| Phase 1: every guess visible | Done. A source beside each building fact (`floorsSource`, `looksSource`, `useSource`), `data/reality/blocks.json`, the truth score at the end of `npm run map:check`, key **C** in `/layout.html` |
| Part A: road widths | Done for F Block only |
| Part B: terrain and flyovers | Done for the whole map |
| Phase 2: one block from open data | Not started: `places.json`, `street-fronts.json`, `tools/download-heights.ts` |
| Phase 3: buildings and streets | Not started. Open shops, fitted windows, ledges, awnings and trim are already in |
| Phase 4: people | People and animals done (below). Vehicle models not started |
| Phase 5: one world for all apps | Not started. The browser still decides laundry, open shops, coolers and awnings |

### Part A, road widths: what was done and how to do the next block

- F Block has no road with `widthSource` "rule" left. Where trees or shadow hide an edge it says "estimated".
- North-south galis lay about 2 m west of the real gap between the houses, and most are 2 to 2.5 m wide, not 3.
- Roads now follow the paint between OSM's points too (`paintedRoads.addPointWhenOffMetres`), and a new width
  begins at a 0.8 m change.
- Roads OSM does not have go in `data/reality/roads.json` → `added`. The dirt track is the first.
  It is drawn as an ordinary gali; it has no dirt surface of its own yet.
- **Next block:** in `/layout.html` press P (picture), V (hide the paint). For each gali look across it for the dark
  gap between the bright roofs: that gap is the lane. Rub out the old 3 m paint, paint the new width, rebuild, and
  compare the drawn edges with the picture. Whole map still on "rule": 34.9 km.

- An outline that covers the middle of a painted road is dropped (`clearedRoads.dropWhenCoversMiddleMetres`):
  the road can be seen in the picture, so the outline is what is wrong.

### Part B, terrain and flyovers

- `npm run map:download-terrain` saves Copernicus GLO-30 heights (roofs and trees included) in `data/sources/terrain/`.
  The builder keeps only the low end around each point and blends it (`generation-rules.json` → `terrain`). It is an
  estimate. Street level at the start is 0; the land goes from about +12 m in the north-west to −2 m at the canal.
- One height function: `heightAt(x, z, standingAt?)` in `src/world/raisedGround.ts`. Give it the asker's own height and
  it answers with the flyover they stand on; leave it out and it answers with the ground.
- Flyovers: `data/reality/roads.json` → `flyovers` (heights and ramp lengths are estimated), built by
  `tools/build-map.ts`, drawn by `src/world/flyovers.ts`. Whether two things meet is judged by their difference in height (`isSameLevel` in `src/npcs/traffic.ts`).
  The builder stops if a road on the ground runs through the solid foot of a ramp.
- Known limits: pillars are not solid; the player can step off the open side of a deck above 3 m and drops to the
  ground; the canal's surface can still be walked on, as before.

### The crossing at 28.4863, 77.3144, and what came out of it for every street (25 Dec 2026)

- Roofs can be traced by hand: `data/reality/buildings.json` → `traced`. A `traced-…` id adds a roof, an `overture-…` id
  redraws that outline. The plan's step 3 can use this instead of a separate `street-fronts.json`. Two are done.
- The yellow corner house is marked "owner": Vikas showed Street View pictures of this one corner in chat. The plan says to
  take no more facts from Street View, so do not extend this to its neighbours. Shop names and adverts are invented.
- New parts the map builder picks for every house (all guesses, shares in `generation-rules.json` → `buildings`): `balconyRailing`
  (iron bars or a wall of blocks with holes), `bareBrickSides`, `sideFrontEdge` (second road-facing wall of a corner house).
- A corner house now faces its widest road, not the nearest one (`cornerHouses`); a flyover overhead does not count. That turned 376 houses.
  A shop with three or more walls on roads shows shutters on two of them only.
- Rubble and slabs beside the roads: `generation-rules.json` → `streetMess`. Not solid. Dust over the road edges:
  `street-styles.json` → `roadSurface.edgeDust`, drawn by `src/world/roadDust.ts`. Both only on the nearest map tiles.
- Known: the northbound Mathura Road ramp runs into the edge of the map at 4 m height, and the main deck's side cuts across it
  there. Barricades at the ends of the flyover roads were offered; Vikas has not answered yet.

### Houses off the roads, no gaps, empty plots, the 60 Feet Roads (25 Dec 2026, Vikas's rules)

- No house stands on a road: real outlines are cut back to its edge (`generation-rules.json` → `trimOffRoads`). No pole does either.
- Houses share walls unless a gali or an empty plot lies between: `tools/houseOutlines.ts` (`closeGaps`, checked by `undoOverlaps`),
  rules in `houseWalls`. Strips left along the roads get a narrow house (`leftoverPlots`). This made about 2,900 more invented houses,
  so the share of guessed outlines went up to more than half. About 930 real outlines grew to more than twice their size; hand-checked ones never grow.
  A house closed in on its front side has no front: no balcony, shop or trim (`isBuiltAgainst`).
- Empty plots (`emptyPlots`): 5% of the invented plots, plus every pocket still open along a road. About half have a broken wall,
  most are a dump. Which plots are empty is a guess.
- No drain-and-slab strips on the inner roads any more (`roadDetails.drains.onRoadKinds` is empty).
- 1st 60 Feet Road (188608000, 188607967) and 2nd (188607982, 188607972, 1076016890) are 10 m now, by paint. South of the wide
  crossing the 2nd was 10 to 11 m already; its last stretch at F Block stays 3.7 m, as in the picture.
- `builtOutFromFloor`: upper floors in bare brick out to the edge of the balcony. The corner house at 28.4862, 77.3143 has it by hand.
- Walls right against a taller neighbour are left out (`hiddenWalls`). Market start on High: 366 draw calls, 1.05 M triangles
  (limit 1.1 M): little room is left.
- Known: yards in the middle of a block that no road reaches stay bare ground; 145 or so downloaded outlines still overlap a little.
- `npm run map:build` takes about 30 seconds now.

### The school at the end of the 1st 60 Feet Road, and shopkeepers indoors (25 Dec 2026)

- School at 28.4937, 77.3102: shape traced from the satellite picture, looks from a photo and the words of Vikas, who studied there.
  Its name is written nowhere in the game. Lawn, hedge, back ground, walls and an open gate; the ground floor corridors can be walked.
- New general parts: `traced.corridorWalls` (open corridors on every floor, `building-styles.json` → `corridor`), `zones.lawn`,
  things `open-gate-leaf` and `hedge`, fence `low-front-wall`.
- The end of the road: shops on the right, the corner house on the left and the low hall are marked "owner" (his words and pictures).
- Shopkeepers are inside their open shops, behind the counter (`src/world/shopBays.ts` says which shops are open).

### Badarpur border toll and the metro line (25 Dec 2026)

- Toll at 28.4899, 77.3044: two roofs from OpenStreetMap (ways 352254705, 698572469), islands and booths placed clear of OSM's
  roads, paved ground and a car stand. All of it is data: `roadside.json` → things `toll-*`, `zones.json` → `paved`. No boom
  barriers: the news of 2026 says the toll is taken without stopping. Heights and the look of the booths are guesses.
- Metro viaduct (Violet Line): `roads.json` → `viaducts`, drawn by `flyovers.ts` with tracks. 11 m high is an estimate. No trains yet.
  The station is a plain platform with a roof (thing `metro-station`).
- Not done from Vikas's aerial picture: the big building with the green lawn between the flyover and the bypass, buses on the car stand.

### Pavements, the toll as real road, the school yard (25 Dec 2026, evening)

- Raised pavements along every main road (`roadDetails.pavements`, `src/world/pavements.ts`): a kerb stops the vehicle the player
  drives (`collision.ts` → `stopsAtKerbs`), people step up (`footingAt` in `main.ts`). They stop at side roads, pillars and the toll.
- Paved ground (`zones.ground: "paved"`) is drawn as main road, over the roads that cross it, so a toll plaza has no seams.
- School yard: lawn only in the middle, cement from the gate to the building, soil with cycles along the front wall. Walls have a
  thickness (`fences.kinds.*.thicknessMetres`), the gate is `arched-iron-gate` (`openingMetres` lets people through).
- Water tanks always stand on the roof. No invented house within 12 m of a flyover or the metro line (`flyovers.noHousesWithinMetres`);
  real ones under the metro line are kept low enough to fit.
- Customers stand in front of a shop, not in it (`npc-spawns.json` → `atSellers.inFrontOfShopsMetres`).
- Traffic does not know about kerbs or roadside things; it keeps to its road, so keep both off the roads.

### Molarband entry from the highway: footbridge, transformer, real roofs (25 Dec 2026, night)

- The owner is going house by house from here (entry road 188607999, left side first). Ten roofs traced, five open plots, three houses
  set from his pictures (`buildings.json`). The rest of the houses' floors and colours are still guesses.
- Foot-over-bridge (`roads.json` → `footbridges`, `src/world/footbridges.ts`): decks, roofs, columns, crossbeams in the manifest.
  `RaisedGround` holds people up on it like on a flyover; `FootbridgeWalkways.walk` keeps them between the railings and
  `outlinesNear` makes ramps and columns solid on the ground. Heights are above the land, without the banks of raised roads.
  The roofs are hidden while the player is up there. Vehicles may ride the ramps and
  the span (owner, 25 Dec 2026), as far as they fit between the railings, never the stairs: `inTheWayOfWheels`. NPCs do not use the
  bridge. The 2D maps do not show it.
- `roads.json` → `leftOut`: OSM roads that are not there. The track by the bridge and the highway's service road are in `added` (102, 103).
- Things without any writing on them: `transformer-cage`, `tin-kiosk`, `stone-plaque`, `blue-board`, `broken-barrier`.
- Reading positions off a screenshot of the layout view: the screenshot is wider than the page, so scale by page width / picture width.
- Trees more than one chunk away have a simpler shape. See the by-pass section for the newest numbers.

### The by-pass, colony side (25 Dec 2026, night)

- The owner's list of what matters: the three 60 Feet Roads, the nala road, the by-pass (its outer lane towards the colony is dirty, with
  animals), Mathura Road with toll, flyovers and metro station, the roads coming in from the by-pass, a few galis joining the 60 Feet
  Roads. Work road by road in this order, not block by block.
- He asked that Claude looks at Street View itself (his plan is changed). Place by place, only to see how a place looks: no picture is
  saved, no real name copied, nothing collected in bulk; positions, outlines and heights come from open sources.
- New kind of road: `dirt` (never surfaced). Tracks 101 and 102, and lanes 104 (along the huts) and 105 (towards Badarpur).
- `streetMess.garbage`: kachra along dirt lanes. `street-animals.json`: buffaloes (dirt lanes only); `timesAsManyOn` puts more cows and dogs there.
- `dividers.lamps`: lamps on the by-pass's divider. They do not light up at night yet.
- One-floor brick huts along lane 104, a white temple, a painted wall with a red building, the auto stand before Badarpur, and the long
  wood on the Faridabad side in place of invented houses.
- Cheaper to draw: water tanks have no bottom and fewer sides far away; breakers, covers, potholes and people in shops only near the
  player; flyovers and the metro line only within 900 m (`flyovers.shownWithinMetres`). Market start on High: 378 draw calls,
  1.077 M triangles (limit 1.1 M).
- Not done there: tin sheets and washing lines on the huts, the broken kerb and railing near the 1st 60 Feet Road, hospital row.

- The park side of the footbridge follows two pictures of the owner (26 Dec 2026): no buildings, a `triangle-grill`, a raised pavement
  (`roads.json` → `pavementOn`), lattice towers (their wires are not drawn), palms, pole transformer. `turnDegrees` swings a part of a thing round its middle.
- A hand-placed fence may run right along a road's edge; it only opens where a road crosses it.

### Five lanes on each side of the by-pass (26 Dec 2026)

- Owner: 3 lanes on the main road, a divider, 2 on the side road, all the same tar. `roads.json` → `lanes` (drawn as main-road tar with
  `roadSurface.laneLines`, whatever the road's kind). Main roads 1306306858 and 1105780781 moved apart by satellite measurements.
- Side roads: 103 and 106 on the colony side, 1504444808 on the other. The mud strips 104 (huts) and 105 lie outside them; the
  animals, kachra and parked vehicles are there.
- `dividers` with `withRailing: false` are low kerbs (`roadDetails.lowKerbs`): people step over, vehicles stop (`pavements.ts`).
  A divider is two painted kerbstones with dirt, grass and litter between them (`roadDetails.ts` → `addKerbedStrip`).
- Within one mesh three.js draws materials in the order they were made: lane paint must be made last (`meshBuilders.ts`).
- The painted wall's red building is cut back 1 to 3 m so the lanes fit; the real side road is narrower there. North-west of the 1st 60
  Feet Road the side road was the old narrow one then; both are put right in the section below.

### The whole by-pass against Street View (25 Dec 2026)

- Looked at from 14 spots, both sides, all directions. Where the parts are: side road 106 (hospital row, gali mouth at x -590 to the school),
  mud strip 104 (school to entry road, no kerb there), side road 103 (entry road to the map's edge), 1504444808 (Faridabad side).
- `roads.json`: `parkedVehicleTypes`, `parkedVehiclesOn`, `poles`, `yardMetres` (open yard before the huts), `leftOut.onlyUpTo` (cut the first
  part off an OSM way). The crossings and the U-turn through the divider are left out: the railing runs on there.
- `roadside.json` → `signs`: real writing on boards and walls, drawn by `src/world/signs.ts` (one picture per chunk). No phone numbers, no
  private people's names (a doctor's advert was left out), no logos.
- New vehicles: `tempo`, `truck`, `bus` (street-styles.json → vehicles; driving.json; traffic.json → fleet). They can be driven.
- Traffic (`traffic.json`): `staysDrawnMetres` and `joinOnlyBeyondMetres` 80 stop vehicles popping in and out near the player;
  `longVehiclesTurnRoundIfRoadIsLengthTimes` stops trucks and buses backing along a main road.
- Hand-placed positions: use the numbers in `src/world/projection.ts`, not 111320 m a degree: that is 3 m off at the north end of the by-pass.
- By eye or guessed: colours of single huts, floors of the towers near Mathura Road (its Faridabad side is from 2022 pictures), where side
  roads run back into the main road. Not done: tower wires, lamps at night, tin sheets and washing on the huts, cement blocks at the
  Sector 37 slip road, unfinished frame building behind the thelas.
- Known: long vehicles cut corners over a kerb now and then (under 0.5 % of the time); two scooters can still block a 2.4 m gali.

- Reviewed for overlaps, and fixed: walled plots in the kerb strip, houses in the grill and on the tar, the red building in its wall, signs
  behind shop boards, the empty auto stand. `buildings.json` → `frontFacesDegrees` names a shop's front where no road is near.
- Vehicles from parking grounds are now named after their zone, so adding a zone no longer mixes them up. A save from before this may show
  such a vehicle twice, once: where it was left and at its old place.
- The U-turn at (-606, -32), before the hospital row, is real (Vikas): `roads.json` → `dividers.openings`, 33 m long.
- Not fixed: the school block overlaps one house and the end of gali 188610253; a pole stands in front of the Faridabad stairs.

### The entry lane from the footbridge to the 3rd 60 Feet Road (25 Dec 2026)

- OSM way 188607989, about 95 m. 30 houses traced one by one from Street View (inside: Apr 2022, its mouth: Apr 2026), hardly any shops,
  6 m wide (measured against people, not by the gap between roofs: balconies hang about 1 m over the road on both sides), and one long
  slope of 30 m down from the entry road (`roads.json` → `raised`).
- New, for any house in `buildings.json`: `upperWallColour`, `wallFinish`, `floorHeightMetres`, `wornShare` (fallen plaster), `doorColour`,
  `stoneSlabs`. Drawn by `src/world/oldHouses.ts`, sizes in `building-styles.json` → `oldHouses`. A house with other floor heights is
  drawn at the usual size and squeezed upwards (`surfaceCollector.ts` → `BuildingBase`); `buildingHeight()` gives the real height.
- By eye: colours and floor heights. Which patch of plaster is missing where is not copied. Not drawn: stacked bricks at the brick plot,
  open drains beside the walls, cloth and carts at the doors. Stone slabs are not solid.
- North of the lane (1248002826) half the houses have shops now (was 90 %); its houses are still guesses.

### Jump and crouch (25 Dec 2026)

- A divider's kerb is a step to feet now and only its railing is solid (it was one block 3 m wide, which threw a jumper up to 1.9 m).
  To wheels the whole kerb is still a wall (`collision.ts` → `chunkKerbs`).
- Known, not done: about half the traffic on each side of the by-pass drives the wrong way. No road is marked one-way
  (`src/npcs/roadNetwork.ts`); it needs a one-way flag in the map data.

- Vikas asked for both. Space jumps, C crouches and stands up again (also: sprinting, jumping, water). Numbers: `character.json` →
  `movement.jump`, `movement.crouch`; poses: `figure.jumping`, `figure.crouching`. On phones there is a button for each.
- Only fences and dividers have a height in `collision.ts`, so only those can be jumped over (up to 1.45 m). Nobody can land on a vehicle yet.
- Poses seen in the browser; clearing the grill, the divider and walls checked with the real collision code in Node, not played at full speed.

### Exact next step

Phase 2, step 1 of the plan: `data/reality/places.json` with a schema, for named roads, blocks and galis (the names
and way ids are in the plan's table). Check the 40 Feet Road (188607998) against the picture first: 3 m looks too narrow.

### People and animals: the models

`public/models/people.glb` (4 outfits, 4 levels of detail) has real human bodies from MakeHuman (CC0) with clothes wrapped round them;
`public/models/animals.glb` has cow, buffalo and dog, standing with bones and lying down. Both were made in a cloud workspace by the
Python scripts in `tools/models/people-and-animals/` (see its README; they can't run on the owner's PC). The old `build-people.ts` is gone.
`src/player/peopleDrawing.ts` draws the people; `src/npcs/animalDrawing.ts` draws the animals, one draw call each.
Colours and poses: `character.json` → `figure`; who wears what: `npc-types.json`; coats: `street-animals.json`.

### How people, traffic and vehicles behave (25 Dec 2026, night)

- Nobody wanders at random any more. People and vehicles plan trips along the road network (`src/npcs/routes.ts`). People go to a
  seller, a corner or a doorstep, stay a while, and stand in small groups. Blocked, they try the other side, then squeeze past.
- What was wrong, measured in a simulated 4 minutes with a still player (before → after): people turning straight round 1.3 to 2.2 → 0.15
  to 0.3 times a minute each; vehicles on the main road driving through each other 28 to 34 % of the time → under 1 %, because they froze where
  they left the drawn 16 and others drove onto them. Unseen traffic keeps moving all over the map, a few vehicles each frame.
- A crash used to depend on the frame rate (a 20 degree scrape stopped a vehicle at 60 fps and not at 120). It goes by angle now.
- Turns are limited by grip, bikes lean, and asking to get out at speed brakes first.
- Drawing cost with the new models: about 3 to 4 % more triangles than before at the market, about the same number of draw calls.
- Watched live after the merge (real Chrome, 120 FPS, 25 Dec 2026): all four outfits, walking, buying, groups, riders, e-rickshaw
  passengers, animals standing and lying, a motorbike ridden with the keys. Seen in a simulation only: scrapes at 10 to 45 degrees.
  Not tried: a phone, a slow PC, driving a car or an auto by hand. The numbers in the JSON files are still first guesses.
- Fixed after the merge: stopped vehicles turned on the spot into the one beside them (`traffic.ts` → `wouldSwingIntoTraffic`); an
  animal's head was not solid (`headReachMetres`), lying cows hung on their knees (`lyingSinkMetres`), animals walked through parked
  vehicles, and shadows lost their lowest 40 cm so everything low seemed to float (`scene.json` → `shadowNormalBiasDots`).
- The real new-game start (not a saved place) drew 1.17 to 1.28 M triangles as the camera turns, 1.17 to 1.29 M with the new models (and the bits in the dividers' dirt drawn only nearby).
  So the 1.1 M limit was already broken before them; the houses far away are what must get cheaper.
- Known: in very narrow galis the camera goes into balconies, because it only keeps out of the houses themselves.

## Open question: 30–35 FPS on other PCs

On the development Mac the game runs at 120 FPS. On other PCs the owner sees 30–35 FPS. Cause not confirmed.
Speed work waits until the game runs on the Windows PC. Until then stay under 1,000 draw calls and 1.1 million
triangles at the market start point on High (`darkverseRenderer.info.render` in the browser console).

## What is left

- **M4 Living neighbourhood** — annoyance meters, shouting, 3 argument events, reputation
  per block. (Day/night already exists.) Recommended next.
- **M5 Content** — Act 1: 5 main + 10 side quests, 20 story NPCs, Hinglish lines.
- **M6 Polish and launch** — PWA, performance pass, public link.
- Matching more real places on the map.

## Ideas offered, not yet decided

Don't start these unasked.

- 30 FPS cap for phones
- A draw-distance setting
- Clouds, rain sound, wet roads
- Saving where traffic and people are
- One small overview file for the 2D map
- Removing the unused "painted" breaker flag
- Updating the stale status text in `docs/PRD.md`
