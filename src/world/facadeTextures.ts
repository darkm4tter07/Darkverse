// House-front textures, drawn in code from data/config/building-styles.json, so no
// outside images are needed and every size and colour can be changed in data.
//
// Wall areas are drawn pure white on purpose. That's a rule of the drawing, not a
// look: the wall material multiplies the texture by each building's own wall colour,
// so white means "show the building's colour here". The shopfront texture is the
// exception: shutters and boards keep their own colours.

import * as THREE from 'three';
import { buildingStyles, colourHex, palettes, streetStyles, surfaces } from '../config/worldConfig';
import type { WallFinish } from '../schema/common';
import { SeededRandom } from './seededRandom';
import { surfacesAreRich } from './surfaces';

const WALL_SHOWS_BUILDING_COLOUR = '#ffffff';
const USUAL_HEIGHT = 0.6;
const PLAIN_WALL = `rgb(${Math.round(USUAL_HEIGHT * 255)}, 255, 0)`;

/** How far out each drawn colour stands and whether it shines like glass, written as a colour itself: red = height, green = 0 for glass. */
const reliefByHex = new Map(
  Object.entries(palettes.colours).map(([colourName, { hex, surface }]) => {
    const height = surfaces.drawnHeights[colourName];
    const red = Math.round((typeof height === 'number' ? height : USUAL_HEIGHT) * 255);
    return [hex.toLowerCase(), `rgb(${red}, ${surface === 'glass' ? 0 : 255}, 0)`];
  }),
);

type FillBox = (colour: string, left: number, bottom: number, width: number, height: number) => void;

/** A canvas (one floor tall unless told otherwise), with a helper that takes metres measured from the bottom-left. */
function createFacadeCanvas(widthMetres: number, heightMetres = buildingStyles.floorHeightMetres, pixelsPerMetre = buildingStyles.texturePixelsPerMetre) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(widthMetres * pixelsPerMetre);
  canvas.height = Math.round(heightMetres * pixelsPerMetre);
  const context = canvas.getContext('2d')!;
  // The same picture once more, read as heights and shine instead of colours.
  const relief = document.createElement('canvas');
  const reliefContext = surfacesAreRich ? relief.getContext('2d')! : null;
  if (reliefContext) [relief.width, relief.height] = [canvas.width, canvas.height];

  // Canvas y grows downwards; facades are easier to think about from the ground up.
  const fillBox: FillBox = (colour, left, bottom, width, height) => {
    const box = [left * pixelsPerMetre, canvas.height - (bottom + height) * pixelsPerMetre, width * pixelsPerMetre, height * pixelsPerMetre] as const;
    context.fillStyle = colour;
    context.fillRect(...box);
    // Shade and stains (see-through colours) lie on the wall; they do not change its shape.
    if (!reliefContext || !/^#[0-9a-f]{6}$/i.test(colour)) return;
    reliefContext.fillStyle = reliefByHex.get(colour.toLowerCase()) ?? PLAIN_WALL;
    reliefContext.fillRect(...box);
  };
  return { canvas, context, fillBox, relief };
}

function toRepeatingTexture(canvas: HTMLCanvasElement, widthMetres: number, heightMetres = buildingStyles.floorHeightMetres): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // Wall UVs are in metres, so this makes one texture cover its width and height (usually one floor).
  texture.repeat.set(1 / widthMetres, 1 / heightMetres);
  texture.anisotropy = 4;
  return texture;
}

/** A drawn picture and, from the Medium graphics level up, its relief: everything a material needs to show it. */
export interface DrawnPictures {
  map: THREE.CanvasTexture;
  bumpMap?: THREE.CanvasTexture;
  bumpScale?: number;
  roughnessMap?: THREE.CanvasTexture;
}

function toPictures({ canvas, relief }: { canvas: HTMLCanvasElement; relief: HTMLCanvasElement }, widthMetres: number, heightMetres?: number): DrawnPictures {
  const map = toRepeatingTexture(canvas, widthMetres, heightMetres);
  if (!surfacesAreRich) return { map };
  const reliefPicture = toRepeatingTexture(relief, widthMetres, heightMetres);
  // Heights, not colours.
  reliefPicture.colorSpace = THREE.NoColorSpace;
  return { map, bumpMap: reliefPicture, bumpScale: surfaces.drawnHeights.metresFromDeepestToFurthest, roughnessMap: reliefPicture };
}

function shade(darkness: number): string {
  return `rgba(0, 0, 0, ${darkness})`;
}

/**
 * The bare wall behind windows and doors. Plaster and tiles are drawn white so the
 * building's wall colour shows through, darker on some tiles; brick draws its own bricks and mortar.
 */
function drawWallSurface(fillBox: FillBox, finish: WallFinish, widthMetres: number, heightMetres = buildingStyles.floorHeightMetres): void {
  fillBox(WALL_SHOWS_BUILDING_COLOUR, 0, 0, widthMetres, heightMetres);
  if (finish === 'tiles') {
    const { tileSizeMetres, groutMetres, groutDarkness } = buildingStyles.finishes.tiles;
    for (let x = 0; x < widthMetres; x += tileSizeMetres) fillBox(shade(groutDarkness), x, 0, groutMetres, heightMetres);
    for (let y = 0; y < heightMetres; y += tileSizeMetres) fillBox(shade(groutDarkness), 0, y, widthMetres, groutMetres);
  } else if (finish === 'pattern-tiles') {
    const { tileSizeMetres, groutMetres, groutDarkness, darknesses } = buildingStyles.finishes.patternTiles;
    for (let column = 0; column * tileSizeMetres < widthMetres; column++) {
      for (let row = 0; row * tileSizeMetres < heightMetres; row++) {
        const [left, bottom] = [column * tileSizeMetres, row * tileSizeMetres];
        fillBox(shade(darknesses[(column + row * 2) % darknesses.length]), left, bottom, tileSizeMetres, tileSizeMetres);
        fillBox(shade(groutDarkness), left, bottom, groutMetres, tileSizeMetres);
        fillBox(shade(groutDarkness), left, bottom, tileSizeMetres, groutMetres);
      }
    }
  } else if (finish === 'cladding') {
    const { tileLengthMetres, tileHeightMetres, groutMetres, groutDarkness, darkness } = buildingStyles.finishes.cladding;
    const random = new SeededRandom('cladding');
    for (let row = 0; row * tileHeightMetres < heightMetres; row++) {
      const bottom = row * tileHeightMetres;
      for (let left = row % 2 === 0 ? 0 : -tileLengthMetres / 2; left < widthMetres; left += tileLengthMetres) {
        fillBox(shade(random.between(darkness.min, darkness.max)), left, bottom, tileLengthMetres, tileHeightMetres);
        fillBox(shade(groutDarkness), left, bottom, groutMetres, tileHeightMetres);
      }
      fillBox(shade(groutDarkness), 0, bottom, widthMetres, groutMetres);
    }
  } else if (finish === 'brick') {
    const { brickColours, mortarColour, brickLengthMetres, brickHeightMetres, mortarMetres } = buildingStyles.finishes.brick;
    fillBox(colourHex(mortarColour), 0, 0, widthMetres, heightMetres);
    // Seeded so the brick pattern is the same every time the game loads.
    const random = new SeededRandom('brick-wall');
    let course = 0;
    for (let y = 0; y < heightMetres; y += brickHeightMetres + mortarMetres, course++) {
      // Every other row starts half a brick in, like real bricklaying.
      const rowStart = course % 2 === 0 ? 0 : -brickLengthMetres / 2;
      for (let x = rowStart; x < widthMetres; x += brickLengthMetres + mortarMetres) {
        const colour = colourHex(brickColours[Math.floor(random.next() * brickColours.length)]);
        fillBox(colour, Math.max(0, x), y, brickLengthMetres + Math.min(0, x), brickHeightMetres);
      }
    }
  }
}

/** Vertical bars across a window, plus one cross bar halfway up. */
function drawGrill(fillBox: FillBox, left: number, bottom: number, width: number, height: number, colour: string): void {
  const { barEveryMetres, barWidthMetres } = buildingStyles.upperFloor.grill;
  for (let bar = left + barEveryMetres * 0.75; bar < left + width; bar += barEveryMetres) fillBox(colour, bar, bottom, barWidthMetres, height);
  fillBox(colour, left, bottom + height / 2, width, barWidthMetres);
}

type WindowKind = (typeof buildingStyles.upperFloor.windowKinds)[number];

// Which kind of window stands where in the upper floors' repeating pattern: [floor][bay].
const windowPlan: WindowKind[][] = (() => {
  const { windowKinds } = buildingStyles.upperFloor;
  const { patternBays, patternFloors } = buildingStyles.nightLights.windows;
  const random = new SeededRandom('window-plan');
  const weights = windowKinds.map((kind) => kind.weight);
  return Array.from({ length: patternFloors }, () => Array.from({ length: patternBays }, () => random.pickWeighted(windowKinds, weights)));
})();

/** The window at a place in the pattern; counts past its end start again, as the picture does. */
export function windowKindAt(bay: number, floor: number): WindowKind {
  const rowOfWindows = windowPlan[floor % windowPlan.length];
  return rowOfWindows[bay % rowOfWindows.length];
}

/** Calls `draw` for every window of the upper floors' pattern, with the bottom-left corner of its opening. */
function forEachWindow(draw: (kind: WindowKind, left: number, bottom: number) => void): void {
  const { bayWidthMetres, floorHeightMetres } = buildingStyles;
  windowPlan.forEach((rowOfWindows, floor) =>
    rowOfWindows.forEach((kind, bay) => draw(kind, bay * bayWidthMetres + (bayWidthMetres - kind.widthMetres) / 2, floor * floorHeightMetres + kind.sillHeightMetres)),
  );
}

/** Dark streaks where rain has run down the wall from under something. */
function drawRainStreaks(fillBox: FillBox, random: SeededRandom, left: number, top: number, width: number, wallBottom: number): void {
  const { streaksPerWindow, streakWidthMetres, streakLengthMetres, streakDarkness } = buildingStyles.grime;
  const streakCount = Math.round(random.between(streaksPerWindow.min, streaksPerWindow.max));
  for (let streak = 0; streak < streakCount; streak++) {
    const streakLeft = left + random.next() * width;
    const streakWidth = random.between(streakWidthMetres.min, streakWidthMetres.max);
    const length = Math.min(top - wallBottom, random.between(streakLengthMetres.min, streakLengthMetres.max));
    const darkness = random.between(streakDarkness.min, streakDarkness.max);
    // Two lengths on top of each other: the streak fades as it runs down.
    fillBox(shade(darkness), streakLeft, top - length, streakWidth, length);
    fillBox(shade(darkness), streakLeft, top - length / 2, streakWidth, length / 2);
  }
}

/** Mud splashed up the foot of a wall, thinning out upwards. */
function drawSplash(fillBox: FillBox, widthMetres: number): void {
  const { splashHeightMetres, splashDarkness } = buildingStyles.grime;
  const LAYERS = 8;
  for (let layer = 1; layer <= LAYERS; layer++) fillBox(shade(splashDarkness / LAYERS), 0, 0, widthMetres, (splashHeightMetres * layer) / LAYERS);
}

/** Turns the square top of a window into a half circle: the wall shows again in its two upper corners. */
function drawArch(fillBox: FillBox, finish: WallFinish, kind: WindowKind, left: number, bottom: number): void {
  const { frameMetres, frameColour } = buildingStyles.upperFloor.windowFrame;
  const radius = kind.widthMetres / 2;
  const wall = finish === 'brick' ? colourHex(buildingStyles.finishes.brick.brickColours[0]) : WALL_SHOWS_BUILDING_COLOUR;
  const STRIPS = 14;
  const stripWidth = (kind.widthMetres + frameMetres * 2) / STRIPS;
  for (let strip = 0; strip < STRIPS; strip++) {
    const fromMiddle = Math.abs((strip + 0.5) / STRIPS - 0.5) * 2;
    const missing = radius * (1 - Math.sqrt(1 - fromMiddle * fromMiddle));
    const [stripLeft, top] = [left - frameMetres + strip * stripWidth, bottom + kind.heightMetres + frameMetres];
    fillBox(wall, stripLeft, top - missing, stripWidth, missing);
    fillBox(colourHex(kind.frameColour ?? frameColour), stripLeft, top - missing - frameMetres, stripWidth, frameMetres);
  }
}

/** The glass of a window: dark inside, lighter where the top mirrors the sky, with curtains drawn part way if it has any. */
function drawPanes(fillBox: FillBox, random: SeededRandom, kind: WindowKind, left: number, bottom: number): void {
  const { frameMetres, glassColour, skyGlassColour, skyShareOfPane } = buildingStyles.upperFloor.windowFrame;
  const frameColour = kind.frameColour ?? buildingStyles.upperFloor.windowFrame.frameColour;
  const { widthMetres, heightMetres, panes, curtainColours } = kind;
  fillBox(colourHex(frameColour), left - frameMetres, bottom - frameMetres, widthMetres + frameMetres * 2, heightMetres + frameMetres * 2);
  fillBox(colourHex(glassColour), left, bottom, widthMetres, heightMetres);
  if (curtainColours.length > 0) {
    const curtain = colourHex(curtainColours[Math.floor(random.next() * curtainColours.length)]);
    const curtainWidth = widthMetres * random.between(0.15, 0.4);
    for (const curtainLeft of [left, left + widthMetres - curtainWidth]) {
      fillBox(curtain, curtainLeft, bottom, curtainWidth, heightMetres);
      // Folds.
      for (let fold = 0.06; fold < curtainWidth; fold += 0.12) fillBox(shade(0.22), curtainLeft + fold, bottom, 0.04, heightMetres);
    }
  }
  const skyHeight = heightMetres * skyShareOfPane;
  fillBox(`${colourHex(skyGlassColour)}99`, left, bottom + heightMetres - skyHeight, widthMetres, skyHeight);
  for (let pane = 1; pane < panes; pane++) fillBox(colourHex(frameColour), left + (widthMetres * pane) / panes - frameMetres / 4, bottom, frameMetres / 2, heightMetres);
}

/** The upper floors: a mix of windows and balcony doors, each with its concrete ledge (chajja), the floor slab lines and years of rain. */
export function createUpperFloorTexture(finish: WallFinish): DrawnPictures {
  const { bayWidthMetres, floorHeightMetres, upperFloor, nightLights } = buildingStyles;
  const { slabEdge, grill, ledge, windowFrame } = upperFloor;
  const widthMetres = bayWidthMetres * nightLights.windows.patternBays;
  const heightMetres = floorHeightMetres * nightLights.windows.patternFloors;
  const drawing = createFacadeCanvas(widthMetres, heightMetres);
  const { fillBox } = drawing;
  // Seeded so curtains and stains are the same every time the game loads.
  const random = new SeededRandom('upper-floor');

  drawWallSurface(fillBox, finish, widthMetres, heightMetres);
  for (let floor = 0; floor < nightLights.windows.patternFloors; floor++) fillBox(colourHex(slabEdge.colour), 0, floor * floorHeightMetres, widthMetres, slabEdge.heightMetres);

  forEachWindow((kind, left, bottom) => {
    const wallBottom = bottom - kind.sillHeightMetres;
    drawRainStreaks(fillBox, random, left - ledge.overhangMetres, bottom - windowFrame.frameMetres, kind.widthMetres + ledge.overhangMetres * 2, wallBottom);
    drawPanes(fillBox, random, kind, left, bottom);
    if (kind.hasGrill) drawGrill(fillBox, left, bottom, kind.widthMetres, kind.heightMetres, colourHex(grill.colour));
    if (kind.isArched) drawArch(fillBox, finish, kind, left, bottom);

    const ledgeBottom = bottom + kind.heightMetres + ledge.gapAboveWindowMetres;
    const ledgeLeft = left - ledge.overhangMetres;
    const ledgeWidth = kind.widthMetres + ledge.overhangMetres * 2;
    fillBox(colourHex(ledge.shadowColour), ledgeLeft, ledgeBottom - ledge.shadowMetres, ledgeWidth, ledge.shadowMetres);
    fillBox(colourHex(ledge.colour), ledgeLeft, ledgeBottom, ledgeWidth, ledge.thicknessMetres);
  });
  return toPictures(drawing, widthMetres, heightMetres);
}

/**
 * Which upper-floor windows have a light on at night: black everywhere except the lit panes.
 * The wall material adds this on top of the wall after dark, so it follows the same window plan as createUpperFloorTexture.
 */
export function createLitWindowsTexture(): THREE.CanvasTexture {
  const { bayWidthMetres, floorHeightMetres, nightLights } = buildingStyles;
  const { litShare, colours, patternBays, patternFloors } = nightLights.windows;
  const widthMetres = bayWidthMetres * patternBays;
  const heightMetres = floorHeightMetres * patternFloors;
  const { canvas, fillBox } = createFacadeCanvas(widthMetres, heightMetres);
  const NO_LIGHT = '#000000';
  fillBox(NO_LIGHT, 0, 0, widthMetres, heightMetres);

  // Seeded so the same windows are lit every time the game loads.
  const random = new SeededRandom('lit-windows');
  forEachWindow((kind, left, bottom) => {
    if (random.next() >= litShare) return;
    const lightColour = random.pickWeighted(colours, colours.map((colour) => colour.weight)).value;
    // Under an arch the light stops where the round top begins.
    fillBox(colourHex(lightColour), left, bottom, kind.widthMetres, kind.isArched ? kind.heightMetres - kind.widthMetres / 2 : kind.heightMetres);
    // The grill stands in front of the light, so its bars stay dark.
    if (kind.hasGrill) drawGrill(fillBox, left, bottom, kind.widthMetres, kind.heightMetres, NO_LIGHT);
  });
  return toRepeatingTexture(canvas, widthMetres, heightMetres);
}

/** Ground floor of a house: a raised plinth, and a row of doors, iron gates and small windows. */
export function createHomeGroundFloorTexture(finish: WallFinish): DrawnPictures {
  const { bayWidthMetres, homeGroundFloor } = buildingStyles;
  const { bays, plinth, door, gate, window, ledge } = homeGroundFloor;
  const widthMetres = bayWidthMetres * bays.length;
  const drawing = createFacadeCanvas(widthMetres);
  const { fillBox } = drawing;
  const random = new SeededRandom('home-ground-floor');

  drawWallSurface(fillBox, finish, widthMetres);
  fillBox(colourHex(plinth.colour), 0, 0, widthMetres, plinth.heightMetres);

  let doorsDrawn = 0;
  bays.forEach((kind, bay) => {
    const bayLeft = bay * bayWidthMetres;
    if (kind === 'gate') {
      const gateLeft = bayLeft + gate.leftMetres;
      fillBox(colourHex(gate.colour), gateLeft, gate.bottomMetres, gate.widthMetres, gate.heightMetres);
      for (let bar = 0; bar <= gate.widthMetres; bar += gate.barEveryMetres) fillBox(colourHex(gate.barColour), gateLeft + bar - 0.015, gate.bottomMetres, 0.03, gate.heightMetres);
      for (const share of [0.02, 0.5, 0.96]) fillBox(colourHex(gate.barColour), gateLeft, gate.bottomMetres + gate.heightMetres * share, gate.widthMetres, 0.05);
      // The gap between its two halves.
      fillBox(shade(0.7), gateLeft + gate.widthMetres / 2 - 0.02, gate.bottomMetres, 0.04, gate.heightMetres);
      return;
    }
    if (kind === 'door') {
      const frame = door.frameMetres;
      fillBox(colourHex(door.openingColour), bayLeft + door.leftMetres, door.bottomMetres, door.widthMetres, door.heightMetres);
      fillBox(colourHex(door.paintColours[doorsDrawn % door.paintColours.length]), bayLeft + door.leftMetres + frame, door.bottomMetres + frame, door.widthMetres - frame * 2, door.heightMetres - frame * 2);
      // Two sunk panels.
      for (const share of [0.12, 0.55]) fillBox(shade(0.2), bayLeft + door.leftMetres + door.widthMetres * 0.22, door.bottomMetres + door.heightMetres * share, door.widthMetres * 0.56, door.heightMetres * 0.32);
      // The step up to it, over the plinth.
      fillBox(shade(0.25), bayLeft + door.leftMetres - 0.1, 0, door.widthMetres + 0.2, door.bottomMetres / 2);
      doorsDrawn++;
    }
    // Beside a door, or alone in its bay, where it sits in the middle.
    const windowLeft = bayLeft + (kind === 'door' ? window.leftMetres : (bayWidthMetres - window.widthMetres) / 2);
    drawRainStreaks(fillBox, random, windowLeft, window.bottomMetres, window.widthMetres, 0);
    fillBox(colourHex(window.glassColour), windowLeft, window.bottomMetres, window.widthMetres, window.heightMetres);
    drawGrill(fillBox, windowLeft, window.bottomMetres, window.widthMetres, window.heightMetres, colourHex(window.grillColour));
    fillBox(colourHex(ledge.colour), windowLeft + window.widthMetres / 2 - ledge.widthMetres / 2, ledge.bottomMetres, ledge.widthMetres, ledge.heightMetres);
  });
  drawSplash(fillBox, widthMetres);
  return toPictures(drawing, widthMetres);
}

/** Where the parts of one shop bay are, in metres from its bottom-left; the picture and the open shop's own shape both use it. */
export function shopfrontLayout() {
  const { bayWidthMetres, shopGroundFloor } = buildingStyles;
  const { step, shutter, signboard } = shopGroundFloor;
  const shutterTop = step.heightMetres + shutter.heightMetres;
  const boardBottom = shutterTop + signboard.gapAboveShutterMetres;
  return {
    opening: { left: shutter.sideGapMetres, right: bayWidthMetres - shutter.sideGapMetres, bottom: step.heightMetres, top: shutterTop },
    board: { left: signboard.sideGapMetres, right: bayWidthMetres - signboard.sideGapMetres, bottom: boardBottom, top: boardBottom + signboard.heightMetres },
  };
}

/** How many floor-high rows the picture of the shops has: shutter, inside, big board. */
const SHOP_PICTURE_ROWS = 3;

/**
 * The shops, side by side, in three rows. The lowest row is the shopfront with its shutter down;
 * the one above it (one floor higher) is the back wall of the same shop, seen when it is open; the top row is its big board.
 * `picture` is what is painted, `glow` which parts of it are lamps or lit by them (black = none).
 */
export function createShopTextures(): { picture: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const { bayWidthMetres, floorHeightMetres, shopGroundFloor } = buildingStyles;
  const { wallColour, step, shutter, signboard, highBoard, inside, shops, texturePixelsPerMetre, glowPixelsPerMetre } = shopGroundFloor;
  const textureWidth = bayWidthMetres * shops.length;
  const { opening, board } = shopfrontLayout();
  const textureHeight = SHOP_PICTURE_ROWS * floorHeightMetres;
  const painted = createFacadeCanvas(textureWidth, textureHeight, texturePixelsPerMetre);
  const lit = createFacadeCanvas(textureWidth, textureHeight, glowPixelsPerMetre);
  const picture = toRepeatingTexture(painted.canvas, textureWidth, textureHeight);
  const glow = toRepeatingTexture(lit.canvas, textureWidth, textureHeight);

  const draw = () => {
    const { context, fillBox } = painted;
    /** One line of writing round a middle point, shrunk until it fits. Sizes in metres. */
    const paintLettering = (words: string, middleAcross: number, middleUp: number, widestMetres: number, letterMetres: number, colour: string) => {
      let letterPixels = letterMetres * texturePixelsPerMetre;
      context.font = `600 ${letterPixels}px ${signboard.font}`;
      const tooWideTimes = context.measureText(words).width / (widestMetres * texturePixelsPerMetre);
      if (tooWideTimes > 1) {
        letterPixels /= tooWideTimes;
        context.font = `600 ${letterPixels}px ${signboard.font}`;
      }
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = colourHex(colour);
      context.fillText(words, middleAcross * texturePixelsPerMetre, painted.canvas.height - middleUp * texturePixelsPerMetre);
    };
    // Seeded so every shop keeps the same stock on every visit.
    const random = new SeededRandom('shop-stock');
    fillBox(colourHex(wallColour), 0, 0, textureWidth, floorHeightMetres);

    shops.forEach((shop, bay) => {
      const bayLeft = bay * bayWidthMetres;
      const shutterLeft = bayLeft + opening.left;
      const shutterWidth = opening.right - opening.left;
      fillBox(colourHex(step.colour), bayLeft, 0, bayWidthMetres, step.heightMetres);
      fillBox(colourHex(shop.shutterColour), shutterLeft, opening.bottom, shutterWidth, shutter.heightMetres);
      // Rolling shutters are ribbed; thin dark lines read as ribs from a distance.
      for (let rib = opening.bottom + shutter.ribEveryMetres; rib < opening.top; rib += shutter.ribEveryMetres) fillBox(shade(shutter.ribDarkness), shutterLeft, rib, shutterWidth, 0.015);
      if (shop.shutterAdvert) {
        const { lines, colour } = shop.shutterAdvert;
        const lineHeight = shutter.heightMetres / (lines.length + 1);
        lines.forEach((line, lineIndex) => {
          const middle = opening.top - lineHeight * (lineIndex + 1);
          paintLettering(line, bayLeft + bayWidthMetres / 2, middle, shutterWidth * 0.88, lineHeight * 0.95, colour);
        });
      }
      const boxHeight = shutter.ribEveryMetres * 1.5;
      fillBox(shade(shutter.boxDarkness), shutterLeft, opening.top - boxHeight, shutterWidth, boxHeight);

      fillBox(colourHex(shop.boardColour), bayLeft + board.left, board.bottom, board.right - board.left, board.top - board.bottom);
      const boardHeight = board.top - board.bottom;
      const boardWidth = board.right - board.left;
      paintLettering(shop.name, bayLeft + bayWidthMetres / 2, board.bottom + boardHeight / 2, boardWidth * 0.92, boardHeight * signboard.nameHeightShare * 1.3, shop.letteringColour);

      // The big board, with what the shop deals in under its name.
      const boardLevel = floorHeightMetres * 2;
      fillBox(colourHex(shop.boardColour), bayLeft, boardLevel, bayWidthMetres, highBoard.heightMetres);
      const smallPrint = highBoard.heightMetres * highBoard.smallPrintShare;
      fillBox(colourHex(shop.letteringColour), bayLeft, boardLevel, bayWidthMetres, smallPrint);
      paintLettering(shop.name, bayLeft + bayWidthMetres / 2, boardLevel + (smallPrint + highBoard.heightMetres) / 2, bayWidthMetres * 0.9, (highBoard.heightMetres - smallPrint) * 0.8, shop.letteringColour);
      paintLettering(shop.smallPrint, bayLeft + bayWidthMetres / 2, boardLevel + smallPrint / 2, bayWidthMetres * 0.9, smallPrint * 0.75, shop.boardColour);

      // The back wall inside: shelves full of stock.
      const floorLevel = floorHeightMetres;
      fillBox(colourHex(shop.wallColour), bayLeft, floorLevel, bayWidthMetres, floorHeightMetres);
      const shelfGap = shutter.heightMetres / (shop.shelves + 0.5);
      for (let shelf = 0; shelf < shop.shelves; shelf++) {
        const shelfLevel = floorLevel + shelfGap * (shelf + 0.35);
        fillBox(shade(0.35), shutterLeft, shelfLevel, shutterWidth, shelfGap * 0.9);
        for (let itemLeft = shutterLeft + 0.03; itemLeft < shutterLeft + shutterWidth - 0.05; ) {
          const itemWidth = Math.min(random.between(shop.itemWidthMetres.min, shop.itemWidthMetres.max), shutterLeft + shutterWidth - itemLeft - 0.03);
          const itemHeight = shelfGap * random.between(0.45, 0.82);
          fillBox(colourHex(shop.goodsColours[Math.floor(random.next() * shop.goodsColours.length)]), itemLeft, shelfLevel, itemWidth * 0.92, itemHeight);
          // A pale label across the middle, as packets have.
          fillBox('rgba(255, 255, 255, 0.35)', itemLeft + itemWidth * 0.15, shelfLevel + itemHeight * 0.4, itemWidth * 0.6, itemHeight * 0.18);
          itemLeft += itemWidth;
        }
        fillBox(colourHex(inside.shelfColour), shutterLeft, shelfLevel - 0.03, shutterWidth, 0.03);
      }
    });

    lit.fillBox('#000000', 0, 0, textureWidth, textureHeight);
    // Everything inside a shop is in its light: the middle row. The big boards above it are lit as weakly as the small ones.
    const copyBand = (bottomMetres: number, bandMetres: number) => {
      const fromTopMetres = textureHeight - bottomMetres - bandMetres;
      const { width } = painted.canvas;
      lit.context.drawImage(painted.canvas, 0, fromTopMetres * texturePixelsPerMetre, width, bandMetres * texturePixelsPerMetre, 0, fromTopMetres * glowPixelsPerMetre, lit.canvas.width, bandMetres * glowPixelsPerMetre);
    };
    copyBand(floorHeightMetres, floorHeightMetres);
    lit.context.globalAlpha = inside.signGlowShare;
    copyBand(board.bottom, board.top - board.bottom);
    copyBand(floorHeightMetres * 2, floorHeightMetres);
    lit.context.globalAlpha = 1;
    picture.needsUpdate = true;
    glow.needsUpdate = true;
  };
  draw();
  // The lettering's font comes from the web; until it has arrived the names are painted in whatever the device has.
  // The words go along, because the Hindi letters are only fetched when some are asked for.
  void document.fonts.load(`600 40px ${signboard.font}`, shops.map((shop) => shop.name + shop.smallPrint).join('')).then(draw, () => undefined);
  return { picture, glow };
}

/**
 * A street railing or fence (the highway divider's, and every kind in street-styles.json → fences): one post, then thin
 * upright bars between a top and a bottom rail. Clear between the bars, unless the look has a fillColour: then it is a wall.
 */
export function createStreetRailingTexture(railing: (typeof streetStyles.roadDetails.dividers)['railing']): DrawnPictures {
  const { postEveryMetres, heightMetres, triangles } = railing;
  // A hanging triangle is two panels wide: its point is at the post in the middle.
  const widthMetres = triangles ? postEveryMetres * 2 : postEveryMetres;
  const drawing = createFacadeCanvas(widthMetres, heightMetres);
  const { fillBox } = drawing;
  if (railing.fillFinish) drawWallSurface(fillBox, railing.fillFinish, widthMetres, heightMetres);
  else if (railing.fillColour) fillBox(colourHex(railing.fillColour), 0, 0, widthMetres, heightMetres);
  for (let bar = railing.barEveryMetres; bar < widthMetres; bar += railing.barEveryMetres) {
    fillBox(colourHex(railing.barColour), bar, 0, railing.barWidthMetres, heightMetres);
    if (!triangles) continue;
    const paintedMetres = (1 - Math.abs(bar / postEveryMetres - 1)) * heightMetres;
    fillBox(colourHex(triangles.colour), bar, heightMetres - paintedMetres, railing.barWidthMetres, paintedMetres);
  }
  fillBox(colourHex(triangles?.colour ?? railing.railColour), 0, heightMetres - railing.railThicknessMetres, widthMetres, railing.railThicknessMetres);
  fillBox(colourHex(railing.railColour), 0, railing.railThicknessMetres, widthMetres, railing.railThicknessMetres);
  fillBox(colourHex(railing.postColour), 0, 0, railing.postWidthMetres, heightMetres);
  if (triangles) fillBox(colourHex(triangles.postColour), postEveryMetres, 0, railing.postWidthMetres, heightMetres);
  return toPictures(drawing, widthMetres, heightMetres);
}

/** A balcony wall of cement blocks with gaps between them: staggered rows of holes to see through, the rest white so the house's colour shows. */
export function createBlockWallTexture(): DrawnPictures {
  const { heightMetres, holeEveryMetres, holeWidthMetres, holeHeightMetres, rowEveryMetres, holesFromBottomMetres, rowsOfHoles } = buildingStyles.balcony.blockWall;
  // Two holes wide, so the shifted row can wrap round the edge of the picture.
  const widthMetres = holeEveryMetres * 2;
  const drawing = createFacadeCanvas(widthMetres, heightMetres);
  const { canvas, context, fillBox } = drawing;
  fillBox(WALL_SHOWS_BUILDING_COLOUR, 0, 0, widthMetres, heightMetres);
  drawSplash(fillBox, widthMetres);
  const pixelsPerMetre = buildingStyles.texturePixelsPerMetre;
  for (let row = 0; row < rowsOfHoles; row++) {
    const bottom = holesFromBottomMetres + row * rowEveryMetres;
    for (let hole = -1; hole <= 2; hole++) {
      const left = (hole + (row % 2 === 0 ? 0.25 : 0.75)) * holeEveryMetres;
      // The thickness of the block, seen in shadow along the top of the hole.
      fillBox(shade(0.35), left, bottom + holeHeightMetres, holeWidthMetres, 0.03);
      context.clearRect(left * pixelsPerMetre, canvas.height - (bottom + holeHeightMetres) * pixelsPerMetre, holeWidthMetres * pixelsPerMetre, holeHeightMetres * pixelsPerMetre);
    }
  }
  return toPictures(drawing, widthMetres, heightMetres);
}

/** Nothing but bare brick, for walls without windows. */
export function createBareBrickTexture(): DrawnPictures {
  const { brickLengthMetres, mortarMetres } = buildingStyles.finishes.brick;
  // A whole number of bricks, so the picture repeats without a seam.
  const widthMetres = (brickLengthMetres + mortarMetres) * 12;
  const drawing = createFacadeCanvas(widthMetres);
  const { fillBox } = drawing;
  drawWallSurface(fillBox, 'brick', widthMetres);
  return toPictures(drawing, widthMetres);
}

/** Balcony railing: vertical bars with a rail on top and bottom; the gaps are see-through. Drawn white: the paint is given where it is used. */
export function createRailingTexture(): DrawnPictures {
  const { railing } = buildingStyles.balcony;
  const width = railing.barEveryMetres * 8;
  const drawing = createFacadeCanvas(width, railing.heightMetres);
  const { fillBox } = drawing;
  const colour = WALL_SHOWS_BUILDING_COLOUR;
  for (let bar = 0; bar < width; bar += railing.barEveryMetres) fillBox(colour, bar, 0, railing.barWidthMetres, railing.heightMetres);
  const railThickness = railing.barWidthMetres * 2;
  fillBox(colour, 0, railing.heightMetres - railThickness, width, railThickness);
  fillBox(colour, 0, 0, width, railThickness);
  return toPictures(drawing, width, railing.heightMetres);
}
