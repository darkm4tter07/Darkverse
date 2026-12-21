# PRD — Gali Quest (working title)

A free, browser-based 3D RPG built with Three.js, set on a real map of one small
neighbourhood: the Molarband Extension area of South East Delhi, between Faridabad
Road and the Agra Canal.

- Status: draft v0.2, 20 Dec 2026 (v0.2 adds Vikas's answers: no combat, verbal
  arguments, seeded NPCs, Hinglish, real landmark names, landscape mobile + installable app,
  and the "matching reality" workflow)
- Owner: Vikas
- Map centre: 28.48726, 77.31396
- Map box (MVP): lat 28.4835 → 28.4910, lon 77.3090 → 77.3190 (about 1 km × 0.8 km)

Anything marked **(assumption)** is a default picked for this draft. Change it freely.

---

## 1. The idea in one paragraph

You play a young local who knows every gali in the neighbourhood. People keep
asking you for help: a parcel that has to reach Gali No. 19 before the light goes,
a lost goat, a cricket match that needs one more player. Every quest is a reason to
walk the real lanes, and as you help people you level up, unlock new parts of the
map and learn the neighbourhood's story. There's no combat. The drama is verbal:
people shout at you when you annoy them, and neighbours get into arguments you can
calm down or make worse.

The streets, parks, canal and landmarks are real, with their real names. Houses
start as generated placeholders and get replaced with real-looking ones, place by
place, from reference photos (section 5.4). The people and story are fictional.

## 2. Goals and non-goals

**Goals**
1. It runs in a normal browser (desktop first, mobile second) with nothing to install.
2. It costs nothing to host or play: static hosting only, no paid APIs, no server.
3. The streets, parks and canal follow the real layout, so a local recognises the place.
4. The map loads in chunks around the player, so a bigger map later doesn't mean a
   bigger download up front.
5. The RPG basics are fun: quests, dialogue, inventory, levels, saving.

**Non-goals (for the MVP)**
- Multiplayer. It needs a server, and servers cost money. Single player until then;
  the world feels alive through seeded NPCs (section 4.7).
- Combat of any kind. Conflict is verbal only.
- Accurate building heights or how real houses look. These are guessed, not measured.
- Any area outside the map box above.
- Google Maps data of any kind (see section 5).

## 3. Who it's for

- **Primary:** people from or near the area, who'll enjoy finding their own lane.
- **Secondary:** casual RPG players on a laptop who like short, chill quest games.

## 4. Gameplay

### 4.1 Core loop
Explore the lanes → meet an NPC → take a quest → go somewhere or do something →
get a reward (XP, items, money, a new area or shortcut) → explore further.

### 4.2 Camera and controls
- **Camera:** angled top-down camera that follows the player, at about 45–55°
  **(assumption)**. Galis are 3–6 m wide with tall walls, so a behind-the-shoulder
  camera would keep getting blocked. Walls between the camera and the player fade out.
- **Desktop:** WASD or arrow keys to move, mouse to rotate the camera, E to talk or
  use, I for inventory, M for the map.
- **Mobile:** played in the browser in **landscape**. A virtual joystick on the
  left and action buttons on the right. In portrait, the game shows a "rotate your
  phone" screen.
- **Installable app (PWA):** the game can be added to the home screen and opens
  full screen like an app. It needs a manifest file and a service worker, which
  also caches the game files so a second visit loads fast. Android can lock
  landscape when the app is opened from the home screen. On iPhone, locking may not
  be possible (not yet checked), so the "rotate your phone" screen covers that case.

### 4.3 RPG systems (MVP)
| System | What it does |
|---|---|
| Character creator | Pick a name, then change looks: body type, skin tone, hair, clothes and colours. Looks can be changed again later in game |
| Stats | Level, XP, stamina (drops while running, refills when walking), money |
| Quests | Main and side quests, each with steps such as "go to", "talk to", "bring item", "be there before time" |
| Dialogue | Branching conversations with choices; choices can set flags that later quests read |
| Inventory | Grid of items; items with quest tags can't be thrown away |
| Reputation | One reputation number per area (block of lanes); a higher one unlocks quests and shortcuts |
| Day/night | A short cycle (about 12 real minutes per game day); some NPCs and quests only show up at certain times |
| Save | Auto-saves to the browser on quest steps and every minute; also export/import a save file |

### 4.4 No combat: shouting and arguments instead
Conflict is verbal only. Nobody gets hit, ever.

**NPCs react to you.** Every NPC type has a list of things it dislikes. Each NPC
has an annoyance meter, and doing something it dislikes near it fills the meter:
| Meter | What happens |
|---|---|
| Low | Ignores it, or gives a look |
| Medium | Mutters a line ("Arre dekh ke chal na...") |
| High | Shouts at you, by name if they know you ("Oye! Tu phir aa gaya?") |
| Full | Shouts, and tells their neighbours. Your reputation in that block drops, and some quests close until you make up |

The meter slowly drains over time. Apologising in dialogue, or doing that NPC a
favour, drains it faster.

Examples of dislikes: running into someone, standing in a doorway, entering
someone's gate, the cricket ball hitting a window, littering, being loud at night,
blocking a vehicle in a narrow gali.

**NPCs argue with each other.** Neighbourhood arguments start on their own from
"argument events":
- whose turn it is at the water tanker,
- a bike or car parked in front of someone's gate,
- garbage left on the wrong side of the lane,
- loud music or a function late at night,
- the kids' cricket ball, again.

When one starts, the two NPCs shout lines at each other, other NPCs gather and
pick sides, and it calms down after a while. You can walk in and use dialogue to
calm it down, take a side, or make it worse. Each choice changes your reputation
with the people involved. Some arguments are side quests.

### 4.5 Content for the MVP
- 1 main story act with 5 main quests: slice-of-life neighbourhood drama **(assumption)**.
- 10 side quests, several of them started by arguments.
- 20 hand-written story NPCs, plus seeded crowd NPCs (section 4.7).
- The real landmarks: Atal Park, Saraswati Park, the Agra Canal, the main roads.

### 4.6 Respect for a real place
Landmarks keep their real names: parks, roads, the canal, the school, the temple.
People live here, though, so:
- All NPCs are fictional. No real people's names, and no real house is marked as
  "someone's house".
- Shops are fictional, with made-up names, unless the owner says yes to using theirs.
- Shouting and arguments never happen at or about the temple or the school. They're
  calm places in the game.

### 4.7 Seeded NPCs
You decide how many NPCs (N), what kinds there are (M types), and where they live.
That's all in data files, not code:
- `data/npc-types.json`: one entry per type, with how they look, what they dislike,
  their daily schedule, their Hinglish lines, and how quickly they get annoyed.
- `data/npc-spawns.json`: a list of "put this many of this type here" entries. The
  place is a lat/lon or a named area.

Each NPC gets its name, looks and home from a seeded random number, so the same
seed gives the same neighbourhood every time. Change the seed and you get a new
crowd.

Starting types **(assumption)**: aunty, uncle, shopkeeper, chai-wala, kids (cricket
crew), college student, delivery rider, e-rickshaw driver, sabzi-wala, security
guard, dadi/dada.

NPCs walk along the OSM road network. They find their way with the same road map
the pipeline builds (section 6.2).

### 4.8 Language: Hinglish
- All dialogue, shouting lines and UI text are in Hinglish written in English
  letters ("Beta, zara sabzi le aana").
- Text lives in data files, not in code, so a Devanagari or English version can be
  added later without touching code.
- Each shout and mutter line has a few variants, so the same NPC doesn't repeat
  itself.

## 5. Map data — where it comes from

### 5.1 Why not Google Maps
Google's terms don't allow copying their map data or imagery into your own product,
and that includes tracing over their satellite view or screenshots. The one
allowed route is their Map Tiles API (Photorealistic 3D Tiles), which renders
in Three.js, but:
- it needs a billing account and API key, and costs money above a free monthly
  amount (check current pricing before relying on it),
- tiles can't be saved or bundled with the game, so every player streams them live,
- Google's logo and credits have to stay on screen,
- the 3D mesh is one solid shell: no separate buildings, so collision and
  interiors are hard,
- coverage of this exact area in 3D isn't confirmed.

That breaks goal 2 ("costs nothing"), so the game uses OpenStreetMap instead.

### 5.2 OpenStreetMap (OSM)
OSM is a free, open world map built by volunteers. Licence: ODbL. In short:
- the game must show "© OpenStreetMap contributors",
- if you publish the map data you extracted, it has to be shared under ODbL too.
(Plain summary only, not legal advice. Read the OSM copyright page before launch.)

**What OSM has for this map box (checked 20 Dec 2026):**
| Feature | Count | Verdict |
|---|---|---|
| Roads and lanes | 236 segments (197 residential, 18 living streets, Faridabad Rd, DND–KMP Expressway) | Good: enough for the full street layout |
| Buildings | 653 outlines, none with a floor count | Patchy: the area really has thousands of houses |
| Parks | 3 | Good |
| Water | 6 (Agra Canal, Gurgaon Canal) | Good |
| Street names | Almost none ("Gali Number 62" etc. are not in OSM) | Missing |

**Filling the gaps (in use since 20 Dec 2026):**
1. **Satellite-traced buildings:** Overture Maps (ODbL) merges OSM with outlines that
   Google Open Buildings and Microsoft traced from satellite images. For the map box
   that's 2,557 real outlines (653 OSM + 1,839 Google + 65 Microsoft), with no heights.
   `npm run map:download-buildings` fetches only the parts of Overture's files
   covering the box.
2. **Satellite land cover:** ESA WorldCover 2021 (10 m, from Sentinel images,
   CC BY 4.0) says whether each 10 m square is built-up, trees, grass, bare or water.
   `npm run map:download-landcover`.
3. **Generated houses** fill the remaining gaps along galis, **only where land cover
   says built-up**, so open ground stays open. Each house's look comes from a seeded
   random number, so it's the same on every visit.
4. **Trees** go where land cover says trees.
5. **Heights are still guessed** (1–5 floors). Google's 2.5D building height data
   exists but isn't downloadable as plain files (it's in Google Earth Engine); a
   possible later step.
6. **Street names:** add them to OSM yourself from your own local knowledge
   (that's allowed and helps everyone), or name lanes in-game.
7. **Google Maps** may be looked at as a reference, like reference photos (5.4),
   but never traced or bulk-copied.

### 5.3 What stays fixed, what gets more real over time
| Layer | Comes from | Changes? |
|---|---|---|
| Layout: roads, galis, parks, canal, building outlines | OSM | Only when OSM is updated |
| Houses, first version | Generated, 2–5 floors | Replaced bit by bit |
| Real-looking places | "Reality entries" made from reference photos (5.4) | Grow every session |

### 5.4 Matching reality, one place at a time
The loop, repeated slowly:
1. **You send** a reference image (Google Earth, Street View, or your own photo)
   plus the place's **coordinates**. Right-click the spot in Google Maps and click
   the numbers at the top to copy them. Also say which way the camera faces
   ("looking north up Gali No. 19").
2. **I describe** what's there: number of floors, wall colours, balconies, grills,
   shutters, water tanks, wires, trees, shop fronts, and how wide the lane is.
3. **I write a reality entry** for that spot in `data/reality/`. It points at the OSM
   building (or the block) and replaces the generated house with those details.
   Landmarks (park gates, the temple, the school) get their own hand-built models.
4. **We compare** a screenshot from the game, taken from the same spot and direction,
   with the reference. Fix it, then move on.

`data/reality/progress.json` marks each chunk as generic, partly real or real, and
the in-game debug map colours chunks to match, so it's easy to see what's left.

**Rules for reference images**
- Google images are used only as a **reference to look at**. They never go into the
  game as textures, and building outlines are never traced from Google's satellite
  view: outlines and positions come from OSM. Anything learned from Google images
  also must not be added to OSM, because OSM bans data copied from Google.
- Your own photos are fully yours. They can be used as textures, and what you see
  in person can go into OSM.
- (Plain reading of the terms, not legal advice.)

### 5.5 Official survey maps (checked 20 Dec 2026)
Delhi's Urban Development department publishes Survey of India (DSSDI) maps for each
regularised colony block, including Molarband Extension (e.g. Reg. 1211, 305, 1109):
2007 building footprints, road centre lines, gali names, land parcels, 11 kV lines.
They give **no road widths**, and are marked "© Government of India, reproduction
prohibited", so they're look-only. Exact widths come from the RWA layout plan, your
own tape measurements, or OSM `width` tags (which the build reads).

## 6. Technical design

> The code layout below was the starting plan. What's actually built, and what to
> edit for which change, is in [ARCHITECTURE.md](ARCHITECTURE.md).

### 6.1 Stack
| Part | Choice | Why |
|---|---|---|
| Language | TypeScript | Catches mistakes early in a game that will grow |
| Build | Vite | Fast dev server, simple static build |
| 3D | Three.js | What you asked for |
| UI | Plain HTML/CSS on top of the canvas | Menus and dialogue are easier in HTML than in 3D |
| Saves | Browser storage (IndexedDB) | No server needed |
| Hosting | GitHub Pages, Cloudflare Pages or Netlify (free tiers) | Static files only |

No physics engine in the MVP. The player walks on flat ground, and collision is a
2D check against building outlines. That's simpler and much cheaper.

### 6.2 Map pipeline (runs once on your laptop, not in the player's browser)
```
OSM download for the map box
  → convert lat/lon to metres around the map centre (fine at 1 km scale)
  → clean up: join road pieces, close building outlines
  → fill empty blocks with generated houses
  → cut into square chunks (128 m × 128 m)
  → write one small file per chunk (geometry + collision + NPC road graph)
  → copy into the game's public/ folder
```
Run it again when OSM gets updated, or when you grow the map box.

### 6.3 Chunk streaming (the "only render the window" idea)
- The world is a grid of 128 m chunks. The MVP map is about 8 × 7 = 56 chunks.
- The game keeps the player's chunk plus the 8 around it loaded (a 3 × 3 block,
  about 384 m across). That's more than the camera can see in narrow lanes.
- When the player crosses into a new chunk, the far edge is unloaded and the new
  edge is loaded in the background. Fog hides the chunk edges.
- This works the same for a map 100× bigger: only the download gets bigger, not
  what's in memory.

### 6.4 Rendering budget
| Target | Number |
|---|---|
| Frame rate | 60 fps on a mid laptop, 30 fps on a mid phone |
| First load | under 10 MB before the player can move |
| One chunk file | under 300 KB |
| Draw calls | under 200 per frame |

How to hit it: merge each chunk's buildings into one mesh, use one shared texture
atlas, use instancing for repeated things (water tanks, AC units, poles, trees),
and keep a simple low-poly art style.

### 6.5 Game code layout (proposed)
```
src/
  main.ts            start-up, game loop
  world/             chunk loading, map rendering, collision
  player/            movement, camera, input (keyboard + touch)
  npc/               NPCs, daily routes, pathfinding on the road graph
  rpg/               stats, quests, dialogue, inventory, saves
  ui/                HTML menus, dialogue box, mini-map
tools/
  build-map.ts       the map pipeline from 6.2
data/
  quests/, dialogue/ quest and dialogue files (JSON), kept apart from code
  npc-types.json     NPC kinds: looks, dislikes, schedule, lines (4.7)
  npc-spawns.json    how many of each kind, and where (4.7)
  arguments/         argument events and their lines (4.4)
  reality/           reality entries and progress (5.4)
public/
  chunks/            pipeline output
```

## 7. Art and sound direction **(assumption)**
- Low-poly with flat colours: cheap to render and easy to make yourself.
- Houses in the local look: plastered walls in a few faded colours, rooftop water
  tanks, stair rooms on roofs, overhead wires, shutters at ground level.
- Sound: ambient lane noise (pressure horns far away, a pressure cooker, kids,
  birds near the canal). Use only free-licence sounds, and keep a credits file.

## 8. Milestones
| # | Milestone | Done when |
|---|---|---|
| M0 | Setup | Vite + Three.js project builds and is live on a free host showing a test scene |
| M1 | Real map | Roads, buildings, parks and canal from the pipeline render in the right places |
**Stage 1: the world**

Status (20 Dec 2026): M0 done. M1 done: real layout from OSM + satellite data, fully
data-driven, checked by `npm run map:check`, with a 2D layout view. M1.5 in progress:
market road (11 m) and 3rd 60 Feet Road (18.3 m) corrected, toll parking ground kept
empty, plot sizes and gali widths measured for the focus area. Street detail added: poles and
overhead cables, parked vehicles, parapets, stair rooms, balconies with laundry, brick and
tile walls. M2 mostly done: character creator, walking and running with collision, chase
camera, mini-map, phone joystick and landscape prompt (not yet tested on a real phone).
Every vehicle is drivable, with engine sound and horn; walking has sprint with stamina.
M3 done (20 Dec 2026): 45 seeded people of 7 kinds walk the galis and stop to chat;
quest characters stand where their quest file says; dialogue with choices that check and
change the game; one complete quest ("Sharma aunty ki sabzi", with a haggling branch);
money, XP and levels; the jhola; saving in the browser plus save-file export/import;
quest marker and mini-map dot. Not yet: shouting and arguments (M4), quests beyond the first.

| # | Milestone | Done when |
|---|---|---|
| M0 | Setup | Vite + Three.js project builds and runs locally (going live on a free host comes when there's something worth sharing) |
| M1 | Real map | Roads, buildings, parks and canal from the pipeline render in the right places, with a map-style camera to compare against reference images |
| M1.5 | First real place | The area around Gali Number 19 matches its reference photos (5.4) |
| M2 | Walk the map | Character creator (name + looks); the player walks with collision, the camera follows, chunks stream in and out, landscape touch controls work on a phone |

**Stage 2: the game**
| # | Milestone | Done when |
|---|---|---|
| M3 | RPG core | Seeded NPCs walk the roads; dialogue, one complete quest, inventory and saving all work end to end |
| M4 | Living neighbourhood | Annoyance meters and shouting, 3 argument events, reputation per block, day/night |
| M5 | Content | Act 1: 5 main and 10 side quests, 20 story NPCs, Hinglish lines |
| M6 | Polish and launch | Installable app (PWA), sound, menus, loading screen, performance pass, credits (OSM + assets), public link |

Matching reality keeps going through every milestone after M1.5, one place at a time.

## 9. How we'll know it works
- A person from the area recognises their own lane without being told where it is.
- A new player can finish the first quest in under 10 minutes without help.
- Frame rate and load numbers from 6.4 are met on one real mid-range phone.
- Hosting cost stays at ₹0.

## 10. Risks
| Risk | What to do about it |
|---|---|
| Generated houses don't look like the real place | Do M1 first; compare side by side with your own photos of the area |
| Dense lanes are too heavy for phones | Merged meshes, smaller load radius on phones, lower detail setting |
| OSM gaps (buildings, names) | Procedural fill now; add data to OSM yourself over time |
| Licence mistakes (map, sounds, models) | Keep a CREDITS file from day one; free licences only |
| Scope creep (combat, multiplayer, bigger map) | Not in the MVP; revisit after M6 |
| Shouting lines feel mean or offensive | No abuse or slurs; keep it the funny, everyday kind of shouting; read every line pack before adding it |
| Real landmark names in a game with arguments | Arguments never happen at or about the temple or school (4.6) |

## 11. Decisions so far
| Question | Decision (20 Dec 2026) |
|---|---|
| Players | Single player for now; seeded NPCs (N of them, M types, set places). Multiplayer later |
| Combat | None. Verbal only: NPCs shout at the player, and neighbours argue |
| Mobile | Browser in landscape, plus installable as an app (PWA) |
| Language | Hinglish |
| Landmarks | Real names |
| Story tone | Slice-of-life neighbourhood drama |
| Build order | **Stage 1 is the world:** make the map as close to reality as we can first. Quests and story come after |
| NPC types | The starting list in 4.7, for now |
| Player character | Player picks a name and changes looks (character creator) |
| First real place | The area around Gali Number 19 |
| Feel (20 Dec 2026) | "Make it like GTA": open-world play, a third-person chase camera behind the player (replaces the angled top-down camera in 4.2), a mini-map, and later getting into vehicles. GTA's mechanics only: no combat (decision above stands), and nothing copied from its look, names or UI |

## 12. Open questions
None right now.
