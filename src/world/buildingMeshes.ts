// Builds a chunk's buildings: flat roofs with a parapet and often a stair room on top,
// textured walls (windows on upper floors, a shop or a house door on the ground floor),
// and balconies with railings and laundry on the road-facing wall. Built by hand instead
// of with ExtrudeGeometry so each wall's texture starts at its own corner and runs along it.
// Every size and colour comes from data/config/building-styles.json.

import * as THREE from 'three';
import { buildingStyles, colourHex } from '../config/worldConfig';
import { wallFinish, type WallFinish } from '../schema/common';
import type { Building } from '../schema/mapOutputSchemas';
import { createHomeGroundFloorTexture, createLitWindowsTexture, createRailingTexture, createShopfrontTexture, createUpperFloorTexture, shopfrontBayCount } from './facadeTextures';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';

const { floorHeightMetres, bayWidthMetres, rooftop, balcony, nightLights } = buildingStyles;

export function buildingHeight(building: Building): number {
  return building.floors * floorHeightMetres;
}

/**
 * How high a building's ground floor stands above street level: at the highest ground under any of its corners.
 * A house on a slope is built level, with its door at the high side.
 */
export function buildingBaseHeight(building: Building, groundHeightAt: GroundHeight): number {
  let highestMetres = 0;
  for (let index = 0; index < building.footprint.length; index += 2) highestMetres = Math.max(highestMetres, groundHeightAt(building.footprint[index], building.footprint[index + 1]));
  return highestMetres;
}

/** One of something per wall finish. Adding a finish to the schema makes TypeScript point here. */
function perFinish<Value>(make: (finish: WallFinish) => Value): Record<WallFinish, Value> {
  return { plaster: make('plaster'), brick: make('brick'), tiles: make('tiles') };
}
const finishes = wallFinish.options;

// Shared by every chunk. Wall materials multiply their texture by the building's wall colour.
const roofMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
// The lit-windows picture is the walls' own glow (emissive): it shows however dark the night is. Off (0) until lightWindows says otherwise.
const litWindowsTexture = createLitWindowsTexture();
const upperWallMaterials = perFinish(
  (finish) => new THREE.MeshLambertMaterial({ vertexColors: true, map: createUpperFloorTexture(finish), emissive: 0xffffff, emissiveMap: litWindowsTexture, emissiveIntensity: 0 }),
);

/** Turns the lights in the windows up or down; `litShare` is 0 by day and 1 at night. */
export function lightWindows(litShare: number): void {
  for (const finish of finishes) upperWallMaterials[finish].emissiveIntensity = litShare * nightLights.windows.brightness;
}
const homeGroundWallMaterials = perFinish((finish) => new THREE.MeshLambertMaterial({ vertexColors: true, map: createHomeGroundFloorTexture(finish) }));
// Shutters and signboards keep their own paint, so this one isn't tinted.
const shopfrontMaterial = new THREE.MeshLambertMaterial({ map: createShopfrontTexture() });
// Parapets, stair rooms, balcony slabs and laundry: plain colour, seen from both sides.
const plainMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
// alphaTest makes the gaps between railing bars see-through without slow transparency sorting.
const railingMaterial = new THREE.MeshLambertMaterial({ map: createRailingTexture(), alphaTest: 0.5, side: THREE.DoubleSide });

/**
 * Collects triangles for one material, then turns them into a mesh. Heights are given from the building's own
 * ground floor; `base.metres` is how high that floor stands, set before each building is added.
 */
class SurfaceCollector {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private colours: number[] = [];

  constructor(private readonly base: { metres: number }) {}

  addVertex(x: number, y: number, z: number, normal: THREE.Vector3, u: number, v: number, colour: THREE.Color): void {
    this.positions.push(x, this.base.metres + y, z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.uvs.push(u, v);
    this.colours.push(colour.r, colour.g, colour.b);
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.positions.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const UNTINTED = new THREE.Color(1, 1, 1);

/**
 * A band of wall (e.g. the ground floor) along the edges of a footprint, or along an
 * open line when `closed` is false (a railing). UVs are in metres: u runs along the
 * wall from its corner, v up from the band's bottom.
 */
function addWallBand(
  collector: SurfaceCollector,
  corners: THREE.Vector2[],
  bottom: number,
  top: number,
  textureShift: number,
  colour: THREE.Color,
  closed = true,
): void {
  // Which way is "outside" depends on whether the outline goes clockwise or anticlockwise.
  const isAnticlockwise = THREE.ShapeUtils.area(corners) > 0;
  const edgeCount = closed ? corners.length : corners.length - 1;
  let distanceAlong = textureShift;
  for (let index = 0; index < edgeCount; index++) {
    const start = corners[index];
    const end = corners[(index + 1) % corners.length];
    const wallLength = start.distanceTo(end);
    if (wallLength < 0.01) continue;

    const alongX = (end.x - start.x) / wallLength;
    const alongZ = (end.y - start.y) / wallLength;
    const outward = isAnticlockwise ? new THREE.Vector3(alongZ, 0, -alongX) : new THREE.Vector3(-alongZ, 0, alongX);

    // Closed walls restart the pattern at each corner; open lines (railings) continue it.
    const uStart = closed ? textureShift : distanceAlong;
    const uEnd = uStart + wallLength;
    distanceAlong += wallLength;
    const bandHeight = top - bottom;
    const bottomStart = [start.x, bottom, start.y, uStart, 0] as const;
    const bottomEnd = [end.x, bottom, end.y, uEnd, 0] as const;
    const topEnd = [end.x, top, end.y, uEnd, bandHeight] as const;
    const topStart = [start.x, top, start.y, uStart, bandHeight] as const;

    // The triangle (bottomStart, bottomEnd, topEnd) faces (-alongZ, 0, alongX). Flip both
    // triangles when that's the inside, so walls are seen from the street, not from within.
    const facesOutward = !isAnticlockwise;
    const triangles = facesOutward
      ? [bottomStart, bottomEnd, topEnd, bottomStart, topEnd, topStart]
      : [bottomStart, topEnd, bottomEnd, bottomStart, topStart, topEnd];
    for (const [x, y, z, u, v] of triangles) collector.addVertex(x, y, z, outward, u, v, colour);
  }
}

function addRoof(collector: SurfaceCollector, corners: THREE.Vector2[], height: number, colour: THREE.Color): void {
  for (const triangle of THREE.ShapeUtils.triangulateShape(corners, [])) {
    // A triangle whose corners go anticlockwise in (x, z) faces down; reverse those.
    const [first, second, third] = triangle.map((cornerIndex) => corners[cornerIndex]);
    const facesDown = (second.x - first.x) * (third.y - first.y) - (second.y - first.y) * (third.x - first.x) > 0;
    const ordered = facesDown ? [...triangle].reverse() : triangle;
    for (const cornerIndex of ordered) {
      const corner = corners[cornerIndex];
      collector.addVertex(corner.x, height, corner.y, UP, corner.x, corner.y, colour);
    }
  }
}

/** A flat box (e.g. a balcony slab): top face plus four sides. */
function addSlab(collector: SurfaceCollector, corners: THREE.Vector2[], bottom: number, top: number, colour: THREE.Color): void {
  addRoof(collector, corners, top, colour);
  addWallBand(collector, corners, bottom, top, 0, colour);
}

/**
 * Directions measured from a building's road-facing wall: `along` runs along that wall,
 * `inward` points into the building. `pointAt(a, b)` is `a` metres along the wall and
 * `b` metres in from it (negative = out over the street).
 */
function frontWallFrame(corners: THREE.Vector2[], frontEdge: number) {
  const start = corners[frontEdge];
  const end = corners[(frontEdge + 1) % corners.length];
  const length = start.distanceTo(end);
  if (length < 0.5) return null;
  const along = end.clone().sub(start).divideScalar(length);
  const centre = corners.reduce((sum, corner) => sum.add(corner), new THREE.Vector2()).divideScalar(corners.length);
  const inward = new THREE.Vector2(-along.y, along.x);
  if (centre.clone().sub(start).dot(inward) < 0) inward.negate();
  const depth = Math.max(...corners.map((corner) => corner.clone().sub(start).dot(inward)));
  const pointAt = (alongMetres: number, inMetres: number) => start.clone().addScaledVector(along, alongMetres).addScaledVector(inward, inMetres);
  return { length, depth, pointAt };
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
}

/** The small room over the staircase, at the back of the roof and to one side. */
function addStairRoom(collectors: Collectors, building: Building, corners: THREE.Vector2[], side: 1 | -1, wallColour: THREE.Color, roofColour: THREE.Color): void {
  // Buildings with no road-facing wall use their longest wall as "front" for this.
  const frame = frontWallFrame(corners, building.frontEdge ?? longestEdge(corners));
  const { widthMetres, depthMetres, heightMetres, gapFromBackWallMetres, doorColour } = rooftop.stairRoom;
  if (!frame || frame.length < widthMetres + 0.6 || frame.depth < depthMetres + gapFromBackWallMetres + 1) return;

  const middleAlong = frame.length / 2 + side * (frame.length / 2 - widthMetres / 2 - 0.3);
  const middleIn = frame.depth - gapFromBackWallMetres - depthMetres / 2;
  const roomCorners = [
    frame.pointAt(middleAlong - widthMetres / 2, middleIn - depthMetres / 2),
    frame.pointAt(middleAlong + widthMetres / 2, middleIn - depthMetres / 2),
    frame.pointAt(middleAlong + widthMetres / 2, middleIn + depthMetres / 2),
    frame.pointAt(middleAlong - widthMetres / 2, middleIn + depthMetres / 2),
  ];
  const floor = buildingHeight(building);
  addWallBand(collectors.plain, roomCorners, floor, floor + heightMetres, 0, wallColour);
  addRoof(collectors.roofs, roomCorners, floor + heightMetres, roofColour);

  // A door on the side facing the road, just in front of the wall so it doesn't flicker.
  const doorWidth = 0.9;
  const doorHeight = Math.min(2.0, heightMetres - 0.2);
  const doorFace = middleIn - depthMetres / 2 - 0.02;
  const doorLine = [frame.pointAt(middleAlong - doorWidth / 2, doorFace), frame.pointAt(middleAlong + doorWidth / 2, doorFace)];
  addWallBand(collectors.plain, doorLine, floor, floor + doorHeight, 0, new THREE.Color(colourHex(doorColour)), false);
}

/** A balcony on every upper floor of the road-facing wall, some with laundry on the railing. */
function addBalconies(collectors: Collectors, building: Building, corners: THREE.Vector2[]): void {
  if (building.frontEdge === null || building.floors < 2) return;
  const frame = frontWallFrame(corners, building.frontEdge);
  if (!frame) return;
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
    addWallBand(collectors.railings, railingLine, level, railingTop, 0, UNTINTED, false);

    if (!building.laundry) continue;
    const { colours, itemsPerBalcony, itemWidthMetres, itemDropMetres } = balcony.laundry;
    const itemCount = Math.floor(random.between(itemsPerBalcony.min, itemsPerBalcony.max + 1));
    for (let item = 0; item < itemCount; item++) {
      const itemWidth = random.between(itemWidthMetres.min, itemWidthMetres.max);
      const drop = random.between(itemDropMetres.min, itemDropMetres.max);
      const itemStart = random.between(startAlong + 0.1, Math.max(startAlong + 0.1, startAlong + width - itemWidth - 0.1));
      const colour = new THREE.Color(colourHex(colours[Math.floor(random.next() * colours.length)]));
      // Hung over the outside of the front railing.
      const hangLine = [frame.pointAt(itemStart, out - 0.04), frame.pointAt(itemStart + itemWidth, out - 0.04)];
      addWallBand(collectors.plain, hangLine, railingTop - drop, railingTop, 0, colour, false);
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
    const corners: THREE.Vector2[] = [];
    for (let index = 0; index < building.footprint.length; index += 2) corners.push(new THREE.Vector2(building.footprint[index], building.footprint[index + 1]));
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
  const base = { metres: 0 };
  const collectors: Collectors = { roofs: new SurfaceCollector(base), plain: new SurfaceCollector(base), railings: new SurfaceCollector(base) };
  const upperWalls = perFinish(() => new SurfaceCollector(base));
  const homeGroundWalls = perFinish(() => new SurfaceCollector(base));
  const shopfronts = new SurfaceCollector(base);

  buildings.forEach((building, buildingIndex) => {
    const corners: THREE.Vector2[] = [];
    for (let index = 0; index < building.footprint.length; index += 2) {
      corners.push(new THREE.Vector2(building.footprint[index], building.footprint[index + 1]));
    }
    if (corners.length < 3) return;

    const height = buildingHeight(building);
    const wallColour = new THREE.Color(colourHex(building.wallColour));
    const roofColour = new THREE.Color(colourHex(building.roofColour));
    // Brick walls draw their own colours; plaster and tile walls are tinted by the wall colour.
    const wallTint = building.wallFinish === 'brick' ? UNTINTED : wallColour;
    // Shifts each building's pattern a little, so neighbours' windows and shops don't line up exactly.
    const textureShift = (buildingIndex * 1.37) % bayWidthMetres;

    base.metres = buildingBaseHeight(building, groundHeightAt);
    // On a bank the ground falls away under part of the house: a plain plinth fills in from its floor down to street level.
    if (base.metres > 0) addWallBand(collectors.plain, corners, -base.metres, 0, 0, wallColour);
    addRoof(collectors.roofs, corners, height, roofColour);
    addWallBand(collectors.plain, corners, height, height + rooftop.parapetHeightMetres, 0, wallColour);
    if (building.shopFront) {
      const shopShift = (buildingIndex % shopfrontBayCount()) * bayWidthMetres;
      addWallBand(shopfronts, corners, 0, floorHeightMetres, shopShift, UNTINTED);
    } else {
      addWallBand(homeGroundWalls[building.wallFinish], corners, 0, floorHeightMetres, textureShift, wallTint);
    }
    if (building.floors > 1) addWallBand(upperWalls[building.wallFinish], corners, floorHeightMetres, height, textureShift, wallTint);
    if (building.stairRoom) addStairRoom(collectors, building, corners, buildingIndex % 2 === 0 ? 1 : -1, wallColour, roofColour);
    if (building.balconies) addBalconies(collectors, building, corners);
  });

  const group = new THREE.Group();
  const meshes = [
    collectors.roofs.toMesh(roofMaterial),
    collectors.plain.toMesh(plainMaterial),
    collectors.railings.toMesh(railingMaterial),
    shopfronts.toMesh(shopfrontMaterial),
    ...finishes.map((finish) => upperWalls[finish].toMesh(upperWallMaterials[finish])),
    ...finishes.map((finish) => homeGroundWalls[finish].toMesh(homeGroundWallMaterials[finish])),
  ];
  for (const mesh of meshes) if (mesh) group.add(mesh);
  return group;
}
