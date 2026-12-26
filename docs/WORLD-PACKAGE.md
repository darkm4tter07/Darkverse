# The world package

Everything that every version of Darkverse shares. It is made in the Darkverse web repository with `npm run world:export`;
`world.json` says from which commit. **Never edit anything in here in another project:** change it in the web repository, export again, copy again.

| Folder | What is in it |
| --- | --- |
| `map/` | The built map: `manifest.json` (whole map), `walking-network.json` (all roads as a network), and one file per 128 m square, e.g. `0_1.json` |
| `map-schemas/` | JSON Schemas of those three kinds of file, with a description of nearly every field |
| `config/` | Every setting: vehicles, traffic, people, animals, sky, colours, building styles, texts. Each has its schema in `config/schemas/` |
| `story/` | Quests and their dialogue |
| `models/` | People, animals and trees as plain `.glb` |

## Where things are

- Units are metres and degrees. The web game has **x = east, y = up, z = south**. Unity has z = forward, so use **Unity z = −(web z)**: then +z is north.
- Headings are compass headings: 0 = north, 90 = east, clockwise. After flipping z that is exactly Unity's rotation about y.
- Flipping one axis turns every triangle inside out. Shapes you build from outlines need their corners in the other order; for the models, check
  which axis your glTF importer flips, and correct for it once in one place.
- Square `c_r` covers x from `c`×128 to (`c`+1)×128, and web z from `r`×128 to (`r`+1)×128.
- Flat lists of numbers: outlines are `[x, z, x, z, …]`. Others have a fixed number of values per thing; the schemas say which.
- Heights in a square are above the ground there. The ground itself is `terrain`, `raisedRoads`, `flyovers` and `nala` in the manifest.
  `src/world/raisedGround.ts` in the web repository shows how one height comes out of them.
- The player starts at x 50.3, web z 224.5 (square `0_1`), heading 169.

## The models

- Drawn in metres. `people.glb`: four outfits, each as `-near`, `-mid`, `-far` and `-tiny` (about 8,500 / 2,900 / 1,000 / 280 triangles), one skeleton.
  `animals.glb`: cow, buffalo, dog, each `Standing` (with bones) and `Lying`. `trees.glb`: four trees, wood and leaves apart, one metre high.
- People and animals have a column `_PARTANDSHADE`: which body part a corner belongs to, and how shaded it is. Colours come from it: shirt, skin, hair and
  so on each take one of the person's colours. An importer that drops this column leaves everybody one colour.

## What is not in the map files yet

The web game works these out while drawing: which shops are open and what they sell, laundry, coolers, air conditioners, awnings, TV dishes,
trim, peeling plaster, door lamps, the look of windows. It picks with `SeededRandom` (`src/world/seededRandom.ts`): the same text always gives the same
numbers. Until these are moved into the map files, another version either leaves them out or ports that small class exactly, and asks in the same order.

People and vehicles are worked out from `config/npc-spawns.json` and `config/traffic.json` with the same class, so they can be ported as well.

## Licences

The map data comes from OpenStreetMap and Overture Maps (ODbL) and ESA WorldCover. Every version must show the same credits as the web game
(`config/screens.json`), and map data that is published stays under the ODbL. The human bodies are from MakeHuman (CC0).
Google Maps and Street View were only looked at; nothing of theirs is in here, and nothing may be added.
