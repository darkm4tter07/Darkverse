// Draws the roads on pillars: a concrete deck with a low wall along each side, pillars with a
// crossbeam, and ramps that are closed at the sides while they are too low to pass under. Where they
// run and how high is decided by the map builder (manifest → flyovers); how they look is in
// data/config/street-styles.json → flyovers.

import * as THREE from 'three';
import { colourHex, generationRules, streetStyles } from '../config/worldConfig';
import type { Flyover } from '../schema/mapOutputSchemas';
import { boxAround, nearestPointOnSegment, pointsFromFlat, type Box } from './geometry';
import { edgeLineMetres } from './lanes';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';
import { createSurfaceMaterial } from './roadTextures';
import { FarFlyovers } from './farFlyovers';
import { buildStreetLampsGroup, unitBox } from './streetFurniture';
import { surfaceMaterial } from './surfaces';

const style = streetStyles.flyovers;
const { solidBelowMetres } = generationRules.flyovers;
const roadHeightMetres = streetStyles.surfaceHeightsMetres.road;

/** One place along a flyover: its middle, which way is left, and the heights of the road and of the ground under it. */
export interface CrossSection {
  middle: WorldPoint;
  left: WorldPoint;
  roadMetres: number;
  undersideMetres: number;
  alongMetres: number;
}

/** Four-cornered flat pieces of one material. */
class Pieces {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];

  add(corners: THREE.Vector3[], uvs: Array<[number, number]> = [[0, 0], [0, 0], [0, 0], [0, 0]]): void {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      this.positions.push(corners[corner].x, corners[corner].y, corners[corner].z);
      this.uvs.push(...uvs[corner]);
    }
  }

  toMesh(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** True where a wall standing at `spot` would stand on the road of another flyover: where a ramp joins the main road there is none. */
function standsOnAnother(spot: THREE.Vector3, others: Array<{ sections: CrossSection[]; halfWidthMetres: number }>): boolean {
  return others.some(({ sections, halfWidthMetres }) =>
    sections.slice(0, -1).some((near, index) => {
      const far = sections[index + 1];
      const onLine = nearestPointOnSegment(spot.x, spot.z, near.middle, far.middle);
      const share = Math.hypot(onLine.x - near.middle.x, onLine.z - near.middle.z) / (far.alongMetres - near.alongMetres || 1);
      const isLevelWithIt = Math.abs(spot.y - (near.roadMetres + (far.roadMetres - near.roadMetres) * share)) < style.deckThicknessMetres;
      return isLevelWithIt && Math.hypot(onLine.x - spot.x, onLine.z - spot.z) < halfWidthMetres - style.parapet.thicknessMetres;
    }),
  );
}

/** `goesOn`: the points before its first and after its last, where another piece carries on: then both turn the same way at the joint and no gap opens. */
function crossSectionsOf(flyover: Flyover, ground: RaisedGround, goesOn: { before?: WorldPoint; after?: WorldPoint } = {}): CrossSection[] {
  const pointCount = flyover.heightsMetres.length;
  const pointAt = (index: number): WorldPoint => ({ x: flyover.centreLine[index * 2], z: flyover.centreLine[index * 2 + 1] });
  let alongMetres = 0;
  return flyover.heightsMetres.map((aboveGroundMetres, index) => {
    const middle = pointAt(index);
    const before = index === 0 ? (goesOn.before ?? middle) : pointAt(index - 1);
    const after = index === pointCount - 1 ? (goesOn.after ?? middle) : pointAt(index + 1);
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    if (index > 0) alongMetres += Math.hypot(middle.x - before.x, middle.z - before.z);
    // The road runs straight from bank to bank over a canal; what is filled with earth goes down to the ground that is really there.
    const groundMetres = ground.heightAt(middle.x, middle.z);
    const roadMetres = ground.dryLandAt(middle.x, middle.z) + aboveGroundMetres + roadHeightMetres;
    return {
      middle,
      left: { x: (after.z - before.z) / length, z: -(after.x - before.x) / length },
      roadMetres,
      // A low ramp is filled with earth down to the ground; a high one has air under its deck.
      undersideMetres: roadMetres - groundMetres < solidBelowMetres ? groundMetres : roadMetres - style.deckThicknessMetres,
      alongMetres,
    };
  });
}

/** The tracks of a railway viaduct: a bed of dark stones each, with two rails on it. */
function buildTracks(sections: CrossSection[], isSingleTrack: boolean): THREE.Group {
  const { fromMiddleMetres, bedWidthMetres, bedHeightMetres, bedColour, railGaugeMetres, railWidthMetres, railHeightMetres, railColour } = style.tracks;
  const beds = new Pieces();
  const rails = new Pieces();
  const spot = ({ middle, left, roadMetres }: CrossSection, leftMetres: number, upMetres: number) => new THREE.Vector3(middle.x + left.x * leftMetres, roadMetres + upMetres, middle.z + left.z * leftMetres);
  const addStrip = (pieces: Pieces, near: CrossSection, far: CrossSection, middleMetres: number, widthMetres: number, bottomMetres: number, topMetres: number) => {
    const [leftSide, rightSide] = [middleMetres + widthMetres / 2, middleMetres - widthMetres / 2];
    pieces.add([spot(near, leftSide, topMetres), spot(near, rightSide, topMetres), spot(far, rightSide, topMetres), spot(far, leftSide, topMetres)]);
    for (const side of [leftSide, rightSide]) pieces.add([spot(near, side, bottomMetres), spot(far, side, bottomMetres), spot(far, side, topMetres), spot(near, side, topMetres)]);
  };
  for (let index = 0; index + 1 < sections.length; index++) {
    const [near, far] = [sections[index], sections[index + 1]];
    for (const track of isSingleTrack ? [0] : [fromMiddleMetres, -fromMiddleMetres]) {
      addStrip(beds, near, far, track, bedWidthMetres, 0, bedHeightMetres);
      for (const rail of [railGaugeMetres / 2, -railGaugeMetres / 2]) addStrip(rails, near, far, track + rail, railWidthMetres, bedHeightMetres, bedHeightMetres + railHeightMetres);
    }
  }
  const paint = (colour: string) => surfaceMaterial('concrete', { color: new THREE.Color(colourHex(colour)), side: THREE.DoubleSide });
  return new THREE.Group().add(beds.toMesh(paint(bedColour)), rails.toMesh(paint(railColour)));
}

const concreteMaterial = surfaceMaterial('concrete', { color: new THREE.Color(colourHex(style.concreteColour)), side: THREE.DoubleSide });

const solidMaterial = surfaceMaterial('concrete', { color: new THREE.Color(1, 1, 1) });
/** One metre each way, round its middle like unitBox. */
const unitRound = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
/** Enough not to flicker through the tar, too little to be seen as a step. Not a game decision. */
const JOINT_ABOVE_DECK_METRES = 0.012;
interface Solid {
  place: THREE.Matrix4;
  tint: THREE.Color;
}

type Neighbour = { sections: CrossSection[]; halfWidthMetres: number };

/** A flyover as the manager knows it before it is built. */
interface Planned {
  number: number;
  flyover: Flyover;
  box: Box;
  built: THREE.Group | null;
  /** The low walls along it, once it is built. */
  walls: SolidWall[];
}

/** A piece of the low wall along a deck, seen from above. */
interface SolidWall extends Box {
  outline: WorldPoint[];
  /** How high the road beside it is. */
  roadMetres: number;
}

// A ramp climbs this much at most along one piece of wall. Not a game decision.
const SAME_DECK_METRES = 0.8;

/** Those of all districts: one goes on as the other across the border between them. */
const flyoversByEnd = { road: new Map<string, Flyover[]>(), railway: new Map<string, Flyover[]>() };

/**
 * The flyovers, or the railway viaducts, of a district. They are not in the chunks, since one crosses many of them; each is built
 * when the player gets near and thrown away again far off, as the whole city has far too many to keep.
 */
export class Flyovers {
  readonly group = new THREE.Group();
  private readonly planned: Planned[];
  /** All of them from afar; those that are built are left out. */
  private readonly far: FarFlyovers;
  private readonly deckMaterial: THREE.Material;
  /** The flyovers that begin or end at a spot. */
  private readonly byEnd: Map<string, Flyover[]>;

  constructor(
    flyovers: Flyover[],
    private readonly ground: RaisedGround,
    private readonly carries: 'road' | 'railway' = 'road',
  ) {
    if (carries === 'railway') this.deckMaterial = concreteMaterial;
    else {
      // The tar without a line down its middle: the lanes are painted by addLaneLines.
      this.deckMaterial = createSurfaceMaterial('local', { color: new THREE.Color(colourHex(style.deckColour)) });
      // The paint lies so close on the tar that from afar the two would flicker through each other.
      Object.assign(this.deckMaterial, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
    }
    this.planned = flyovers.map((flyover, number) => ({ number, flyover, box: boxAround(pointsFromFlat(flyover.centreLine)), built: null, walls: [] }));
    this.byEnd = flyoversByEnd[carries];
    for (const flyover of flyovers) for (const end of [0, flyover.heightsMetres.length - 1]) this.byEnd.set(endKey(flyover, end), [...(this.byEnd.get(endKey(flyover, end)) ?? []), flyover]);
    this.far = new FarFlyovers(flyovers.map((flyover) => ({ sections: this.sectionsOf(flyover), halfWidthMetres: flyover.halfWidthMetres, pillars: flyover.pillars })), carries, (x, z) => ground.heightAt(x, z));
    this.group.add(this.far.mesh);
  }

  /** Call every frame. `buildsOneAtATime`: while playing no frame has to build several. */
  update(spot: WorldPoint, withinMetres: number, buildsOneAtATime: boolean): void {
    let hasBuilt = false;
    for (const planned of this.planned) {
      const { box } = planned;
      const metresAway = Math.hypot(Math.max(box.minX - spot.x, 0, spot.x - box.maxX), Math.max(box.minZ - spot.z, 0, spot.z - box.maxZ));
      if (planned.built && metresAway > withinMetres + style.keptMetresLonger) {
        this.group.remove(planned.built);
        planned.built.traverse((part) => {
          if (part instanceof THREE.InstancedMesh) part.dispose();
          else if (part instanceof THREE.Mesh) part.geometry.dispose();
        });
        planned.built = null;
        this.far.show(planned.number, true);
        planned.walls = [];
      }
      if (planned.built || metresAway > withinMetres || (hasBuilt && buildsOneAtATime)) continue;
      planned.built = this.build(planned);
      this.group.add(planned.built);
      this.far.show(planned.number, false);
      hasBuilt = true;
    }
  }

  /** The walls that whoever stands at a spot, at this height, could run into. */
  wallsNear({ x, y, z }: { x: number; y: number; z: number }, reachMetres: number): WorldPoint[][] {
    const isNear = (box: Box, metres: number) => x > box.minX - metres && x < box.maxX + metres && z > box.minZ - metres && z < box.maxZ + metres;
    return this.planned
      .filter((planned) => planned.walls.length > 0 && isNear(planned.box, reachMetres + planned.flyover.halfWidthMetres))
      .flatMap((planned) => planned.walls.filter((wall) => isNear(wall, reachMetres) && y > wall.roadMetres - SAME_DECK_METRES && y < wall.roadMetres + style.parapet.heightMetres).map(({ outline }) => outline));
  }

  /** The viaducts of the railway that come this close to a spot. */
  railwaysNear({ x, z }: WorldPoint, withinMetres: number): Flyover[] {
    if (this.carries === 'road') return [];
    return this.planned.filter(({ box }) => x > box.minX - withinMetres && x < box.maxX + withinMetres && z > box.minZ - withinMetres && z < box.maxZ + withinMetres).map(({ flyover }) => flyover);
  }

  private sectionsOf(flyover: Flyover): CrossSection[] {
    const last = flyover.heightsMetres.length - 1;
    return crossSectionsOf(flyover, this.ground, { before: this.nextPiecePoint(flyover, 0), after: this.nextPiecePoint(flyover, last) });
  }

  /** The point the road goes on to past this end, if another piece carries straight on there. */
  private nextPiecePoint(flyover: Flyover, end: number): WorldPoint | undefined {
    const CARRIES_ON_WITHIN = Math.cos((40 * Math.PI) / 180);
    const joint = pointOf(flyover, end);
    const inner = pointOf(flyover, end === 0 ? 1 : end - 1);
    let [best, straightest]: [WorldPoint | undefined, number] = [undefined, CARRIES_ON_WITHIN];
    for (const other of this.byEnd.get(endKey(flyover, end)) ?? []) {
      if (other === flyover) continue;
      const otherLast = other.heightsMetres.length - 1;
      const point = endKey(other, 0) === endKey(flyover, end) ? pointOf(other, 1) : pointOf(other, otherLast - 1);
      const lengths = Math.hypot(point.x - joint.x, point.z - joint.z) * Math.hypot(joint.x - inner.x, joint.z - inner.z) || 1;
      const straightness = ((point.x - joint.x) * (joint.x - inner.x) + (point.z - joint.z) * (joint.z - inner.z)) / lengths;
      if (straightness > straightest) [best, straightest] = [point, straightness];
    }
    return best;
  }

  private build({ flyover, box, walls }: Planned): THREE.Group {
    const reachMetres = flyover.halfWidthMetres;
    const others = this.planned
      .filter((other) => other.flyover !== flyover && other.box.minX - other.flyover.halfWidthMetres < box.maxX + reachMetres && other.box.maxX + other.flyover.halfWidthMetres > box.minX - reachMetres && other.box.minZ - other.flyover.halfWidthMetres < box.maxZ + reachMetres && other.box.maxZ + other.flyover.halfWidthMetres > box.minZ - reachMetres)
      .map((other): Neighbour => ({ sections: this.sectionsOf(other.flyover), halfWidthMetres: other.flyover.halfWidthMetres }));
    return buildFlyover(flyover, this.sectionsOf(flyover), others, this.ground, this.deckMaterial, this.carries, walls);
  }
}

const pointOf = (flyover: Flyover, index: number): WorldPoint => ({ x: flyover.centreLine[index * 2], z: flyover.centreLine[index * 2 + 1] });
const endKey = (flyover: Flyover, index: number): string => `${flyover.centreLine[index * 2].toFixed(1)},${flyover.centreLine[index * 2 + 1].toFixed(1)}`;

/** The white lines on a deck, as addLaneLines (meshBuilders.ts) paints them on the ground. They go into the concrete's mesh, which has nearly the colour of old paint and saves drawing one more thing. */
function addDeckLines(pieces: Pieces, lanes: number, sections: CrossSection[], halfWidthMetres: number, others: Neighbour[]): void {
  const { laneLines } = streetStyles.roadSurface;
  const edgeMetres = edgeLineMetres(halfWidthMetres * 2);
  const everyMetres = laneLines.dashMetres + laneLines.gapMetres;
  for (let index = 0; index + 1 < sections.length; index++) {
    const [near, far] = [sections[index], sections[index + 1]];
    const lengthMetres = far.alongMetres - near.alongMetres;
    if (lengthMetres === 0) continue;
    const spotAt = (alongMetres: number, leftMetres: number) => {
      const spot = ({ middle, left, roadMetres }: CrossSection) => new THREE.Vector3(middle.x + left.x * leftMetres, roadMetres + laneLines.aboveDeckMetres, middle.z + left.z * leftMetres);
      return spot(near).lerp(spot(far), alongMetres / lengthMetres);
    };
    const addPaint = (from: number, to: number, leftMetres: number) => {
      // Where a ramp joins, the line would run across the other road.
      if (standsOnAnother(spotAt((from + to) / 2, leftMetres), others)) return;
      const [leftSide, rightSide] = [leftMetres + laneLines.widthMetres / 2, leftMetres - laneLines.widthMetres / 2];
      pieces.add([spotAt(from, leftSide), spotAt(from, rightSide), spotAt(to, rightSide), spotAt(to, leftSide)]);
    };
    const pieceCount = Math.max(1, Math.round(lengthMetres / style.parapet.pieceMetres));
    for (const side of [edgeMetres - style.parapet.thicknessMetres, style.parapet.thicknessMetres - edgeMetres]) for (let piece = 0; piece < pieceCount; piece++) addPaint((lengthMetres * piece) / pieceCount, (lengthMetres * (piece + 1)) / pieceCount, side);
    for (let dash = Math.floor(near.alongMetres / everyMetres) * everyMetres - near.alongMetres; dash < lengthMetres; dash += everyMetres) {
      const [from, to] = [Math.max(0, dash), Math.min(lengthMetres, dash + laneLines.dashMetres)];
      for (let lane = 1; lane < lanes && to > from; lane++) addPaint(from, to, edgeMetres - (2 * edgeMetres * lane) / lanes);
    }
  }
}

/** Also adds the walls it builds to `walls`. */
function buildFlyover(flyover: Flyover, sections: CrossSection[], others: Neighbour[], ground: RaisedGround, deckMaterial: THREE.Material, carries: 'road' | 'railway', walls: SolidWall[]): THREE.Group {
  const deck = new Pieces();
  const concrete = new Pieces();
  const boxes: Solid[] = [];
  const round: Solid[] = [];
  const flyoverGroup = new THREE.Group();
  const half = flyover.halfWidthMetres;
  const { heightMetres: parapetMetres, thicknessMetres } = style.parapet;
  const spot = ({ middle, left }: CrossSection, leftMetres: number, height: number) => new THREE.Vector3(middle.x + left.x * leftMetres, height, middle.z + left.z * leftMetres);

  const { apartMetres, widthMetres: girderMetres, fromEdgeMetres, railwayWidthMetres } = style.girders;
  const girderReach = half - fromEdgeMetres - girderMetres / 2;
  const girderCount = Math.max(2, Math.round((girderReach * 2) / apartMetres) + 1);
  const girders = carries === 'railway' ? [{ leftMetres: 0, widthMetres: Math.min(railwayWidthMetres, half * 2 * style.crossbeam.shareOfRoadWidth) }] : Array.from({ length: girderCount }, (_, girder) => ({ leftMetres: girderReach - (girder * girderReach * 2) / (girderCount - 1), widthMetres: girderMetres }));
  const hasAirBelow = ({ roadMetres, undersideMetres }: CrossSection) => roadMetres - undersideMetres < style.deckThicknessMetres + 0.01;

  for (let index = 0; index + 1 < sections.length; index++) {
    const [near, far] = [sections[index], sections[index + 1]];
    deck.add(
      [spot(near, half, near.roadMetres), spot(near, -half, near.roadMetres), spot(far, -half, far.roadMetres), spot(far, half, far.roadMetres)],
      [[half, near.alongMetres], [-half, near.alongMetres], [-half, far.alongMetres], [half, far.alongMetres]],
    );
    // A thin slab on girders where there is air under it; solid down to the ground where it is a ramp.
    const [nearSlab, farSlab] = [near, far].map(({ roadMetres }) => roadMetres - style.slabThicknessMetres);
    const isOpenBelow = [near, far].every(hasAirBelow);
    const [nearBottom, farBottom] = isOpenBelow ? [nearSlab, farSlab] : [near.undersideMetres, far.undersideMetres];
    concrete.add([spot(near, half, nearBottom), spot(far, half, farBottom), spot(far, -half, farBottom), spot(near, -half, nearBottom)]);
    for (const { leftMetres, widthMetres } of isOpenBelow ? girders : []) {
      const [leftSide, rightSide] = [leftMetres + widthMetres / 2, leftMetres - widthMetres / 2];
      for (const side of [leftSide, rightSide]) concrete.add([spot(near, side, near.undersideMetres), spot(far, side, far.undersideMetres), spot(far, side, farSlab), spot(near, side, nearSlab)]);
      concrete.add([spot(near, leftSide, near.undersideMetres), spot(far, leftSide, far.undersideMetres), spot(far, rightSide, far.undersideMetres), spot(near, rightSide, near.undersideMetres)]);
    }
    for (const side of [half, -half]) {
      const inner = side - Math.sign(side) * thicknessMetres;
      // The side of the deck itself.
      concrete.add([spot(near, side, nearBottom), spot(far, side, farBottom), spot(far, side, far.roadMetres), spot(near, side, near.roadMetres)]);
      // No wall where the ramp meets the ground, or nobody could turn off it.
      const wallMetres = (section: CrossSection) => (section.roadMetres - ground.heightAt(section.middle.x, section.middle.z) > parapetMetres ? parapetMetres : 0);
      if (wallMetres(near) === 0 && wallMetres(far) === 0) continue;
      // In short pieces, so the wall opens just where another flyover joins and not a whole section early.
      const lengthMetres = far.alongMetres - near.alongMetres;
      const wallSpot = (share: number, leftMetres: number, isTop: boolean) =>
        spot(near, leftMetres, near.roadMetres + (isTop ? wallMetres(near) : 0)).lerp(spot(far, leftMetres, far.roadMetres + (isTop ? wallMetres(far) : 0)), share);
      const isOpenAt = (share: number) => standsOnAnother(wallSpot(share, side, false), others);
      const shares = (pieceMetres: number, from = 0, to = 1) => {
        const count = Math.max(1, Math.round((lengthMetres * (to - from)) / pieceMetres));
        return Array.from({ length: count }, (_, piece) => [from + ((to - from) * piece) / count, from + ((to - from) * (piece + 1)) / count]);
      };
      // Where a piece reaches into an opening it is cut finer, or its end would stand across the other road.
      const pieces = shares(style.parapet.pieceMetres).flatMap(([from, to]) => {
        const looks = shares(style.parapet.atOpeningsPieceMetres, from, to);
        const areOpen = looks.map((look) => look.some(isOpenAt));
        return areOpen.includes(true) ? looks.filter((_, index) => !areOpen[index]) : [[from, to]];
      });
      for (const [from, to] of pieces) {
        concrete.add([wallSpot(from, side, false), wallSpot(to, side, false), wallSpot(to, side, true), wallSpot(from, side, true)]);
        concrete.add([wallSpot(from, inner, false), wallSpot(to, inner, false), wallSpot(to, inner, true), wallSpot(from, inner, true)]);
        concrete.add([wallSpot(from, side, true), wallSpot(to, side, true), wallSpot(to, inner, true), wallSpot(from, inner, true)]);
        const outline = [wallSpot(from, side, false), wallSpot(to, side, false), wallSpot(to, inner, false), wallSpot(from, inner, false)];
        walls.push({ outline: outline.map((corner) => ({ x: corner.x, z: corner.z })), roadMetres: wallSpot((from + to) / 2, side, false).y, ...boxAround(outline) });
      }
    }
  }
  if (flyover.lanes) addDeckLines(concrete, flyover.lanes, sections, half, others);
  flyoverGroup.add(deck.toMesh(deckMaterial), concrete.toMesh(concreteMaterial));
  if (carries === 'railway') flyoverGroup.add(buildTracks(sections, Boolean(flyover.isSingleTrack)));

  const colour = (name: string) => new THREE.Color(colourHex(name));
  const concreteColour = colour(style.concreteColour);
  const sectionNear = (x: number, z: number) => sections.reduce((best, section) => (Math.hypot(section.middle.x - x, section.middle.z - z) < Math.hypot(best.middle.x - x, best.middle.z - z) ? section : best));
  /** `across` and `along` the road, which runs the way `turn` says. */
  const addSolid = (list: Solid[], at: THREE.Vector3, turn: THREE.Quaternion, bottom: number, top: number, across: number, along: number, tint: THREE.Color) =>
    list.push({ place: new THREE.Matrix4().compose(new THREE.Vector3(at.x, (bottom + top) / 2, at.z), turn, new THREE.Vector3(across, top - bottom, along)), tint });
  for (let pillar = 0; pillar < flyover.pillars.length; pillar += 3) {
    const [x, z, headingDegrees] = flyover.pillars.slice(pillar, pillar + 3);
    const nearest = sectionNear(x, z);
    const groundMetres = ground.heightAt(x, z);
    const beamBottom = nearest.undersideMetres - style.crossbeam.heightMetres;
    // As built the box's x runs across the road and its z along it (heading 0 = north = -z).
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(headingDegrees));
    const across = new THREE.Vector3(1, 0, 0).applyQuaternion(turn);
    const middle = new THREE.Vector3(x, 0, z);
    const isRailway = carries === 'railway';
    const { widthMetres, depthMetres, twoFromRoadWidthMetres, twoApartShareOfRoadWidth, railwayDiameterMetres } = style.pillar;
    const [pillarWidth, pillarDepth] = isRailway ? [railwayDiameterMetres, railwayDiameterMetres] : half * 2 >= twoFromRoadWidthMetres ? [widthMetres * 0.75, depthMetres] : [widthMetres, depthMetres];
    const { fromMetres, bandMetres, bands, colours } = style.stripes;
    for (const side of !isRailway && half * 2 >= twoFromRoadWidthMetres ? [1, -1] : [0]) {
      const foot = middle.clone().addScaledVector(across, side * half * twoApartShareOfRoadWidth);
      const list = isRailway ? round : boxes;
      addSolid(list, foot, turn, groundMetres - 0.5, beamBottom, pillarWidth, pillarDepth, concreteColour);
      if (beamBottom - groundMetres < fromMetres + bandMetres * bands) continue;
      for (let band = 0; band < bands; band++) addSolid(list, foot, turn, groundMetres + fromMetres + band * bandMetres, groundMetres + fromMetres + (band + 1) * bandMetres, pillarWidth + 0.04, pillarDepth + 0.04, colour(colours[band % colours.length]));
    }
    const beamWidth = half * 2 * style.crossbeam.shareOfRoadWidth;
    // The head of a metro pillar widens in two steps.
    if (isRailway) addSolid(boxes, middle, turn, beamBottom - 0.6, beamBottom, beamWidth * 0.55, pillarDepth, concreteColour);
    addSolid(boxes, middle, turn, beamBottom, nearest.undersideMetres, beamWidth, pillarDepth, concreteColour);
    if (!isRailway) addSolid(boxes, middle, turn, nearest.roadMetres - 0.05, nearest.roadMetres + JOINT_ABOVE_DECK_METRES, half * 2 - thicknessMetres * 2, style.joints.widthMetres, colour(style.joints.colour));
  }

  const lampSpots: number[] = [];
  const { lamps } = style;
  if (carries === 'road' && half * 2 >= lamps.fromRoadWidthMetres) {
    let nextLampMetres = lamps.everyMetres / 2;
    let side = 1;
    sections.slice(0, -1).forEach((near, index) => {
      const far = sections[index + 1];
      for (; nextLampMetres < far.alongMetres; nextLampMetres += lamps.everyMetres, side = -side) {
        const share = (nextLampMetres - near.alongMetres) / (far.alongMetres - near.alongMetres || 1);
        const foot = spot(near, side * (half - thicknessMetres / 2), near.roadMetres).lerp(spot(far, side * (half - thicknessMetres / 2), far.roadMetres), share);
        // On a wall only: not down on the ramp, nor where another road joins.
        if (!hasAirBelow(near) || standsOnAnother(foot, others)) continue;
        const inwards = new THREE.Vector3(-near.left.x * side, 0, -near.left.z * side);
        const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), inwards);
        const top = foot.y + lamps.heightMetres;
        addSolid(boxes, foot, turn, foot.y, top, lamps.poleMetres, lamps.poleMetres, colour(lamps.colour));
        addSolid(boxes, foot.clone().addScaledVector(inwards, lamps.armMetres / 2), turn, top - lamps.poleMetres, top, lamps.armMetres, lamps.poleMetres, colour(lamps.colour));
        const head = foot.clone().addScaledVector(inwards, lamps.armMetres);
        lampSpots.push(head.x, head.z, (lamps.heightMetres - 0.15) / streetStyles.streetLamps.heightShareOfPole);
      }
    });
  }
  for (const [shape, solids] of [[unitBox, boxes], [unitRound, round]] as const) {
    if (solids.length === 0) continue;
    const mesh = new THREE.InstancedMesh(shape, solidMaterial, solids.length);
    solids.forEach(({ place, tint }, index) => {
      mesh.setMatrixAt(index, place);
      mesh.setColorAt(index, tint);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    flyoverGroup.add(mesh);
  }
  const lampHeads = buildStreetLampsGroup(lampSpots, (x, z) => sectionNear(x, z).roadMetres);
  if (lampHeads) flyoverGroup.add(lampHeads);
  return flyoverGroup;
}
