# The people and animals models

These scripts make `public/models/people.glb` and `public/models/animals.glb`. Both models are finished files in the
repo: run the scripts again only to change how somebody looks.

They need Python 3.13 with `bpy` (Blender as a package), `numpy`, `scipy`, `scikit-image` and `pillow`, and MakeHuman's
data. Blender can't be installed on the owner's company PC, so run them in a cloud workspace, not on that PC:

```bash
python3 -m venv venv && venv/bin/pip install bpy numpy scipy scikit-image pillow
```

```bash
git clone --depth 1 https://github.com/makehumancommunity/mpfb2
```

```bash
MAKEHUMAN_DATA=mpfb2/src/mpfb/data venv/bin/python people.py people.glb
```

```bash
MAKEHUMAN_DATA=mpfb2/src/mpfb/data venv/bin/python animals.py animals.glb
```

- `shape.py`: an average man and woman from MakeHuman's base body (its assets are CC0; none of its code is used here).
- `people.py`: hair, face, clothes, collar, dupatta, pallu, gamchha, bag and cap, in four levels of detail. About 2.5 minutes.
- `animals.py`: cow, water buffalo and dog, standing (with bones) and lying down. About 15 seconds.

The part numbers and bone names must stay as `src/player/peopleParts.ts` and `src/npcs/animalDrawing.ts` expect them.

After copying a new `people.glb` or `animals.glb` into `public/models`, run `npm run models:pack`: it makes them about a quarter of the size.
