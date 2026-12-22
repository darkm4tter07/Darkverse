// House-front textures, drawn in code from data/config/building-styles.json, so no
// outside images are needed and every size and colour can be changed in data.
//
// Wall areas are drawn pure white on purpose. That's a rule of the drawing, not a
// look: the wall material multiplies the texture by each building's own wall colour,
// so white means "show the building's colour here". The shopfront texture is the
// exception: shutters and boards keep their own colours.

import * as THREE from 'three';
import { buildingStyles, colourHex, streetStyles } from '../config/worldConfig';
import type { WallFinish } from '../schema/common';
import { SeededRandom } from './seededRandom';

const WALL_SHOWS_BUILDING_COLOUR = '#ffffff';

type FillBox = (colour: string, left: number, bottom: number, width: number, height: number) => void;

/** A canvas (one floor tall unless told otherwise), with a helper that takes metres measured from the bottom-left. */
function createFacadeCanvas(widthMetres: number, heightMetres = buildingStyles.floorHeightMetres) {
  const pixelsPerMetre = buildingStyles.texturePixelsPerMetre;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(widthMetres * pixelsPerMetre);
  canvas.height = Math.round(heightMetres * pixelsPerMetre);
  const context = canvas.getContext('2d')!;

  // Canvas y grows downwards; facades are easier to think about from the ground up.
  const fillBox: FillBox = (colour, left, bottom, width, height) => {
    context.fillStyle = colour;
    context.fillRect(left * pixelsPerMetre, canvas.height - (bottom + height) * pixelsPerMetre, width * pixelsPerMetre, height * pixelsPerMetre);
  };
  return { canvas, fillBox };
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

function shade(darkness: number): string {
  return `rgba(0, 0, 0, ${darkness})`;
}

/**
 * The bare wall behind windows and doors. Plaster and tiles are drawn white so the
 * building's wall colour shows through; brick draws its own bricks and mortar.
 */
function drawWallSurface(fillBox: FillBox, finish: WallFinish, widthMetres: number): void {
  const heightMetres = buildingStyles.floorHeightMetres;
  fillBox(WALL_SHOWS_BUILDING_COLOUR, 0, 0, widthMetres, heightMetres);
  if (finish === 'tiles') {
    const { tileSizeMetres, groutMetres, groutDarkness } = buildingStyles.finishes.tiles;
    for (let x = 0; x < widthMetres; x += tileSizeMetres) fillBox(shade(groutDarkness), x, 0, groutMetres, heightMetres);
    for (let y = 0; y < heightMetres; y += tileSizeMetres) fillBox(shade(groutDarkness), 0, y, widthMetres, groutMetres);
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

/** A window with a grill, a concrete ledge (chajja) above it and the floor slab line below. */
export function createUpperFloorTexture(finish: WallFinish): THREE.CanvasTexture {
  const { bayWidthMetres, upperFloor } = buildingStyles;
  const { slabEdge, window, grill, ledge } = upperFloor;
  const { canvas, fillBox } = createFacadeCanvas(bayWidthMetres);

  drawWallSurface(fillBox, finish, bayWidthMetres);
  fillBox(colourHex(slabEdge.colour), 0, 0, bayWidthMetres, slabEdge.heightMetres);

  const windowLeft = (bayWidthMetres - window.widthMetres) / 2;
  const frame = window.frameMetres;
  fillBox(colourHex(window.frameColour), windowLeft - frame, window.sillHeightMetres - frame, window.widthMetres + frame * 2, window.heightMetres + frame * 2);
  fillBox(colourHex(window.glassColour), windowLeft, window.sillHeightMetres, window.widthMetres, window.heightMetres);
  drawGrill(fillBox, windowLeft, window.sillHeightMetres, window.widthMetres, window.heightMetres, colourHex(grill.colour));

  const ledgeBottom = window.sillHeightMetres + window.heightMetres + ledge.gapAboveWindowMetres;
  const ledgeLeft = windowLeft - ledge.overhangMetres;
  const ledgeWidth = window.widthMetres + ledge.overhangMetres * 2;
  fillBox(colourHex(ledge.shadowColour), ledgeLeft, ledgeBottom - ledge.shadowMetres, ledgeWidth, ledge.shadowMetres);
  fillBox(colourHex(ledge.colour), ledgeLeft, ledgeBottom, ledgeWidth, ledge.thicknessMetres);

  return toRepeatingTexture(canvas, bayWidthMetres);
}

/**
 * Which upper-floor windows have a light on at night: black everywhere except the lit panes.
 * The wall material adds this on top of the wall after dark, so it must line up with
 * createUpperFloorTexture's windows; it is several windows wide and tall so the lit ones don't form a neat pattern.
 */
export function createLitWindowsTexture(): THREE.CanvasTexture {
  const { bayWidthMetres, floorHeightMetres, upperFloor, nightLights } = buildingStyles;
  const { window, grill } = upperFloor;
  const { litShare, colours, patternBays, patternFloors } = nightLights.windows;
  const widthMetres = bayWidthMetres * patternBays;
  const heightMetres = floorHeightMetres * patternFloors;
  const { canvas, fillBox } = createFacadeCanvas(widthMetres, heightMetres);
  const NO_LIGHT = '#000000';
  fillBox(NO_LIGHT, 0, 0, widthMetres, heightMetres);

  // Seeded so the same windows are lit every time the game loads.
  const random = new SeededRandom('lit-windows');
  const windowLeft = (bayWidthMetres - window.widthMetres) / 2;
  for (let floor = 0; floor < patternFloors; floor++) {
    for (let bay = 0; bay < patternBays; bay++) {
      if (random.next() >= litShare) continue;
      const lightColour = random.pickWeighted(colours, colours.map((colour) => colour.weight)).value;
      const left = bay * bayWidthMetres + windowLeft;
      const bottom = floor * floorHeightMetres + window.sillHeightMetres;
      fillBox(colourHex(lightColour), left, bottom, window.widthMetres, window.heightMetres);
      // The grill stands in front of the light, so its bars stay dark.
      drawGrill(fillBox, left, bottom, window.widthMetres, window.heightMetres, NO_LIGHT);
    }
  }
  return toRepeatingTexture(canvas, widthMetres, heightMetres);
}

/** Ground floor of a house: a raised plinth, a metal door and a small window. */
export function createHomeGroundFloorTexture(finish: WallFinish): THREE.CanvasTexture {
  const { bayWidthMetres, homeGroundFloor } = buildingStyles;
  const { plinth, door, window, ledge } = homeGroundFloor;
  const { canvas, fillBox } = createFacadeCanvas(bayWidthMetres);

  drawWallSurface(fillBox, finish, bayWidthMetres);
  fillBox(colourHex(plinth.colour), 0, 0, bayWidthMetres, plinth.heightMetres);

  fillBox(colourHex(door.openingColour), door.leftMetres, door.bottomMetres, door.widthMetres, door.heightMetres);
  const frame = door.frameMetres;
  fillBox(colourHex(door.paintColour), door.leftMetres + frame, door.bottomMetres + frame, door.widthMetres - frame * 2, door.heightMetres - frame * 2);

  fillBox(colourHex(window.glassColour), window.leftMetres, window.bottomMetres, window.widthMetres, window.heightMetres);
  drawGrill(fillBox, window.leftMetres, window.bottomMetres, window.widthMetres, window.heightMetres, colourHex(window.grillColour));
  fillBox(colourHex(ledge.colour), ledge.leftMetres, ledge.bottomMetres, ledge.widthMetres, ledge.heightMetres);

  return toRepeatingTexture(canvas, bayWidthMetres);
}

/** How many shop bays sit side by side in the shopfront texture: one per shutter colour. */
export function shopfrontBayCount(): number {
  return buildingStyles.shopGroundFloor.shutter.colours.length;
}

/** Ground-floor shops: rolling shutters with a painted signboard above each. */
export function createShopfrontTexture(): THREE.CanvasTexture {
  const { bayWidthMetres, floorHeightMetres, shopGroundFloor } = buildingStyles;
  const { wallColour, step, shutter, signboard } = shopGroundFloor;
  const textureWidth = bayWidthMetres * shopfrontBayCount();
  const { canvas, fillBox } = createFacadeCanvas(textureWidth);
  fillBox(colourHex(wallColour), 0, 0, textureWidth, floorHeightMetres);

  for (let bay = 0; bay < shopfrontBayCount(); bay++) {
    const bayLeft = bay * bayWidthMetres;
    const shutterLeft = bayLeft + shutter.sideGapMetres;
    const shutterWidth = bayWidthMetres - shutter.sideGapMetres * 2;

    fillBox(colourHex(step.colour), bayLeft, 0, bayWidthMetres, step.heightMetres);
    fillBox(colourHex(shutter.colours[bay]), shutterLeft, step.heightMetres, shutterWidth, shutter.heightMetres);
    // Rolling shutters are ribbed; thin dark lines read as ribs from a distance.
    for (let rib = step.heightMetres + shutter.ribEveryMetres; rib < step.heightMetres + shutter.heightMetres; rib += shutter.ribEveryMetres) {
      fillBox(shade(shutter.ribDarkness), shutterLeft, rib, shutterWidth, 0.015);
    }
    const boxHeight = shutter.ribEveryMetres * 1.5;
    fillBox(shade(shutter.boxDarkness), shutterLeft, step.heightMetres + shutter.heightMetres - boxHeight, shutterWidth, boxHeight);

    const boardLeft = bayLeft + signboard.sideGapMetres;
    const boardBottom = step.heightMetres + shutter.heightMetres + signboard.gapAboveShutterMetres;
    const boardColour = signboard.colours[bay % signboard.colours.length];
    fillBox(colourHex(boardColour), boardLeft, boardBottom, bayWidthMetres - signboard.sideGapMetres * 2, signboard.heightMetres);
    // Blocks that read as writing without being any real shop's name.
    const lettering = new THREE.Color(colourHex(signboard.letteringColour));
    for (const block of signboard.lettering) {
      const colour = `rgba(${Math.round(lettering.r * 255)}, ${Math.round(lettering.g * 255)}, ${Math.round(lettering.b * 255)}, ${block.opacity})`;
      fillBox(colour, boardLeft + block.leftMetres, boardBottom + block.bottomMetres, block.widthMetres, block.heightMetres);
    }
  }
  return toRepeatingTexture(canvas, textureWidth);
}

/** Balcony railing: vertical bars with a rail on top and bottom; the gaps are see-through. */
/**
 * A street railing or fence (the highway divider's, and every kind in street-styles.json → fences): one post, then thin
 * upright bars between a top and a bottom rail. Clear between the bars, unless the look has a fillColour: then it is a wall.
 */
export function createStreetRailingTexture(railing: (typeof streetStyles.roadDetails.dividers)['railing']): THREE.CanvasTexture {
  const { canvas, fillBox } = createFacadeCanvas(railing.postEveryMetres, railing.heightMetres);
  if (railing.fillColour) fillBox(colourHex(railing.fillColour), 0, 0, railing.postEveryMetres, railing.heightMetres);
  for (let bar = railing.barEveryMetres; bar < railing.postEveryMetres; bar += railing.barEveryMetres) {
    fillBox(colourHex(railing.barColour), bar, 0, railing.barWidthMetres, railing.heightMetres);
  }
  fillBox(colourHex(railing.railColour), 0, railing.heightMetres - railing.railThicknessMetres, railing.postEveryMetres, railing.railThicknessMetres);
  fillBox(colourHex(railing.railColour), 0, railing.railThicknessMetres, railing.postEveryMetres, railing.railThicknessMetres);
  fillBox(colourHex(railing.postColour), 0, 0, railing.postWidthMetres, railing.heightMetres);
  return toRepeatingTexture(canvas, railing.postEveryMetres, railing.heightMetres);
}

export function createRailingTexture(): THREE.CanvasTexture {
  const { railing } = buildingStyles.balcony;
  const width = railing.barEveryMetres * 8;
  const { canvas, fillBox } = createFacadeCanvas(width, railing.heightMetres);
  const colour = colourHex(railing.colour);
  for (let bar = 0; bar < width; bar += railing.barEveryMetres) fillBox(colour, bar, 0, railing.barWidthMetres, railing.heightMetres);
  const railThickness = railing.barWidthMetres * 2;
  fillBox(colour, 0, railing.heightMetres - railThickness, width, railThickness);
  fillBox(colour, 0, 0, width, railThickness);
  return toRepeatingTexture(canvas, width, railing.heightMetres);
}
