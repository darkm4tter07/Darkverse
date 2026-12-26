// What makes a house look old and lived in: plaster that has fallen off and shows the bricks, a door in its own
// colour, stone slabs to sit and step on, loose bricks along the wall. Only for houses whose data asks for it
// (data/reality/buildings.json → wornShare, doorColour, stoneSlabs). Sizes: building-styles.json → oldHouses.

import * as THREE from 'three';
import { buildingStyles, colourHex } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { SeededRandom } from './seededRandom';
import { addBlock, baysAcross, SurfaceCollector, UNTINTED, type WallFrame } from './surfaceCollector';

const { bayWidthMetres, floorHeightMetres, homeGroundFloor, oldHouses } = buildingStyles;
const colourOf = (name: string) => new THREE.Color(colourHex(name));

/** A place on the front where plaster can fall off without lying over a window or a door: its middle, and how far it may reach. */
interface PatchPlace {
  along: number;
  up: number;
  reachAlong: number;
  reachUp: number;
}

/** One patch with a ragged edge, a little in front of the wall. */
function addPatch(collector: SurfaceCollector, frame: WallFrame, place: PatchPlace, sizeTimes: number, outMetres: number, raggedness: number[], colour: THREE.Color): void {
  const spots = raggedness.map((share, corner) => {
    const angle = (corner / raggedness.length) * Math.PI * 2;
    const along = Math.max(0.01, Math.min(frame.length - 0.01, place.along + Math.cos(angle) * place.reachAlong * share * sizeTimes));
    return [along, Math.max(0.01, place.up + Math.sin(angle) * place.reachUp * share * sizeTimes)] as [number, number];
  });
  const middle: [number, number] = [Math.max(0.01, Math.min(frame.length - 0.01, place.along)), place.up];
  spots.forEach((spot, corner) => {
    const corners = [middle, spot, spots[(corner + 1) % spots.length]];
    // The bricks' picture is in metres, like the wall's own.
    collector.addTriangle(corners.map(([along, up]) => frame.spotAt(along, -outMetres, up)), corners, frame.outward, colour);
  });
}

/** Only a side wall may be put in by hand; the front then keeps its own door and wear. */
const hasHandmadeFront = (building: Building): boolean => building.handmadeFronts?.some(({ edge }) => edge === building.frontEdge) ?? false;

/** Fallen plaster on the front: a cement layer with, inside it, the bricks. */
function addFallenPlaster(plain: SurfaceCollector, bareBrick: SurfaceCollector, frame: WallFrame, building: Building, groundBays: string[], random: SeededRandom): void {
  const { patch, patchPlaces } = oldHouses;
  const bayLength = frame.length / groundBays.length;
  const cementColour = colourOf(patch.cementColour);
  const addPatches = (places: PatchPlace[], bayLeft: number, floor: number, isBrick: boolean) => {
    // Bare brick has no plaster to lose.
    if (isBrick) return;
    for (const place of places) {
      if (random.next() >= building.wornShare!) continue;
      const placed = { ...place, along: bayLeft + (place.along / bayWidthMetres) * bayLength, up: place.up + floor * floorHeightMetres };
      const raggedness = Array.from({ length: patch.corners }, () => random.between(patch.smallestCornerShare, 1));
      addPatch(plain, frame, placed, 1, patch.outMetres, raggedness, cementColour);
      if (random.next() < patch.bricksShowShare) addPatch(bareBrick, frame, placed, patch.bricksSizeShare, patch.outMetres * 2, raggedness, UNTINTED);
    }
  };
  const upperFinish = building.upperWallFinish ?? building.wallFinish;
  const isFrontHandmade = hasHandmadeFront(building);
  groundBays.forEach((kind, bay) => {
    // A ground floor put in by hand has its own marks (handmadeFronts.ts).
    if (!building.shopFront && !isFrontHandmade) addPatches(patchPlaces[kind as keyof typeof patchPlaces], bay * bayLength, 0, building.wallFinish !== 'plaster');
    for (let floor = 1; floor < building.floors; floor++) addPatches(patchPlaces.upperFloor, bay * bayLength, floor, upperFinish !== 'plaster');
  });
}

/**
 * Everything above for one house. `firstGroundBay` is where its ground floor starts in the picture's row of doors, gates and windows.
 * `streetAt` is how high the street is at a spot in front of the wall, from the house's floor: below 0 where the lane slopes down past it.
 */
export function addOldHouseParts(plain: SurfaceCollector, bareBrick: SurfaceCollector, frame: WallFrame, building: Building, firstGroundBay: number, streetAt: (alongMetres: number, outMetres: number) => number): void {
  const bayCount = baysAcross(frame.length);
  if (bayCount === 0) return;
  const { bays, door, gate } = homeGroundFloor;
  const groundBays = Array.from({ length: bayCount }, (_, bay) => bays[(firstGroundBay + bay) % bays.length]);
  const stretch = frame.length / (bayCount * bayWidthMetres);
  // Seeded by building, so a house looks the same on every visit.
  const random = new SeededRandom(`old-house:${building.id}`);
  if (building.wornShare) addFallenPlaster(plain, bareBrick, frame, building, groundBays, random);
  if (hasHandmadeFront(building)) return;

  const wayIn = groundBays[0] === 'gate' ? gate : door;
  const [doorLeft, doorRight] = [wayIn.leftMetres * stretch, (wayIn.leftMetres + wayIn.widthMetres) * stretch];
  if (building.doorColour && !building.shopFront) {
    const { outMetres, plankMetres, plankGapDarkness } = oldHouses.door;
    const colour = colourOf(building.doorColour);
    const up: [number, number] = [wayIn.bottomMetres, wayIn.bottomMetres + wayIn.heightMetres];
    addBlock(plain, frame, { along: [doorLeft, doorRight], inward: [-outMetres, 0], up }, colour);
    const gapColour = colour.clone().multiplyScalar(1 - plankGapDarkness);
    for (let gap = doorLeft + plankMetres; gap < doorRight - plankMetres / 2; gap += plankMetres) addBlock(plain, frame, { along: [gap, gap + 0.02], inward: [-outMetres * 1.5, -outMetres], up }, gapColour);
    // Two boards across hold the planks together.
    for (const share of [0.2, 0.75]) addBlock(plain, frame, { along: [doorLeft, doorRight], inward: [-outMetres * 1.8, -outMetres], up: [up[0] + wayIn.heightMetres * share, up[0] + wayIn.heightMetres * share + 0.08] }, gapColour);
  }

  if (building.stoneSlabs) {
    const { colours, outMetres, stepHeightMetres, benchHeightMetres, benchLengthMetres, legMetres, topMetres } = oldHouses.stoneSlabs;
    const [topColour, sideColour] = colours.map(colourOf);
    const [stepLeft, stepRight] = [Math.max(0, doorLeft - 0.15), Math.min(frame.length, doorRight + 0.15)];
    addBlock(plain, frame, { along: [stepLeft, stepRight], inward: [-outMetres, 0], up: [Math.min(streetAt(stepLeft, outMetres), streetAt(stepRight, outMetres)), stepHeightMetres] }, sideColour);
    // A stone bench beside the door: a slab on two legs, as people here sit in front of their houses.
    const benchLeft = doorRight + 0.3;
    if (benchLeft + benchLengthMetres < frame.length) {
      const benchTop = streetAt(benchLeft + benchLengthMetres / 2, outMetres) + benchHeightMetres;
      addBlock(plain, frame, { along: [benchLeft, benchLeft + benchLengthMetres], inward: [-outMetres, 0], up: [benchTop - topMetres, benchTop] }, topColour);
      for (const leg of [benchLeft + 0.08, benchLeft + benchLengthMetres - legMetres - 0.08]) addBlock(plain, frame, { along: [leg, leg + legMetres], inward: [-outMetres + 0.06, 0], up: [streetAt(leg, outMetres), benchTop - topMetres] }, sideColour);
    }
  }

  if (building.wornShare) {
    const { count, sizeMetres, outMetres, colours } = oldHouses.looseBricks;
    const [length, height, width] = sizeMetres;
    const brickCount = Math.round(random.between(count.min, count.max) * building.wornShare);
    for (let brick = 0; brick < brickCount; brick++) {
      const left = random.between(0, frame.length - length);
      const front = random.between(outMetres.min, outMetres.max);
      const street = streetAt(left, front);
      addBlock(plain, frame, { along: [left, left + (brick % 2 === 0 ? length : width)], inward: [-front - (brick % 2 === 0 ? width : length), -front], up: [street, street + height] }, colourOf(colours[brick % colours.length]), true);
    }
  }
}
