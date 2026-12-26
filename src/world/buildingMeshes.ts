// Builds a chunk's buildings: flat roofs with a parapet and often a stair room on top,
// textured walls (windows on upper floors, a shop or a house door on the ground floor),
// and balconies with railings and laundry on the road-facing wall. Built by hand instead
// of with ExtrudeGeometry so each wall's texture starts at its own corner and runs along it.
// Every size and colour comes from data/config/building-styles.json.

import * as THREE from 'three';
import { buildingStyles, colourHex, scene as sceneSettings } from '../config/worldConfig';
import { wallFinish, type WallFinish } from '../schema/common';
import type { Building } from '../schema/mapOutputSchemas';
import { createBareBrickTexture, createBlockWallTexture, createHomeGroundFloorTexture, createLitWindowsTexture, createRailingTexture, createUpperFloorTexture } from './facadeTextures';
import { isInsidePolygon, pointsFromFlat } from './geometry';
import { drawJoinedOnlyNear } from './nearOnly';
import { addOldHouseParts } from './oldHouses';
import type { GroundHeight } from './raisedGround';
import { hashText, SeededRandom } from './seededRandom';
import { shopBaysOf } from './shopBays';
import { addShopFront, nightShutterMaterial, shopfrontMaterial } from './shopfronts';
import { surfaceMaterial } from './surfaces';
import { addBayWalls, addBlock, addRoof, addSlab, addWallBand, cornersOf, frontWallFrame, SurfaceCollector, UNTINTED, type WallFrame } from './surfaceCollector';

const { floorHeightMetres, rooftop, balcony, corridor, nightLights } = buildingStyles;

/** From the ground floor to the roof. */
export function buildingHeight(building: Building): number {
  return heightAsDrawn(building) * heightTimesOf(building);
}

/** The same before it is squeezed or stretched: what the parts of a house are placed by (surfaceCollector.ts → BuildingBase). */
export const heightAsDrawn = (building: Building): number => building.floors * floorHeightMetres;
export const heightTimesOf = (building: Building): number => (building.floorHeightMetres ?? floorHeightMetres) / floorHeightMetres;

/**
 * How high a building's ground floor stands: at the highest ground under any of its corners.
 * A house on a slope is built level, with its door at the high side.
 */
export function buildingBaseHeight(building: Building, groundHeightAt: GroundHeight): number {
  let highestMetres = -Infinity;
  for (let index = 0; index < building.footprint.length; index += 2) highestMetres = Math.max(highestMetres, groundHeightAt(building.footprint[index], building.footprint[index + 1]));
  return highestMetres;
}

/** One of something per wall finish. Adding a finish to the schema makes TypeScript point here. */
function perFinish<Value>(make: (finish: WallFinish) => Value): Record<WallFinish, Value> {
  return { plaster: make('plaster'), brick: make('brick'), tiles: make('tiles') };
}
const finishes = wallFinish.options;

// Shared by every chunk. Wall materials multiply their texture by the building's wall colour.
const roofMaterial = surfaceMaterial('concrete', { vertexColors: true });
/** What the walls of each finish are made of (surfaces.json). */
const surfaceOfFinish: Record<WallFinish, string> = { plaster: 'plaster', brick: 'brick', tiles: 'glazed-tile' };
// The lit-windows picture is the walls' own glow (emissive): it shows however dark the night is. Off (0) until lightWindows says otherwise.
const litWindowsTexture = createLitWindowsTexture();
const upperWallMaterials = perFinish(
  (finish) => surfaceMaterial(surfaceOfFinish[finish], { vertexColors: true, ...createUpperFloorTexture(finish), emissive: 0xffffff, emissiveMap: litWindowsTexture, emissiveIntensity: 0 }),
);

/** Turns the lights in the windows up or down; `litShare` is 0 by day and 1 at night. */
export function lightWindows(litShare: number): void {
  for (const finish of finishes) upperWallMaterials[finish].emissiveIntensity = litShare * nightLights.windows.brightness;
}
const homeGroundWallMaterials = perFinish((finish) => surfaceMaterial(surfaceOfFinish[finish], { vertexColors: true, ...createHomeGroundFloorTexture(finish) }));
// Parapets, stair rooms, balcony slabs and laundry: plain colour, seen from both sides.
export const plainMaterial = surfaceMaterial('plaster', { vertexColors: true, side: THREE.DoubleSide });
// alphaTest makes the gaps between railing bars see-through without slow transparency sorting.
const railingMaterial = surfaceMaterial('metal', { vertexColors: true, ...createRailingTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
const blockWallMaterial = surfaceMaterial('concrete', { vertexColors: true, ...createBlockWallTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
const bareBrickMaterial = surfaceMaterial('brick', { vertexColors: true, ...createBareBrickTexture(), side: THREE.DoubleSide });

/** Where in the repeating pictures a building's walls start, so neighbours don't all look alike. The same every time for the same building. */
export function facadeStartOf(building: Building): { firstWindow: number; firstFloor: number; firstShop: number; firstGroundBay: number } {
  const number = hashText(building.id);
  const { patternBays, patternFloors } = nightLights.windows;
  // A house front starts at a door or a gate, never at a window: a narrow one has room for nothing else.
  const waysIn = buildingStyles.homeGroundFloor.bays.flatMap((kind, bay) => (kind === 'window' ? [] : [bay]));
  return {
    firstWindow: number % patternBays,
    firstFloor: (number >>> 4) % patternFloors,
    firstShop: (number >>> 7) % buildingStyles.shopGroundFloor.shops.length,
    firstGroundBay: waysIn[(number >>> 11) % waysIn.length],
  };
}

function longestEdge(corners: THREE.Vector2[]): number {
  let longest = 0;
  corners.forEach((corner, index) => {
    if (corner.distanceTo(corners[(index + 1) % corners.length]) > corners[longest].distanceTo(corners[(longest + 1) % corners.length])) longest = index;
  });
  return longest;
}

interface Collectors {
  roofs: SurfaceCollector;
  plain: SurfaceCollector;
  railings: SurfaceCollector;
  blockWalls: SurfaceCollector;
  bareBrick: SurfaceCollector;
  /** Laundry, goods in open shops, peeling plaster: drawn only near the player. */
  smallThings: SurfaceCollector;
}

/** The small room over the staircase, at the back of the roof and to one side. */
function addStairRoom(collectors: Collectors, building: Building, corners: THREE.Vector2[], firstSide: 1 | -1, wallColour: THREE.Color, roofColour: THREE.Color): void {
  // Buildings with no road-facing wall use their longest wall as "front" for this.
  const frame = frontWallFrame(corners, building.frontEdge ?? longestEdge(corners));
  const { widthMetres, depthMetres, heightMetres, gapFromBackWallMetres, doorColour } = rooftop.stairRoom;
  if (!frame || frame.length < widthMetres + 0.6 || frame.depth < depthMetres + gapFromBackWallMetres + 1) return;

  const middleIn = frame.depth - gapFromBackWallMetres - depthMetres / 2;
  const outline = pointsFromFlat(building.footprint);
  // Not every house is a plain rectangle: where the back steps in, the room would hang in the air beside it.
  const place = [firstSide, -firstSide]
    .map((side) => {
      const middleAlong = frame.length / 2 + side * (frame.length / 2 - widthMetres / 2 - 0.3);
      const roomCorners = [
        frame.pointAt(middleAlong - widthMetres / 2, middleIn - depthMetres / 2),
        frame.pointAt(middleAlong + widthMetres / 2, middleIn - depthMetres / 2),
        frame.pointAt(middleAlong + widthMetres / 2, middleIn + depthMetres / 2),
        frame.pointAt(middleAlong - widthMetres / 2, middleIn + depthMetres / 2),
      ];
      return { middleAlong, roomCorners };
    })
    .find(({ roomCorners }) => roomCorners.every((corner) => isInsidePolygon(corner.x, corner.y, outline)));
  if (!place) return;
  const { middleAlong, roomCorners } = place;
  const floor = heightAsDrawn(building);
  addWallBand(collectors.plain, roomCorners, floor, floor + heightMetres, wallColour);
  addRoof(collectors.roofs, roomCorners, floor + heightMetres, roofColour);

  // A door on the side facing the road, just in front of the wall so it doesn't flicker.
  const doorWidth = 0.9;
  const doorHeight = Math.min(2.0, heightMetres - 0.2);
  const doorFace = middleIn - depthMetres / 2 - 0.02;
  const doorLine = [frame.pointAt(middleAlong - doorWidth / 2, doorFace), frame.pointAt(middleAlong + doorWidth / 2, doorFace)];
  addWallBand(collectors.plain, doorLine, floor, floor + doorHeight, new THREE.Color(colourHex(doorColour)), false);
}

/** One straight stretch of a block-wall balcony: from where to where along its wall, and whether it turns the corner at one end. */
interface BalconyStretch {
  frame: WallFrame;
  left: number;
  right: number;
  turnsAt: 'start' | 'end' | null;
  /** Of the two stretches of a corner house, the one whose floor covers the corner itself. */
  coversTheCorner: boolean;
}

/** Block-wall balconies are as wide as the house; on a corner house they carry on round the corner, along its second road-facing wall. */
export function blockWallStretches(building: Building, corners: THREE.Vector2[], front: WallFrame): BalconyStretch[] {
  const out = balcony.depthMetres;
  const stretch = (frame: WallFrame, turnsAt: BalconyStretch['turnsAt'], coversTheCorner: boolean): BalconyStretch => ({
    frame,
    left: turnsAt === 'start' ? -out : 0,
    right: frame.length + (turnsAt === 'end' ? out : 0),
    turnsAt,
    coversTheCorner,
  });
  const side = building.sideFrontEdge === null ? null : frontWallFrame(corners, building.sideFrontEdge);
  if (!side) return [stretch(front, null, false)];
  // Seen from the street, the side wall begins where the front ends, or the other way round.
  const turnsAtFrontsEnd = side.pointAt(0, 0).distanceTo(front.pointAt(front.length, 0)) < 0.01;
  return [stretch(front, turnsAtFrontsEnd ? 'end' : 'start', true), stretch(side, turnsAtFrontsEnd ? 'start' : 'end', false)];
}

/** Washing hung over the outside of a balcony's front, between `left` and `right` metres along the wall. `random` is seeded by building, so the same things hang there on every visit. */
function hangLaundry(plain: SurfaceCollector, frame: WallFrame, random: SeededRandom, left: number, right: number, railingTop: number): void {
  const { colours, itemsPerBalcony, itemWidthMetres, itemDropMetres } = balcony.laundry;
  const outside = -balcony.depthMetres - 0.04;
  const itemCount = Math.floor(random.between(itemsPerBalcony.min, itemsPerBalcony.max + 1));
  for (let item = 0; item < itemCount; item++) {
    const itemWidth = random.between(itemWidthMetres.min, itemWidthMetres.max);
    const drop = random.between(itemDropMetres.min, itemDropMetres.max);
    const itemStart = random.between(left + 0.1, Math.max(left + 0.1, right - itemWidth - 0.1));
    const colour = new THREE.Color(colourHex(colours[Math.floor(random.next() * colours.length)]));
    addWallBand(plain, [frame.pointAt(itemStart, outside), frame.pointAt(itemStart + itemWidth, outside)], railingTop - drop, railingTop, colour, false);
  }
}

/** Balconies behind a low wall of blocks with square holes, on every upper floor. The rail on top is a close-up detail (closeUpDetails.ts). */
function addBlockWallBalconies(collectors: Collectors, building: Building, corners: THREE.Vector2[], front: WallFrame): void {
  const out = -balcony.depthMetres;
  const { blockWall, builtOut, slabThicknessMetres } = balcony;
  const cementColour = new THREE.Color(colourHex(building.wallColour)).lerp(new THREE.Color(colourHex(blockWall.bleached.towards)), blockWall.bleached.share);
  const brickColour = new THREE.Color(colourHex(builtOut.blockWallColour));
  const brickTint = new THREE.Color(colourHex(builtOut.brickTint));
  const slabColour = new THREE.Color(colourHex(balcony.slabColour));
  const brickProud = builtOut.bricksStandOutMetres;
  const brickOut = out - brickProud;
  const isBuiltOut = (floor: number) => building.builtOutFromFloor !== null && floor >= building.builtOutFromFloor;
  const random = new SeededRandom(`laundry:${building.id}`);
  for (const { frame, left, right, turnsAt, coversTheCorner } of blockWallStretches(building, corners, front)) {
    const [slabLeft, slabRight] = coversTheCorner ? [left, right] : [0, frame.length];
    const slab = [frame.pointAt(slabLeft, 0), frame.pointAt(slabRight, 0), frame.pointAt(slabRight, out), frame.pointAt(slabLeft, out)];
    // Along the outside, and back to the house at every end that does not turn the corner.
    const wallLine = [frame.pointAt(left, out), frame.pointAt(right, out)];
    if (turnsAt !== 'start') wallLine.unshift(frame.pointAt(0, 0));
    if (turnsAt !== 'end') wallLine.push(frame.pointAt(frame.length, 0));
    for (let floor = 1; floor < building.floors; floor++) {
      const level = floor * floorHeightMetres;
      addSlab(collectors.plain, slab, level - slabThicknessMetres, level, slabColour);
      addWallBand(collectors.blockWalls, wallLine, level, level + blockWall.heightMetres, isBuiltOut(floor) ? brickColour : cementColour, false);
      if (isBuiltOut(floor)) {
        // Brick up to the ceiling at both ends, a beam over the opening between them. A hair in front of the floor slabs, or the two flicker through each other.
        const [bottom, top] = [level - slabThicknessMetres, level + floorHeightMetres - slabThicknessMetres];
        const panel = (right - left) * builtOut.endPanelShare;
        const leftEnd = [...(turnsAt === 'start' ? [] : [frame.pointAt(-brickProud, 0)]), frame.pointAt(left - brickProud, brickOut), frame.pointAt(left + panel, brickOut)];
        const rightEnd = [frame.pointAt(right - panel, brickOut), frame.pointAt(right + brickProud, brickOut), ...(turnsAt === 'end' ? [] : [frame.pointAt(frame.length + brickProud, 0)])];
        for (const end of [leftEnd, rightEnd]) addWallBand(collectors.bareBrick, end, bottom, top, brickTint, false);
        addWallBand(collectors.bareBrick, [frame.pointAt(left + panel, brickOut), frame.pointAt(right - panel, brickOut)], top - builtOut.beamMetres, top, brickTint, false);
      }
      // On the front only, hanging from just under the rail, and not over the solid brick at the ends.
      const solidEnd = isBuiltOut(floor) ? (right - left) * builtOut.endPanelShare : 0;
      if (building.laundry && frame === front) hangLaundry(collectors.smallThings, frame, random, Math.max(0, left + solidEnd), Math.min(frame.length, right - solidEnd), level + blockWall.heightMetres);
    }
    if (building.builtOutFromFloor !== null && building.builtOutFromFloor < building.floors) {
      // The roof reaches out over it as well, with its own parapet.
      const roof = heightAsDrawn(building);
      addSlab(collectors.plain, slab, roof - slabThicknessMetres, roof, slabColour);
      const brickLine = [frame.pointAt(left - brickProud, brickOut), frame.pointAt(right + brickProud, brickOut)];
      if (turnsAt !== 'start') brickLine.unshift(frame.pointAt(-brickProud, 0));
      if (turnsAt !== 'end') brickLine.push(frame.pointAt(frame.length + brickProud, 0));
      addWallBand(collectors.bareBrick, brickLine, roof - slabThicknessMetres, roof + rooftop.parapetHeightMetres, brickTint, false);
    }
  }
}

/** A balcony on every upper floor of the road-facing wall, some with laundry on the railing. */
function addBalconies(collectors: Collectors, building: Building, corners: THREE.Vector2[]): void {
  if (building.frontEdge === null || building.floors < 2) return;
  const frame = frontWallFrame(corners, building.frontEdge);
  if (!frame) return;
  if (building.balconyRailing === 'block-wall') {
    addBlockWallBalconies(collectors, building, corners, frame);
    return;
  }
  const width = frame.length * balcony.shareOfFrontage;
  const startAlong = (frame.length - width) / 2;
  const out = -balcony.depthMetres;
  const slabColour = new THREE.Color(colourHex(balcony.slabColour));
  // Seeded by building, so the same laundry hangs in the same place every visit.
  const random = new SeededRandom(`laundry:${building.id}`);

  for (let floor = 1; floor < building.floors; floor++) {
    const level = floor * floorHeightMetres;
    const slab = [frame.pointAt(startAlong, 0), frame.pointAt(startAlong + width, 0), frame.pointAt(startAlong + width, out), frame.pointAt(startAlong, out)];
    addSlab(collectors.plain, slab, level - balcony.slabThicknessMetres, level, slabColour);

    // The railing runs out from the wall, along the front and back to the wall.
    const railingLine = [frame.pointAt(startAlong, 0), frame.pointAt(startAlong, out), frame.pointAt(startAlong + width, out), frame.pointAt(startAlong + width, 0)];
    const railingTop = level + balcony.railing.heightMetres;
    addWallBand(collectors.railings, railingLine, level, railingTop, new THREE.Color(colourHex(balcony.railing.colour)), false);

    if (building.laundry) hangLaundry(collectors.smallThings, frame, random, startAlong, startAlong + width, railingTop);
  }
}

/**
 * Open corridors in front of some walls, one on every floor, with pillars, railings and a flat roof over the top one.
 * The rooms behind them are the building itself, so on the ground floor anyone can walk along the corridor.
 */
function addCorridors(collectors: Collectors, building: Building, corners: THREE.Vector2[]): void {
  const { depthMetres, band, pillars, lowerWall, doors, boards } = corridor;
  const colourOf = (name: string) => new THREE.Color(colourHex(name));
  const outline = pointsFromFlat(building.footprint);
  const bandColour = colourOf(band.colour);
  const roof = heightAsDrawn(building);
  for (const wall of building.corridorWalls) {
    const frame = frontWallFrame(corners, wall);
    if (!frame) continue;
    const { length } = frame;
    /** In an inner corner two corridors run into each other: neither has a railing across the other. */
    const isInnerCorner = (alongMetres: number) => {
      const beyond = frame.pointAt(alongMetres, -0.1);
      return isInsidePolygon(beyond.x, beyond.y, outline);
    };
    const meets = (corner: THREE.Vector2) => building.corridorWalls.some((other) => other !== wall && [other, (other + 1) % corners.length].some((index) => corners[index].distanceTo(corner) < 0.01));
    const [innerLeft, innerRight] = [isInnerCorner(-0.1), isInnerCorner(length + 0.1)];
    const outerLeft = innerLeft && meets(frame.pointAt(0, 0)) ? depthMetres : 0;
    const outerRight = length - (innerRight && meets(frame.pointAt(length, 0)) ? depthMetres : 0);
    const outerLine = [frame.pointAt(outerLeft, -depthMetres), frame.pointAt(outerRight, -depthMetres)];
    if (!innerLeft) outerLine.unshift(frame.pointAt(0, 0));
    if (!innerRight) outerLine.push(frame.pointAt(length, 0));
    const floorPlan = [frame.pointAt(0, 0), frame.pointAt(length, 0), frame.pointAt(length, -depthMetres), frame.pointAt(0, -depthMetres)];

    // The ground floor: a cement floor, low enough to walk onto from the yard.
    addSlab(collectors.plain, floorPlan, 0, 0.06, colourOf(corridor.floorColour));
    for (let floor = 1; floor <= building.floors; floor++) {
      const level = floor * floorHeightMetres;
      const isRoof = floor === building.floors;
      // Only its flat side: the band closes the outside, and an edge against the wall would flicker through it.
      addRoof(collectors.plain, floorPlan, level, bandColour);
      addWallBand(collectors.plain, outerLine, level - band.belowFloorMetres, isRoof ? roof + band.aboveRoofMetres : level + band.aboveFloorMetres, bandColour, false);
      if (!isRoof) addWallBand(collectors.railings, outerLine, level + band.aboveFloorMetres, level + band.aboveFloorMetres + balcony.railing.heightMetres, colourOf(corridor.railingColour), false);
    }
    const pillarCount = Math.max(1, Math.round((outerRight - outerLeft) / pillars.everyMetres));
    for (let pillar = 0; pillar <= pillarCount; pillar++) {
      const middle = outerLeft + pillars.widthMetres / 2 + ((outerRight - outerLeft - pillars.widthMetres) * pillar) / pillarCount;
      const place = { along: [middle - pillars.widthMetres / 2, middle + pillars.widthMetres / 2] as [number, number], inward: [-depthMetres + 0.02, -depthMetres + 0.02 + pillars.widthMetres] as [number, number] };
      for (let floor = 0; floor < building.floors; floor++) {
        const level = floor * floorHeightMetres;
        addBlock(collectors.plain, frame, { ...place, up: [level, level + floorHeightMetres - band.belowFloorMetres] }, colourOf(pillars.colours[pillar % pillars.colours.length]), true);
      }
    }

    // The wall of the ground floor rooms: painted, with doors, and boards between them.
    const flat = (left: number, right: number, bottom: number, top: number, outMetres: number, colour: THREE.Color) =>
      addWallBand(collectors.plain, [frame.pointAt(left, -outMetres), frame.pointAt(right, -outMetres)], bottom, top, colour, false);
    flat(0, length, 0, floorHeightMetres, 0, colourOf(building.wallColour));
    flat(0, length, 0, lowerWall.heightMetres, 0.01, colourOf(lowerWall.colour));
    flat(0, length, lowerWall.heightMetres, lowerWall.heightMetres + lowerWall.lineMetres, 0.015, colourOf(lowerWall.lineColour));
    const doorCount = Math.max(1, Math.floor(length / doors.everyMetres));
    for (let door = 0; door < doorCount; door++) {
      const middle = (length * (door + 0.5)) / doorCount;
      flat(middle - doors.widthMetres / 2, middle + doors.widthMetres / 2, 0, doors.heightMetres, 0.03, colourOf(doors.colour));
      const boardMiddle = middle + length / doorCount / 2;
      if (boardMiddle + boards.widthMetres < length) flat(boardMiddle - boards.widthMetres / 2, boardMiddle + boards.widthMetres / 2, boards.bottomMetres, boards.bottomMetres + boards.heightMetres, 0.03, colourOf(boards.colours[door % boards.colours.length]));
    }
  }
}

/** A patch of light on the ground: where its middle is and how far it reaches. */
export interface LightSpot {
  x: number;
  z: number;
  radiusMetres: number;
}

/** Where the bulbs over front doors throw their light: in front of the road-facing wall of some buildings. */
export function doorBulbSpots(buildings: Building[]): LightSpot[] {
  const { shareOfBuildings, outFromWallMetres, poolRadiusMetres } = nightLights.doorBulbs;
  const spots: LightSpot[] = [];
  for (const building of buildings) {
    if (building.frontEdge === null) continue;
    // Seeded by building, so the same houses keep their bulb on every visit.
    if (new SeededRandom(`door-bulb:${building.id}`).next() >= shareOfBuildings) continue;
    const corners = cornersOf(building.footprint);
    const frame = corners.length >= 3 ? frontWallFrame(corners, building.frontEdge) : null;
    if (!frame) continue;
    // Negative "in" is out from the wall, towards the road.
    const spot = frame.pointAt(frame.length / 2, -outFromWallMetres);
    spots.push({ x: spot.x, z: spot.y, radiusMetres: poolRadiusMetres });
  }
  return spots;
}

/** All of a chunk's buildings, as one mesh per material (about ten draw calls per chunk). */
export function buildBuildingsGroup(buildings: Building[], groundHeightAt: GroundHeight): THREE.Group | null {
  if (buildings.length === 0) return null;
  // Shared by every collector: how high the building being added stands.
  const base = { metres: 0, heightTimes: 1 };
  const collectors: Collectors = { roofs: new SurfaceCollector(base), plain: new SurfaceCollector(base), railings: new SurfaceCollector(base), blockWalls: new SurfaceCollector(base), bareBrick: new SurfaceCollector(base), smallThings: new SurfaceCollector(base) };
  const upperWalls = perFinish(() => new SurfaceCollector(base));
  const homeGroundWalls = perFinish(() => new SurfaceCollector(base));
  const shopfronts = new SurfaceCollector(base);
  const nightShutters = new SurfaceCollector(base);

  buildings.forEach((building, buildingIndex) => {
    const corners = cornersOf(building.footprint);
    if (corners.length < 3) return;

    const height = heightAsDrawn(building);
    const wallColour = new THREE.Color(colourHex(building.wallColour));
    const upperWallColour = new THREE.Color(colourHex(building.upperWallColour ?? building.wallColour));
    const upperFinish = building.upperWallFinish ?? building.wallFinish;
    const otherUpperFinish: WallFinish = building.bareBrickSides ? 'brick' : upperFinish;
    const roofColour = new THREE.Color(colourHex(building.roofColour));
    // A bare-sided house is only plastered where it is seen from a road.
    const isHidden = (edge: number) => building.hiddenWalls.includes(edge);
    const isRoadWall = (edge: number) => (edge === building.frontEdge || edge === building.sideFrontEdge) && !isHidden(edge);
    const isOtherWall = (edge: number) => edge !== building.frontEdge && edge !== building.sideFrontEdge && !isHidden(edge);
    const otherFinish: WallFinish = building.bareBrickSides ? 'brick' : building.wallFinish;
    // Brick walls draw their own colours; plaster and tile walls are tinted by the wall colour.
    const tintOf = (finish: WallFinish, colour = wallColour) => (finish === 'brick' ? UNTINTED : colour);
    const { firstWindow, firstFloor, firstShop, firstGroundBay } = facadeStartOf(building);

    base.metres = buildingBaseHeight(building, groundHeightAt);
    base.heightTimes = heightTimesOf(building);
    // Where the ground falls away under part of the house, a plain plinth fills in from its floor down to the lowest corner.
    const lowestMetres = Math.min(...corners.map((corner) => groundHeightAt(corner.x, corner.y)));
    if (base.metres > lowestMetres) addWallBand(collectors.plain, corners, (lowestMetres - base.metres) / base.heightTimes, 0, wallColour);
    addRoof(collectors.roofs, corners, height, roofColour);
    // Two houses against each other share one parapet, or the taller one's wall does its job.
    addWallBand(collectors.plain, corners, height, height + rooftop.parapetHeightMetres, upperWallColour, true, (edge) => !building.hiddenWalls.includes(edge) && !building.corridorWalls.includes(edge));
    if (building.shopFront) {
      // The front is built shop by shop, some of them open; a corner shop's other road-facing wall just shows shutters.
      const shops = shopBaysOf(building);
      addBayWalls(shopfronts, corners, 0, floorHeightMetres, firstShop, 0, UNTINTED, (edge) => (shops ? edge === building.sideFrontEdge : isRoadWall(edge)));
      addBayWalls(homeGroundWalls[otherFinish], corners, 0, floorHeightMetres, firstGroundBay, 0, tintOf(otherFinish), isOtherWall);
      if (shops) addShopFront({ shops: shopfronts, shutters: nightShutters, stock: collectors.smallThings }, shops, building.id, firstShop);
    } else {
      addBayWalls(homeGroundWalls[building.wallFinish], corners, 0, floorHeightMetres, firstGroundBay, 0, tintOf(building.wallFinish), isRoadWall);
      addBayWalls(homeGroundWalls[otherFinish], corners, 0, floorHeightMetres, firstGroundBay, 0, tintOf(otherFinish), (edge) => isOtherWall(edge) && !building.corridorWalls.includes(edge));
    }
    if (building.corridorWalls.length > 0) addCorridors(collectors, building, corners);
    if (building.floors > 1) {
      addBayWalls(upperWalls[upperFinish], corners, floorHeightMetres, height, firstWindow, firstFloor, tintOf(upperFinish, upperWallColour), isRoadWall);
      addBayWalls(upperWalls[otherUpperFinish], corners, floorHeightMetres, height, firstWindow, firstFloor, tintOf(otherUpperFinish, upperWallColour), isOtherWall);
    }
    if (building.stairRoom) addStairRoom(collectors, building, corners, buildingIndex % 2 === 0 ? 1 : -1, upperWallColour, roofColour);
    if (building.balconies) addBalconies(collectors, building, corners);
    if ((building.wornShare || building.doorColour || building.stoneSlabs) && building.frontEdge !== null && !isHidden(building.frontEdge)) {
      const frame = frontWallFrame(corners, building.frontEdge);
      const streetAt = (alongMetres: number, outMetres: number) => {
        const spot = frame!.pointAt(alongMetres, -outMetres);
        return (groundHeightAt(spot.x, spot.y) - base.metres) / base.heightTimes;
      };
      if (frame) addOldHouseParts(collectors.smallThings, collectors.bareBrick, frame, building, firstGroundBay, streetAt);
    }
  });

  const group = new THREE.Group();
  const meshes = [
    collectors.roofs.toMesh(roofMaterial),
    collectors.plain.toMesh(plainMaterial),
    collectors.railings.toMesh(railingMaterial),
    collectors.blockWalls.toMesh(blockWallMaterial),
    collectors.bareBrick.toMesh(bareBrickMaterial),
    shopfronts.toMesh(shopfrontMaterial),
    ...finishes.map((finish) => upperWalls[finish].toMesh(upperWallMaterials[finish])),
    ...finishes.map((finish) => homeGroundWalls[finish].toMesh(homeGroundWallMaterials[finish])),
  ];
  const shutters = nightShutters.toMesh(nightShutterMaterial);
  // Rolled up all day, and by night the sun is gone: joined into the street's shadow shape they would shade the open shops.
  if (shutters) {
    shutters.castShadow = false;
    meshes.push(shutters);
  }
  const smallThings = collectors.smallThings.toMesh(plainMaterial);
  if (smallThings) meshes.push(drawJoinedOnlyNear(smallThings, sceneSettings.smallThings.houseDetailsWithinMetres));
  for (const mesh of meshes) if (mesh) group.add(mesh);
  return group;
}
