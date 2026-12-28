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
import { unitBox } from './streetFurniture';
import { surfaceMaterial } from './surfaces';

const style = streetStyles.flyovers;
const { solidBelowMetres } = generationRules.flyovers;
const roadHeightMetres = streetStyles.surfaceHeightsMetres.road;

/** One place along a flyover: its middle, which way is left, and the heights of the road and of the ground under it. */
interface CrossSection {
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

/** The two tracks of a railway viaduct: a bed of dark stones each, with two rails on it. */
function buildTracks(sections: CrossSection[]): THREE.Group {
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
    for (const track of [fromMiddleMetres, -fromMiddleMetres]) {
      addStrip(beds, near, far, track, bedWidthMetres, 0, bedHeightMetres);
      for (const rail of [railGaugeMetres / 2, -railGaugeMetres / 2]) addStrip(rails, near, far, track + rail, railWidthMetres, bedHeightMetres, bedHeightMetres + railHeightMetres);
    }
  }
  const paint = (colour: string) => surfaceMaterial('concrete', { color: new THREE.Color(colourHex(colour)), side: THREE.DoubleSide });
  return new THREE.Group().add(beds.toMesh(paint(bedColour)), rails.toMesh(paint(railColour)));
}

const concreteMaterial = surfaceMaterial('concrete', { color: new THREE.Color(colourHex(style.concreteColour)), side: THREE.DoubleSide });

type Neighbour = { sections: CrossSection[]; halfWidthMetres: number };

/** A flyover as the manager knows it before it is built. */
interface Planned {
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

/**
 * All the flyovers, or all the railway viaducts. They are not in the chunks, since one crosses many of them; each is built
 * when the player gets near and thrown away again far off, as the whole city has far too many to keep.
 */
export class Flyovers {
  readonly group = new THREE.Group();
  private readonly planned: Planned[];
  private readonly deckMaterial: THREE.Material;
  /** The flyovers that begin or end at a spot. */
  private readonly byEnd = new Map<string, Flyover[]>();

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
    this.planned = flyovers.map((flyover) => ({ flyover, box: boxAround(pointsFromFlat(flyover.centreLine)), built: null, walls: [] }));
    for (const flyover of flyovers) for (const end of [0, flyover.heightsMetres.length - 1]) this.byEnd.set(endKey(flyover, end), [...(this.byEnd.get(endKey(flyover, end)) ?? []), flyover]);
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
        planned.walls = [];
      }
      if (planned.built || metresAway > withinMetres || (hasBuilt && buildsOneAtATime)) continue;
      planned.built = this.build(planned);
      this.group.add(planned.built);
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
  const boxes: THREE.Matrix4[] = [];
  const flyoverGroup = new THREE.Group();
  const half = flyover.halfWidthMetres;
  const { heightMetres: parapetMetres, thicknessMetres } = style.parapet;
  const spot = ({ middle, left }: CrossSection, leftMetres: number, height: number) => new THREE.Vector3(middle.x + left.x * leftMetres, height, middle.z + left.z * leftMetres);

  for (let index = 0; index + 1 < sections.length; index++) {
    const [near, far] = [sections[index], sections[index + 1]];
    deck.add(
      [spot(near, half, near.roadMetres), spot(near, -half, near.roadMetres), spot(far, -half, far.roadMetres), spot(far, half, far.roadMetres)],
      [[half, near.alongMetres], [-half, near.alongMetres], [-half, far.alongMetres], [half, far.alongMetres]],
    );
    concrete.add([spot(near, half, near.undersideMetres), spot(far, half, far.undersideMetres), spot(far, -half, far.undersideMetres), spot(near, -half, near.undersideMetres)]);
    for (const side of [half, -half]) {
      const inner = side - Math.sign(side) * thicknessMetres;
      // The side of the deck itself.
      concrete.add([spot(near, side, near.undersideMetres), spot(far, side, far.undersideMetres), spot(far, side, far.roadMetres), spot(near, side, near.roadMetres)]);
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
  if (carries === 'railway') flyoverGroup.add(buildTracks(sections));

  for (let pillar = 0; pillar < flyover.pillars.length; pillar += 3) {
    const [x, z, headingDegrees] = flyover.pillars.slice(pillar, pillar + 3);
    const nearest = sections.reduce((best, section) => (Math.hypot(section.middle.x - x, section.middle.z - z) < Math.hypot(best.middle.x - x, best.middle.z - z) ? section : best));
    const groundMetres = ground.heightAt(x, z);
    const beamBottom = nearest.undersideMetres - style.crossbeam.heightMetres;
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -THREE.MathUtils.degToRad(headingDegrees));
    // As built the box's x runs across the road and its z along it (heading 0 = north = -z).
    const addBox = (bottom: number, top: number, across: number, along: number) =>
      boxes.push(new THREE.Matrix4().compose(new THREE.Vector3(x, (bottom + top) / 2, z), turn, new THREE.Vector3(across, top - bottom, along)));
    addBox(groundMetres, beamBottom, style.pillar.widthMetres, style.pillar.depthMetres);
    addBox(beamBottom, nearest.undersideMetres, half * 2 * style.crossbeam.shareOfRoadWidth, style.pillar.depthMetres);
  }
  if (boxes.length > 0) {
    const pillars = new THREE.InstancedMesh(unitBox, concreteMaterial, boxes.length);
    boxes.forEach((box, index) => pillars.setMatrixAt(index, box));
    pillars.castShadow = true;
    pillars.receiveShadow = true;
    flyoverGroup.add(pillars);
  }
  return flyoverGroup;
}
