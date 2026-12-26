# Darkverse for desktop, Android, iPhone and iPad: brief for a new Unity project

Written on 26 Dec 2026 for a fresh session on the owner's Linux laptop. The web game stays as it is; this is a second game that shares its world.

## What the owner decided

- One Unity project for desktop (Windows first), Android, iPhone and iPad. The web version goes on in its own repository.
- A new repository. The world data stays unified: it is made in the web repository and copied here as the `world-package` folder, never edited here.
- Still open, ask first: the repository's name, public or private, and before installing anything or making accounts.

## Rules that carry over

- Nothing hardcoded: every value of the world or the game lives in a data file with a description, not in code.
- Plain, readable code. Names from the game, no single letters. Comments say why, in a line or two. The smallest change that solves it.
- No combat of any kind. "Like GTA" means the mechanics only. UI in English; only NPCs speak Hindi or Hinglish.
- No real people's names, faces or phone numbers. No data copied from Google Maps or Street View.
- The owner is new to large codebases: explain in simple words, point at real files, say what is this project's own habit, and say plainly what was not tested.
- Commit after each finished piece. Push only when asked.

## The laptop

Ubuntu 24.04 (GNOME on Wayland), Core i5-10300H, 7.6 GB memory, Intel UHD and GeForce GTX 1650 (driver 595).

- Unity's documentation (looked up 26 Dec 2026) lists Ubuntu 24.04 as supported, wants at least 8 GB of memory, and an NVIDIA or AMD card; on Wayland with NVIDIA, driver 550 or newer.
- **Memory is the risk:** this laptop is just under the minimum. Close the browser while the editor is open, keep scenes small, and tell the owner early if it
  crawls. More memory would help more than anything else. Check the free disk space before installing.
- The editor and the game must run on the GTX 1650, not the Intel chip. Check which one Unity reports before measuring anything.
- iPhone and iPad builds are finished on a Mac with Xcode. Which other targets the Linux editor can build is not verified: look in Unity Hub and the manual.
- Unity Personal is free up to 200,000 US dollars of yearly revenue and funding, by Unity's own page. The owner accepts the licence, nobody else.

## Step 1: one street, and a fair comparison

Do this before anything bigger. It answers whether Unity is worth it.

1. With the owner's yes: install Unity Hub and the current long-term version, with the Universal Render Pipeline (URP).
2. New project, new repository with Unity's `.gitignore`, Git LFS only if big files turn up. Copy `world-package` in.
3. A small importer that reads `map/manifest.json` and square `0_1` with its eight neighbours, and builds ground, roads and houses.
   Build the shapes in the editor and save them, not while playing. Check one corner's coordinates against the web game.
4. The player walks along the market road from the start point. Then the parked vehicles, one drivable car, 60 people and 20 vehicles moving along the network.
5. Measure on the GTX 1650 and, if possible, the Intel chip: 1280×800, afternoon, shadows on, standing and walking.

To beat, from the web game on this laptop (walking, 26 Dec 2026):

| | Intel UHD | GTX 1650 |
| --- | --- | --- |
| Low | 52 FPS | 111 FPS |
| Medium | 43 FPS | 95 FPS |
| High (60 people, 20 vehicles on the GTX) | 40 FPS | 93 FPS |

Then stop, and show the owner both side by side. They decide whether to go on.

## If they go on

2. All squares, loaded round the player; flyovers, the nala, the by-pass.
3. Traffic and people as in the web game: `docs/HANDOFF.md` there describes how they behave and what went wrong before.
4. Sky, weather, day and night. 5. Quests from `story/`, menus, saves. 6. Android, then iPhone and iPad.

Saves are not shared between versions yet; that needs accounts and a server.

## What the web game learned the hard way

- The processor was the limit before the graphics card: many separate things to draw, and shadows drawing all of them again. Join what never moves.
- Far vehicles and trees as flat pictures of themselves halved the triangles. Small things are only drawn nearby.
- Searching all parked vehicles for every person caused a hiccup twice a second. Search only nearby.
- Two vehicles nose to nose wait for each other for ever unless one gives up. Drivers brake and wait before they go round.
- Prepare everything heavy behind the loading screen, or the first visit crawls.
- Test on a weak computer and on an ordinary 1080p screen, not only on a fast one.

## First message for the new session

> Read UNITY-BRIEF.md and world-package/README.md. I am starting a Unity version of my web game Darkverse in a new repository. Check this laptop first
> (memory, free disk, graphics cards, what is installed), tell me in simple words whether Unity will run here, and give me your plan for step 1.
> Do not install anything or create the repository before I say yes.
