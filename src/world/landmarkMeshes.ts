// Draws what makes a place outside the detailed map recognisable from afar: railway tracks, metro stations, the towers and
// cables of the big power lines, places of worship, water towers. Where they are is in the outer city's files; how they
// look is in data/config/landmarks.json.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colourHex, landmarks as rules, streetStyles } from '../config/worldConfig';
import type { OuterTile } from '../schema/outerSchemas';
import { pointsFromFlat, rectangle } from './geometry';
import { toMetres, unpackLine } from './outerPlaces';
import type { WorldPoint } from './projection';
import { groupsOf } from './roadDetails';
import { coloursOfStation, lookOfStation, stationsInTile, type MetroStation } from './metroStationShape';
import { coloursOfRailwayStation, PlatformLine, railwayStationsInTile, type RailwayStation } from './railwayStationShape';
import { setSurface, surfaceMaterial, surfaceOfColour } from './surfaces';
import { directionOfHeading } from './viewAngles';

type HeightAt = (x: number, z: number) => number;
type Part = (typeof rules.kinds)[string]['parts'][number];

export const paintedMaterial = surfaceMaterial('plaster', { vertexColors: true });
const wayMaterial = new THREE.MeshLambertMaterial();
const cableMaterial = new THREE.LineBasicMaterial({ color: new THREE.Color(colourHex(rules.powerLines.colour)) });

/** `litShare` is 0 by day and 1 at night. */
export function dimCables(litShare: number): void {
  cableMaterial.color.set(colourHex(rules.powerLines.colour)).multiplyScalar(THREE.MathUtils.lerp(1, rules.powerLines.brightnessAtNight, litShare));
}

// ---- Shapes ----

const ROUND_SIDES = 14;
/** Half its width at each height, both from 0 to 1. */
const turned = (outline: Array<[number, number]>) => new THREE.LatheGeometry(outline.map(([half, up]) => new THREE.Vector2(half, up)), ROUND_SIDES).toNonIndexed();
const halfCircle = Array.from({ length: 7 }, (_, step) => (step / 6) * (Math.PI / 2));

/** The wall above and beside a round arch; its opening is as wide as the wall and ends a little below its top. */
function wallWithArch(): THREE.BufferGeometry {
  const [ARCH_FROM, ARCH_RISES, STEPS] = [0.62, 0.3, 12];
  const underside = Array.from({ length: STEPS + 1 }, (_, step) => {
    const angle = (step / STEPS) * Math.PI;
    return new THREE.Vector2(-0.5 * Math.cos(angle), ARCH_FROM + ARCH_RISES * Math.sin(angle));
  });
  const wall = new THREE.Shape([...underside, new THREE.Vector2(0.5, 1), new THREE.Vector2(-0.5, 1)]);
  const extruded = new THREE.ExtrudeGeometry(wall, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
  return extruded.index ? extruded.toNonIndexed() : extruded;
}

/** One metre each way, standing on the ground. */
const shapes: Record<NonNullable<Part['shape']>, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed(),
  cylinder: turned([[0, 0], [0.5, 0], [0.5, 1], [0, 1]]),
  cone: turned([[0, 0], [0.5, 0], [0, 1]]),
  // A little wider above its foot than at it, like an onion.
  dome: turned([[0, 0], [0.42, 0], ...halfCircle.map((angle): [number, number] => [0.5 * Math.cos(angle), 0.16 + 0.84 * Math.sin(angle)])]),
  spire: turned([[0, 0], [0.5, 0], [0.47, 0.25], [0.4, 0.5], [0.29, 0.72], [0.17, 0.88], [0, 1]]),
  funnel: turned([[0, 0], [0.16, 0], [0.5, 1], [0, 1]]),
  gable: new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]), { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(Math.PI / 2),
  chimney: turned([[0, 0], [0.5, 0], [0.32, 1], [0, 1]]),
  arch: wallWithArch(),
  petal: turned([[0, 0], [0.34, 0], [0.47, 0.2], [0.5, 0.38], [0.42, 0.62], [0.24, 0.84], [0, 1]]),
};

/** Leaves round a flower, columns round a hall: the same part again and again. */
const eachTimeAround = (part: Part): Part[] => Array.from({ length: part.timesAround ?? 1 }, (_, turn) => ({ ...part, turnDegrees: (part.turnDegrees ?? 0) + (turn * 360) / (part.timesAround ?? 1) }));

/** A described thing as one shape: its long side runs along x, the side a road would be on is +z. */
function shapeFromParts(parts: Part[]): THREE.BufferGeometry {
  const pieces = parts.flatMap(eachTimeAround).map((part) => {
    const piece = shapes[part.shape ?? 'box'].clone();
    const isGable = part.shape === 'gable';
    if (!piece.getAttribute('normal')) piece.computeVertexNormals();
    piece.scale(part.alongMetres, part.upMetres, part.acrossMetres);
    if (part.tiltDegrees) piece.translate(0, -part.upMetres / 2, 0).rotateZ(THREE.MathUtils.degToRad(part.tiltDegrees)).translate(0, part.upMetres / 2, 0);
    piece.translate(part.offsetAlongMetres ?? 0, part.bottomMetres, part.offsetAcrossMetres ?? 0);
    if (part.turnDegrees) piece.rotateY(-THREE.MathUtils.degToRad(part.turnDegrees));
    const flat = isGable && piece.index ? piece.toNonIndexed() : piece;
    flat.deleteAttribute('uv');
    const colour = new THREE.Color(colourHex(part.colour));
    flat.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: flat.getAttribute('position').count }, () => colour.toArray()).flat(), 3));
    setSurface(flat, surfaceOfColour(colour));
    return flat;
  });
  return mergeGeometries(pieces)!;
}

const shapeByKind = new Map<string, THREE.BufferGeometry>();
const inColours = (parts: Part[], colours: Record<string, string>): Part[] => parts.map((part) => ({ ...part, colour: colours[part.colour] ?? part.colour }));
/** The word that says which line of the metro something belongs to stands after a colon. */
const partsOf = (kind: string) => {
  const [name, line] = kind.split(':');
  const { parts, ...rest } = rules.kinds[name] ?? streetStyles.roadsideThings.kinds[name];
  return { ...rest, parts: line ? inColours(parts, { 'metro-violet': rules.metroStations.lineColours[line] }) : parts };
};
/** Of landmarks.json, or else one of the things that stand beside roads. */
export function shapeOf(kind: string): THREE.BufferGeometry {
  if (!shapeByKind.has(kind)) shapeByKind.set(kind, shapeFromParts(partsOf(kind).parts));
  return shapeByKind.get(kind)!;
}

/** The parts of it that shine after dark, or else all the others. */
export function shapeByLight(kind: string, isLitAtNight: boolean): THREE.BufferGeometry | null {
  const parts = partsOf(kind).parts.filter((part) => Boolean((part as Part).isLitAtNight) === isLitAtNight);
  return parts.length ? shapeFromParts(parts) : null;
}

// ---- Tracks and platforms ----

/** Corners of one mesh with a colour each. */
class PaintedPieces {
  private readonly places: number[] = [];
  private readonly colours: number[] = [];

  add(corners: THREE.Vector3[], colour: THREE.Color): void {
    for (const corner of corners.length === 4 ? [0, 1, 2, 0, 2, 3] : corners.keys()) {
      this.places.push(...corners[corner].toArray());
      this.colours.push(colour.r, colour.g, colour.b);
    }
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.places.length === 0) return null;
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(this.places, 3));
    shape.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    shape.computeVertexNormals();
    setSurface(shape, 0);
    const mesh = new THREE.Mesh(shape, material);
    mesh.receiveShadow = true;
    return mesh;
  }
}

const trackMaterial = surfaceMaterial('concrete', { vertexColors: true, side: THREE.DoubleSide });
const paint = (colourName: string) => new THREE.Color(colourHex(colourName));

/** The bed with its rails, and apart from it the sleepers, which nobody sees from afar. */
function buildTracks(lines: WorldPoint[][], heightAt: HeightAt): THREE.Object3D[] {
  const { bed, rails, sleepers, wireAboveRailsMetres } = rules.tracks;
  const [bedColour, railColour] = [bed, rails].map(({ colour }) => paint(colour));
  const pieces = new PaintedPieces();
  const wires: number[] = [];
  const sleeperPlaces: THREE.Matrix4[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (const line of lines) {
    const sections = line.map((point, index) => {
      const [before, after] = [line[index - 1] ?? point, line[index + 1] ?? point];
      const metres = Math.hypot(after.x - before.x, after.z - before.z) || 1;
      const left = { x: (after.z - before.z) / metres, z: -(after.x - before.x) / metres };
      const ground = heightAt(point.x, point.z);
      return (leftMetres: number, upMetres: number) => new THREE.Vector3(point.x + left.x * leftMetres, ground + upMetres, point.z + left.z * leftMetres);
    });
    for (let index = 0; index + 1 < sections.length; index++) {
      const [near, far] = [sections[index], sections[index + 1]];
      const strip = (fromLeft: number, fromUp: number, toLeft: number, toUp: number, colour: THREE.Color) => pieces.add([near(fromLeft, fromUp), near(toLeft, toUp), far(toLeft, toUp), far(fromLeft, fromUp)], colour);
      const [top, foot] = [bed.topWidthMetres / 2, bed.footWidthMetres / 2];
      strip(foot, -0.1, top, bed.heightMetres, bedColour);
      strip(top, bed.heightMetres, -top, bed.heightMetres, bedColour);
      strip(-top, bed.heightMetres, -foot, -0.1, bedColour);
      const railTop = bed.heightMetres + rails.heightMetres;
      for (const side of [rails.gaugeMetres / 2, -rails.gaugeMetres / 2]) {
        const [leftEdge, rightEdge] = [side + rails.widthMetres / 2, side - rails.widthMetres / 2];
        strip(leftEdge, bed.heightMetres, leftEdge, railTop, railColour);
        strip(leftEdge, railTop, rightEdge, railTop, railColour);
        strip(rightEdge, railTop, rightEdge, bed.heightMetres, railColour);
      }
      for (const height of [wireAboveRailsMetres, wireAboveRailsMetres + 1]) wires.push(...near(0, height).toArray(), ...far(0, height).toArray());
      const [start, end] = [near(0, bed.heightMetres), far(0, bed.heightMetres)];
      const along = end.clone().sub(start);
      const lengthMetres = along.length();
      if (lengthMetres === 0) continue;
      along.divideScalar(lengthMetres);
      const across = new THREE.Vector3().crossVectors(up, along).normalize();
      const placement = new THREE.Matrix4().makeBasis(across, new THREE.Vector3().crossVectors(along, across), along);
      const count = Math.round(lengthMetres / sleepers.everyMetres);
      for (let sleeper = 0; sleeper < count; sleeper++) sleeperPlaces.push(placement.clone().setPosition(start.clone().addScaledVector(along, ((sleeper + 0.5) * lengthMetres) / count)));
    }
  }
  const parts: THREE.Object3D[] = [];
  const mesh = pieces.toMesh(trackMaterial);
  if (mesh) parts.push(mesh);
  if (sleeperPlaces.length > 0) {
    const laid = new THREE.InstancedMesh(sleeperShape, sleeperMaterial, sleeperPlaces.length);
    sleeperPlaces.forEach((place, index) => laid.setMatrixAt(index, place));
    laid.receiveShadow = true;
    laid.name = SLEEPERS;
    parts.push(laid);
  }
  if (wires.length > 0) parts.push(linesOf(wires));
  return parts;
}
export const SLEEPERS = 'sleepers';
const { sleepers } = rules.tracks;
const sleeperShape = new THREE.PlaneGeometry(sleepers.lengthMetres, sleepers.widthMetres).rotateX(-Math.PI / 2).translate(0, 0.02, 0);
const sleeperMaterial = new THREE.MeshLambertMaterial({ color: paint(sleepers.colour), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });

function linesOf(places: number[]): THREE.LineSegments {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(places, 3));
  return new THREE.LineSegments(shape, cableMaterial);
}

function buildPlatforms(outlines: WorldPoint[][], heightAt: HeightAt): THREE.Mesh | null {
  const { heightMetres, topColour, sideColour } = rules.tracks.platforms;
  const pieces = new PaintedPieces();
  const [top, side] = [paint(topColour), paint(sideColour)];
  for (const outline of outlines) {
    const corner = ({ x, z }: WorldPoint, upMetres: number) => new THREE.Vector3(x, heightAt(x, z) + upMetres, z);
    outline.forEach((start, index) => {
      const end = outline[(index + 1) % outline.length];
      pieces.add([corner(start, -0.5), corner(end, -0.5), corner(end, heightMetres), corner(start, heightMetres)], side);
    });
    const flat = outline.map(({ x, z }) => new THREE.Vector2(x, z));
    for (const triangle of THREE.ShapeUtils.triangulateShape(flat, [])) pieces.add(triangle.map((index) => corner(outline[index], heightMetres)), top);
  }
  return pieces.toMesh(trackMaterial);
}

/** The platforms of stations, which may bend: from slice to slice. */
function buildStationPlatforms(platforms: PlatformLine[]): THREE.Mesh | null {
  const { topColour, sideColour, heightMetres } = rules.tracks.platforms;
  const pieces = new PaintedPieces();
  const [top, side] = [paint(topColour), paint(sideColour)];
  for (const corners of platforms.map(cornersOf)) {
    const down = (corner: THREE.Vector3) => corner.clone().setY(corner.y - heightMetres - 0.5);
    for (let index = 0; index + 1 < corners.length; index++) {
      const [here, next] = [corners[index], corners[index + 1]];
      pieces.add([here.right, next.right, next.left, here.left], top);
      pieces.add([down(here.right), down(next.right), next.right, here.right], side);
      pieces.add([down(next.left), down(here.left), here.left, next.left], side);
    }
    for (const { left, right } of [corners[0], corners.at(-1)!]) pieces.add([down(left), down(right), right, left], side);
  }
  return pieces.toMesh(trackMaterial);
}

function cornersOf(platform: PlatformLine): Array<{ left: THREE.Vector3; right: THREE.Vector3 }> {
  return platform.slices.map((slice, index) => {
    const [before, after] = [platform.slices[index - 1] ?? slice, platform.slices[index + 1] ?? slice];
    const metres = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    const right = { x: -(after.z - before.z) / metres, z: (after.x - before.x) / metres };
    const corner = (out: number) => new THREE.Vector3(slice.x + right.x * out, platform.levelMetresAt(index), slice.z + right.z * out);
    return { left: corner(-slice.widthMetres / 2), right: corner(slice.widthMetres / 2) };
  });
}

/** Its hall, the roofs of its platforms and its bridges, plain and simple. */
function buildFarRailwayStation({ key, name, hall, bridges }: RailwayStation, platforms: PlatformLine[], heightAt: HeightAt): THREE.Group {
  const group = new THREE.Group();
  group.name = key;
  const { roofedShare, far, bridges: bridgeRules, platforms: platformRules } = rules.railwayStations;
  const colours = coloursOfRailwayStation(name);
  const boxes: Array<{ place: THREE.Matrix4; colour: THREE.Color }> = [];
  const [roofColour, sideColour] = ['shed-roof', 'hall-trim'].map((colour) => paint(colours[colour]));
  const addBox = (middle: THREE.Vector3, along: WorldPoint, lengthMetres: number, heightMetres: number, widthMetres: number, colour: THREE.Color) =>
    boxes.push({ colour, place: new THREE.Matrix4().makeRotationY(-Math.atan2(along.z, along.x)).scale(new THREE.Vector3(lengthMetres, heightMetres, widthMetres)).setPosition(middle) });
  for (const platform of platforms) {
    const roofedMetres = platform.lengthMetres * roofedShare;
    const count = Math.max(1, Math.round(roofedMetres / (platformRules.pieceMetres * 2)));
    for (let piece = 0; piece < count; piece++) {
      const place = platform.at((platform.lengthMetres - roofedMetres) / 2 + ((piece + 0.5) * roofedMetres) / count);
      addBox(new THREE.Vector3(place.x, place.levelMetres + far.roofUpMetres, place.z), place.along, roofedMetres / count, far.roofThickMetres, place.widthMetres, roofColour);
    }
  }
  for (const bridge of bridges) {
    const [first, last] = [bridge[0], bridge.at(-1)!];
    const metres = Math.hypot(last.x - first.x, last.z - first.z);
    const middle = { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 };
    const level = Math.max(...bridge.map(({ x, z }) => heightAt(x, z))) + rules.tracks.platforms.heightMetres + bridgeRules.upMetres;
    addBox(new THREE.Vector3(middle.x, level, middle.z), { x: (last.x - first.x) / metres, z: (last.z - first.z) / metres }, metres + bridgeRules.halfWidthMetres * 2, far.bridgeHeightMetres, bridgeRules.halfWidthMetres * 2, sideColour);
  }
  if (boxes.length > 0) {
    const mesh = new THREE.InstancedMesh(shapes.box, wayMaterial, boxes.length);
    boxes.forEach(({ place, colour }, index) => {
      mesh.setMatrixAt(index, place);
      mesh.setColorAt(index, colour);
    });
    mesh.castShadow = true;
    group.add(mesh);
  }
  if (hall) {
    const shapeKey = `${hall.kind}:${JSON.stringify(colours)}`;
    if (!stationShapes.has(shapeKey)) stationShapes.set(shapeKey, shapeFromParts(inColours(rules.kinds[hall.kind].parts, colours)));
    const mesh = new THREE.InstancedMesh(stationShapes.get(shapeKey)!, paintedMaterial, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(90 - hall.headingDegrees)).setPosition(hall.x, heightAt(hall.x, hall.z), hall.z));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

// ---- Cables and covered ways ----

function buildCables(cables: number[], corner: WorldPoint, heightAt: HeightAt): THREE.LineSegments | null {
  const { cables: hangingFrom, sagShareOfLength, piecesPerSpan } = rules.powerLines;
  const places: number[] = [];
  for (const span of groupsOf(cables, 4)) {
    const [startX, startZ, endX, endZ] = span.map((number, index) => toMetres(number) + (index % 2 === 0 ? corner.x : corner.z));
    const metres = Math.hypot(endX - startX, endZ - startZ) || 1;
    const left = { x: (endZ - startZ) / metres, z: -(endX - startX) / metres };
    const [startGround, endGround] = [heightAt(startX, startZ), heightAt(endX, endZ)];
    for (const { sideMetres, upMetres } of hangingFrom) {
      for (const side of [sideMetres, -sideMetres]) {
        const at = (share: number) => [startX + (endX - startX) * share + left.x * side, startGround + (endGround - startGround) * share + upMetres - 4 * share * (1 - share) * metres * sagShareOfLength, startZ + (endZ - startZ) * share + left.z * side];
        for (let piece = 0; piece < piecesPerSpan; piece++) places.push(...at(piece / piecesPerSpan), ...at((piece + 1) / piecesPerSpan));
      }
    }
  }
  return places.length > 0 ? linesOf(places) : null;
}

/** From the stairs beside the road into the hall under the metro's tracks. */
function buildWaysAcross({ entrances, headingDegrees, deckMetres, ...to }: MetroStation, heightAt: HeightAt): THREE.InstancedMesh | null {
  const { wayAcross, hall } = rules.metroStations;
  const { widthMetres, heightMetres, colour, roofColour } = wayAcross;
  const placements: Array<{ place: THREE.Matrix4; colour: THREE.Color }> = [];
  const along = directionOfHeading(headingDegrees);
  for (const from of entrances) {
    const alongMetres = (from.x - to.x) * along.x + (from.z - to.z) * along.z;
    const inside = { x: to.x + along.x * alongMetres, z: to.z + along.z * alongMetres };
    const middle = { x: (from.x + inside.x) / 2, z: (from.z + inside.z) / 2 };
    const floor = heightAt(to.x, to.z) + deckMetres - hall.floorBelowDeckMetres;
    const turn = new THREE.Matrix4().makeRotationY(-Math.atan2(inside.z - from.z, inside.x - from.x));
    const lengthMetres = Math.hypot(inside.x - from.x, inside.z - from.z);
    for (const [bottom, height, width, tint] of [[floor, 0.3, widthMetres, roofColour], [floor + 0.3, heightMetres - 0.5, widthMetres - 0.2, colour], [floor + heightMetres - 0.2, 0.25, widthMetres + 0.5, roofColour]] as const) {
      placements.push({ place: turn.clone().scale(new THREE.Vector3(lengthMetres, height, width)).setPosition(middle.x, bottom, middle.z), colour: paint(tint) });
    }
  }
  if (placements.length === 0) return null;
  const mesh = new THREE.InstancedMesh(shapes.box, wayMaterial, placements.length);
  placements.forEach(({ place, colour: tint }, index) => {
    mesh.setMatrixAt(index, place);
    mesh.setColorAt(index, tint);
  });
  mesh.castShadow = true;
  return mesh;
}

// ---- Metro stations from afar ----

const stationShapes = new Map<string, THREE.BufferGeometry>();
/** Plain and straight, in the colours of the one that stands there close by (metroStationShape.ts). */
function buildFarStation({ key, name, lineColour, x, z, headingDegrees, deckMetres, entrances }: MetroStation, heightAt: HeightAt): THREE.Group {
  const group = new THREE.Group();
  group.name = key;
  const look = lookOfStation(name);
  const shapeKey = `${look.name}:${lineColour}`;
  const colours = coloursOfStation(name, lineColour);
  if (!stationShapes.has(shapeKey)) stationShapes.set(shapeKey, shapeFromParts(inColours([...rules.kinds['metro-station'].parts, ...rules.kinds[`metro-roof-${look.roof}`].parts], colours)));
  const place = (kind: string, shape: THREE.BufferGeometry, spot: WorldPoint, heading: number, liftMetres: number) => {
    // An InstancedMesh leaves its shape alone when it is thrown away with its tile: others have the same one.
    const mesh = new THREE.InstancedMesh(shape, paintedMaterial, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(90 - heading)).setPosition(spot.x, heightAt(spot.x, spot.z) + liftMetres, spot.z));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = kind;
    group.add(mesh);
  };
  place('metro-station', stationShapes.get(shapeKey)!, { x, z }, headingDegrees, deckMetres);
  for (const entrance of entrances) place('metro-entrance', shapeOf(`metro-entrance:${lineColour}`), entrance, entrance.headingDegrees, 0);
  return group;
}

// ---- All of a tile ----

interface PlacedLandmark extends WorldPoint {
  kind: string;
  headingDegrees: number;
  liftMetres: number;
  size: number;
}

function landmarksIn(tile: OuterTile, corner: WorldPoint): PlacedLandmark[] {
  return [...groupsOf(tile.landmarks, 6)].map(([kind, x, z, headingDegrees, lift, size]) => ({ kind: tile.landmarkKinds[kind], x: corner.x + toMetres(x), z: corner.z + toMetres(z), headingDegrees, liftMetres: toMetres(lift), size: size / 100 }));
}

export function buildLandmarks(tile: OuterTile, corner: WorldPoint, heightAt: HeightAt): THREE.Group {
  const group = new THREE.Group();
  const byKind = new Map<string, PlacedLandmark[]>();
  // Everything about a metro station comes and goes together.
  for (const placed of landmarksIn(tile, corner).filter(({ kind }) => !kind.startsWith('metro-'))) byKind.set(placed.kind, [...(byKind.get(placed.kind) ?? []), placed]);
  for (const [kind, placed] of byKind) {
    const mesh = new THREE.InstancedMesh(shapeOf(kind), paintedMaterial, placed.length);
    placed.forEach(({ x, z, headingDegrees, liftMetres, size }, index) => {
      const place = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(90 - headingDegrees)).scale(new THREE.Vector3(size, size, size));
      mesh.setMatrixAt(index, place.setPosition(x, heightAt(x, z) + liftMetres, z));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = kind;
    group.add(mesh);
  }
  for (const station of stationsInTile(tile)) {
    const far = buildFarStation(station, heightAt);
    const ways = buildWaysAcross(station, heightAt);
    if (ways) far.add(ways);
    group.add(far);
  }
  const platformsOfStations: PlatformLine[] = [];
  for (const station of railwayStationsInTile(tile)) {
    const platforms = station.platforms.map((slices) => new PlatformLine(slices, heightAt));
    platformsOfStations.push(...platforms);
    group.add(buildFarRailwayStation(station, platforms, heightAt));
  }
  const parts = [
    buildStationPlatforms(platformsOfStations),
    ...buildTracks(tile.tracks.map((line) => pointsFromFlat(unpackLine(line, corner))), heightAt),
    buildPlatforms(tile.platforms.map((outline) => pointsFromFlat(unpackLine(outline, corner))), heightAt),
    buildCables(tile.cables, corner, heightAt),
  ];
  for (const part of parts) if (part) group.add(part);
  return group;
}

const famousKinds = new Set(rules.famousPlaces.places.map(({ kind }) => kind));

/** What of a tile's landmarks nobody can walk or drive through, as outlines on the ground. */
export function solidsOfLandmarks(tile: OuterTile, corner: WorldPoint): WorldPoint[][] {
  // The simple shape of a famous place or a station is only seen from afar; close by it has walls of its own (famousPlaces.ts).
  const standing = landmarksIn(tile, corner).filter(({ kind }) => !famousKinds.has(kind) && !kind.startsWith('metro-')).flatMap((placed) => {
    const { solidAlongMetres, solidAcrossMetres } = partsOf(placed.kind);
    return placed.liftMetres > 0 || solidAlongMetres === 0 ? [] : [rectangle(placed, placed.headingDegrees, solidAlongMetres * placed.size, solidAcrossMetres * placed.size)];
  });
  return [...standing, ...tile.platforms.map((outline) => pointsFromFlat(unpackLine(outline, corner)))];
}
