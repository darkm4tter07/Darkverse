// The foot-over-bridges: drawing them, and keeping whoever is on foot between their railings. They are
// walked on like a flyover (raisedGround.ts holds everybody up), but have people-sized decks that fold over
// each other. Where they stand is decided by data/reality/roads.json → footbridges (manifest → footbridges);
// how they look is in data/config/street-styles.json → footbridges.

import * as THREE from 'three';
import { colourHex, generationRules, streetStyles } from '../config/worldConfig';
import type { Footbridge } from '../schema/mapOutputSchemas';
import { createStreetRailingTexture } from './facadeTextures';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';
import { unitBox } from './streetFurniture';
import { instanceSurfacesByColour, surfaceMaterial } from './surfaces';

const style = streetStyles.footbridges;
const { solidFromMetres, solidUpToMetres } = generationRules.footbridges;

type Deck = Footbridge['decks'][number];

/** One straight piece of a deck or a roof, from end to end, in world coordinates. */
interface Piece {
  start: THREE.Vector3;
  end: THREE.Vector3;
  startAboveGround: number;
  endAboveGround: number;
  halfWidthMetres: number;
  /** Level directions: along the piece, and to its right. */
  along: WorldPoint;
  right: WorldPoint;
  lengthMetres: number;
  isFirst: boolean;
  isLast: boolean;
}

function piecesOf({ centreLine, heightsMetres, halfWidthMetres }: Pick<Deck, 'centreLine' | 'heightsMetres' | 'halfWidthMetres'>, ground: RaisedGround): Piece[] {
  const pointCount = heightsMetres.length;
  const spotAt = (point: number) => {
    const [x, z] = [centreLine[point * 2], centreLine[point * 2 + 1]];
    // From the land up, as raisedGround.ts holds people up: the bank of a raised road under a ramp does not lift it.
    return new THREE.Vector3(x, ground.land.heightAt(x, z) + heightsMetres[point], z);
  };
  return Array.from({ length: pointCount - 1 }, (_, point) => {
    const [start, end] = [spotAt(point), spotAt(point + 1)];
    const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
    const along = { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
    return {
      start,
      end,
      startAboveGround: Math.max(0, start.y - ground.heightAt(start.x, start.z)),
      endAboveGround: Math.max(0, end.y - ground.heightAt(end.x, end.z)),
      halfWidthMetres,
      along,
      right: { x: -along.z, z: along.x },
      lengthMetres,
      isFirst: point === 0,
      isLast: point === pointCount - 2,
    };
  });
}

// Decks that meet may be a hair apart after rounding. Not a game decision.
const JOINT_METRES = 0.05;

/** Where a spot lies on a piece, `marginMetres` in from its edges: how high the piece is there, or null when it is not on it. */
function heightOnPiece(piece: Piece, x: number, z: number, marginMetres = 0): { metres: number; aboveGround: number } | null {
  const [fromStartX, fromStartZ] = [x - piece.start.x, z - piece.start.z];
  const alongMetres = fromStartX * piece.along.x + fromStartZ * piece.along.z;
  const rightMetres = fromStartX * piece.right.x + fromStartZ * piece.right.z;
  // Only a deck's own two ends have a margin: from one piece to the next it just goes on.
  // Nor does the foot of a ramp, where people step on.
  const startsUpHigh = piece.isFirst && piece.startAboveGround >= solidFromMetres;
  const endsUpHigh = piece.isLast && piece.endAboveGround >= solidFromMetres;
  const [from, to] = [startsUpHigh ? marginMetres : 0, piece.lengthMetres - (endsUpHigh ? marginMetres : 0)];
  if (alongMetres < from - JOINT_METRES || alongMetres > to + JOINT_METRES || Math.abs(rightMetres) > piece.halfWidthMetres - marginMetres) return null;
  const share = alongMetres / piece.lengthMetres;
  return { metres: THREE.MathUtils.lerp(piece.start.y, piece.end.y, share), aboveGround: THREE.MathUtils.lerp(piece.startAboveGround, piece.endAboveGround, share) };
}

const besidePiece = (piece: Piece, share: number, rightMetres: number, upMetres = 0) =>
  piece.start.clone().lerp(piece.end, share).add(new THREE.Vector3(piece.right.x * rightMetres, upMetres, piece.right.z * rightMetres));

/** A short straight bit of railing, along the foot of it. `alongFrom` and `alongTo` are how far it is from the start of its side, for the picture on it. */
interface RailingPiece {
  start: THREE.Vector3;
  end: THREE.Vector3;
  alongFrom: number;
  alongTo: number;
}

/** The railings of one footbridge: round every deck, left open where another deck goes on at the same height, and at the foot of a ramp. */
function railingsOf(pieces: Piece[], ground: RaisedGround): RailingPiece[] {
  const RAIL_PIECE_METRES = 0.5;
  const LOOK_OUT_METRES = 0.15;
  const railings: RailingPiece[] = [];
  const addSide = (from: THREE.Vector3, to: THREE.Vector3, outwards: WorldPoint) => {
    const count = Math.max(1, Math.round(from.distanceTo(to) / RAIL_PIECE_METRES));
    for (let index = 0; index < count; index++) {
      const [start, end] = [from.clone().lerp(to, index / count), from.clone().lerp(to, (index + 1) / count)];
      const middle = start.clone().add(end).multiplyScalar(0.5);
      const goesOn = pieces.some((piece) => {
        const floor = heightOnPiece(piece, middle.x + outwards.x * LOOK_OUT_METRES, middle.z + outwards.z * LOOK_OUT_METRES);
        return floor !== null && Math.abs(floor.metres - middle.y) < SAME_FLOOR_METRES * 2;
      });
      if (goesOn || middle.y - ground.heightAt(middle.x, middle.z) < solidFromMetres) continue;
      railings.push({ start, end, alongFrom: from.distanceTo(start), alongTo: from.distanceTo(end) });
    }
  };
  for (const piece of pieces) {
    const half = piece.halfWidthMetres;
    for (const side of [half, -half]) addSide(besidePiece(piece, 0, side), besidePiece(piece, 1, side), { x: piece.right.x * Math.sign(side), z: piece.right.z * Math.sign(side) });
    if (piece.isFirst) addSide(besidePiece(piece, 0, -half), besidePiece(piece, 0, half), { x: -piece.along.x, z: -piece.along.z });
    if (piece.isLast) addSide(besidePiece(piece, 1, -half), besidePiece(piece, 1, half), piece.along);
  }
  return railings;
}

// Two decks count as one floor where they differ by less than this: enough for the joint of a ramp and its turn. Not a game decision.
const SAME_FLOOR_METRES = 0.12;
// A deck this much higher than the wheels is still the ramp ahead of them, not a beam in their way. Not a game decision.
const LEVEL_WITH_WHEELS_METRES = 0.6;
const RAILING_HALF_THICKNESS_METRES = 0.04;
// Somebody climbing is drawn a little behind the deck under them. Not a game decision.
const FEET_ON_DECK_METRES = 0.7;
// Higher than this above the feet it is a ceiling, not the floor of the next ramp. Not a game decision.
const OVER_THE_HEAD_FROM_METRES = 1.5;

/** Keeps the player between the railings while up there, on foot or on wheels, and gives everybody on the ground something to bump into. */
export class FootbridgeWalkways {
  private readonly pieces: Piece[];
  private readonly roofPieces: Piece[];
  /** What stands in the way on the ground: columns, and ramps and stairs too low to pass under. */
  private readonly solids: Array<{ outline: WorldPoint[]; x: number; z: number; reachMetres: number }> = [];

  /** Thin strips for wheels to run along, and the decks in short slices, each with its height in the world. */
  private readonly railingStrips: Array<{ outline: WorldPoint[]; x: number; z: number; metres: number }> = [];
  private readonly deckSlices: Array<{ outline: WorldPoint[]; x: number; z: number; metres: number; isStairs: boolean }> = [];
  private readonly columnsWithTops: Array<{ outline: WorldPoint[]; x: number; z: number; topMetres: number }> = [];

  constructor(footbridges: Footbridge[], ground: RaisedGround) {
    this.pieces = footbridges.flatMap(({ decks }) => decks.flatMap((deck) => piecesOf(deck, ground)));
    this.roofPieces = footbridges.flatMap(({ roofs }) => roofs.flatMap((roof) => piecesOf(roof, ground)));
    const addSolid = (outline: WorldPoint[]) => {
      const x = outline.reduce((sum, corner) => sum + corner.x, 0) / outline.length;
      const z = outline.reduce((sum, corner) => sum + corner.z, 0) / outline.length;
      this.solids.push({ outline, x, z, reachMetres: Math.max(...outline.map((corner) => Math.hypot(corner.x - x, corner.z - z))) });
    };
    for (const piece of this.pieces) {
      // The stretch of this piece that is neither low enough to step on nor high enough to walk under.
      const rise = piece.endAboveGround - piece.startAboveGround;
      const shareAt = (metres: number) => (rise === 0 ? (piece.startAboveGround >= metres ? -Infinity : Infinity) : (metres - piece.startAboveGround) / rise);
      const [low, high] = [shareAt(solidFromMetres), shareAt(solidUpToMetres)];
      const [from, to] = rise === 0 ? (low === -Infinity && high === Infinity ? [0, 1] : [0, 0]) : [Math.max(0, Math.min(low, high)), Math.min(1, Math.max(low, high))];
      if (to <= from) continue;
      const corner = (share: number, side: number) => ({
        x: THREE.MathUtils.lerp(piece.start.x, piece.end.x, share) + piece.right.x * side * piece.halfWidthMetres,
        z: THREE.MathUtils.lerp(piece.start.z, piece.end.z, share) + piece.right.z * side * piece.halfWidthMetres,
      });
      addSolid([corner(from, -1), corner(to, -1), corner(to, 1), corner(from, 1)]);
    }
    for (const { decks } of footbridges) {
      const piecesWithKind = decks.flatMap((deck) => piecesOf(deck, ground).map((piece) => ({ piece, kind: deck.kind })));
      // Joined into strips as long as the deck's own pieces: against many short ones a wedged car is handed on from one to the next and shoots along the bridge.
      const strips: RailingPiece[] = [];
      for (const railing of railingsOf(piecesWithKind.map(({ piece }) => piece), ground)) {
        const before = strips.at(-1);
        if (before && railing.alongFrom > 0 && before.end.distanceTo(railing.start) < 0.001) before.end = railing.end;
        else strips.push({ ...railing });
      }
      for (const { start, end } of strips) {
        const lengthMetres = Math.hypot(end.x - start.x, end.z - start.z);
        const across = { x: (-(end.z - start.z) / lengthMetres) * RAILING_HALF_THICKNESS_METRES, z: ((end.x - start.x) / lengthMetres) * RAILING_HALF_THICKNESS_METRES };
        const outline = [start, end].map(({ x, z }) => ({ x: x + across.x, z: z + across.z })).concat([end, start].map(({ x, z }) => ({ x: x - across.x, z: z - across.z })));
        this.railingStrips.push({ outline, x: (start.x + end.x) / 2, z: (start.z + end.z) / 2, metres: (start.y + end.y) / 2 });
      }
      for (const { piece, kind } of piecesWithKind) {
        const sliceCount = Math.ceil(piece.lengthMetres);
        for (let slice = 0; slice < sliceCount; slice++) {
          const [from, middle, to] = [slice / sliceCount, (slice + 0.5) / sliceCount, (slice + 1) / sliceCount].map((share) => piece.start.clone().lerp(piece.end, share));
          const corner = (spot: THREE.Vector3, side: number) => ({ x: spot.x + piece.right.x * side * piece.halfWidthMetres, z: spot.z + piece.right.z * side * piece.halfWidthMetres });
          this.deckSlices.push({ outline: [corner(from, -1), corner(to, -1), corner(to, 1), corner(from, 1)], x: middle.x, z: middle.z, metres: middle.y, isStairs: kind === 'stairs' && piece.start.y !== piece.end.y });
        }
      }
    }
    for (const { columns } of footbridges) {
      for (let column = 0; column < columns.length; column += 4) {
        const [x, z, topMetres, isOnFooting] = columns.slice(column, column + 4);
        const half = (isOnFooting ? style.column.footingMetres : style.column.metres) / 2;
        const outline = [{ x: x - half, z: z - half }, { x: x + half, z: z - half }, { x: x + half, z: z + half }, { x: x - half, z: z + half }];
        addSolid(outline);
        this.columnsWithTops.push({ outline, x, z, topMetres: ground.land.heightAt(x, z) + topMetres });
      }
    }
  }

  /** The deck under somebody's feet, or null when they are not on one, or only on its lowest bit, level with the ground. */
  private deckUnder(position: { x: number; y: number; z: number }): number | null {
    const under = this.floorsAt(position.x, position.z).filter((floor) => floor.aboveGround >= solidFromMetres && Math.abs(floor.metres - position.y) < FEET_ON_DECK_METRES);
    return under.length === 0 ? null : Math.max(...under.map((floor) => floor.metres));
  }

  private floorsAt(x: number, z: number, marginMetres = 0): Array<{ metres: number; aboveGround: number }> {
    return this.pieces.flatMap((piece) => heightOnPiece(piece, x, z, marginMetres) ?? []);
  }

  /** The underside of the lowest roof or deck over the head of somebody standing at a spot; Infinity under the open sky. */
  ceilingAbove({ x, y, z }: { x: number; y: number; z: number }): number {
    const roofs = this.roofPieces.flatMap((piece) => heightOnPiece(piece, x, z)?.metres ?? []);
    const decks = this.floorsAt(x, z).map((floor) => floor.metres - style.deckThicknessMetres);
    return Math.min(Infinity, ...[...roofs, ...decks].filter((metres) => metres - y > OVER_THE_HEAD_FROM_METRES));
  }

  isOn(position: { x: number; y: number; z: number }): boolean {
    return this.deckUnder(position) !== null;
  }

  /** Whether a spot is over the floor of a deck, the foot of a ramp included; with a margin, that far in from its edges. */
  hasFloorAt(position: { x: number; y: number; z: number }, marginMetres = 0): boolean {
    return this.floorsAt(position.x, position.z, marginMetres).some((floor) => Math.abs(floor.metres - position.y) < FEET_ON_DECK_METRES);
  }

  /**
   * What wheels bump into at this height: railings, columns, a deck too low to pass under, and stairs from any side.
   * A ramp they stand level with is a road like any other; whether a vehicle gets round its turns is up to its size.
   */
  inTheWayOfWheels({ x, y, z }: { x: number; y: number; z: number }): WorldPoint[][] {
    // From the middle of a strip: half the longest one and half a car.
    const REACH_METRES = 9;
    const isNear = (thing: WorldPoint) => Math.abs(thing.x - x) < REACH_METRES && Math.abs(thing.z - z) < REACH_METRES;
    return [
      ...this.railingStrips.filter((strip) => isNear(strip) && Math.abs(strip.metres - y) < style.railing.heightMetres),
      ...this.deckSlices.filter((slice) => isNear(slice) && slice.metres - y < solidUpToMetres && slice.metres - y > (slice.isStairs ? -FEET_ON_DECK_METRES : LEVEL_WITH_WHEELS_METRES)),
      ...this.columnsWithTops.filter((column) => isNear(column) && column.topMetres - y > LEVEL_WITH_WHEELS_METRES),
    ].map(({ outline }) => outline);
  }

  /** Whether somebody of this size can go from one spot to another without a railing or a drop in between. */
  private isOpenBetween(fromMetres: number, from: WorldPoint, to: WorldPoint, radiusMetres: number): boolean {
    // The slope of the stairs is allowed for; a deck that lies higher or lower beside this one is not.
    const mostDifference = SAME_FLOOR_METRES + Math.hypot(to.x - from.x, to.z - from.z);
    return this.floorsAt(to.x, to.z, radiusMetres).some((floor) => Math.abs(floor.metres - fromMetres) <= mostDifference) || this.isOnAJoint(fromMetres, to, mostDifference);
  }

  /** Where one deck goes on into another, the margin along their edges would close the way through: both sides of the joint must be floor instead. */
  private isOnAJoint(fromMetres: number, spot: WorldPoint, mostDifference: number): boolean {
    const LOOK_AROUND_METRES = 0.22;
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) =>
      this.floorsAt(spot.x + x * LOOK_AROUND_METRES, spot.z + z * LOOK_AROUND_METRES).some((floor) => Math.abs(floor.metres - fromMetres) <= mostDifference + SAME_FLOOR_METRES),
    );
  }

  /**
   * Where somebody on foot gets to who wants to go to `wanted`: along the railing if it is in the way.
   * null = this has nothing to do with a footbridge, so the ordinary things on the ground decide.
   */
  walk(position: { x: number; y: number; z: number }, wanted: WorldPoint, radiusMetres: number): WorldPoint | null {
    const deckMetres = this.deckUnder(position);
    if (deckMetres === null) {
      // From the ground onto the foot of a ramp or of the stairs.
      const isFootOfADeck = this.floorsAt(wanted.x, wanted.z, radiusMetres).some((floor) => floor.aboveGround < solidFromMetres * 2 && Math.abs(floor.metres - position.y) < solidFromMetres * 2);
      return isFootOfADeck ? wanted : null;
    }
    const alongRailing = [wanted, ...this.slidesAlong(position, wanted)];
    return alongRailing.find((spot) => this.isOpenBetween(deckMetres, position, spot, radiusMetres) || this.stepsOffTheFoot(deckMetres, position, spot)) ?? { x: position.x, z: position.z };
  }

  /** Off the low end of a ramp there is no railing. */
  private stepsOffTheFoot(deckMetres: number, position: WorldPoint, spot: WorldPoint): boolean {
    // The foot of the stairs may lie right under the span: only a foot at the player's own height counts.
    return [position, spot].some(({ x, z }) => this.floorsAt(x, z).some((floor) => floor.aboveGround < solidFromMetres * 1.5 && Math.abs(floor.metres - deckMetres) < solidFromMetres * 2));
  }

  /** The same step, but only the part of it that runs along the decks underfoot. */
  private slidesAlong(position: WorldPoint, wanted: WorldPoint): WorldPoint[] {
    const [stepX, stepZ] = [wanted.x - position.x, wanted.z - position.z];
    return this.pieces
      .filter((piece) => heightOnPiece(piece, position.x, position.z) !== null)
      .flatMap(({ along, right }) => [along, right])
      .map((way) => ({ way, metres: stepX * way.x + stepZ * way.z }))
      .sort((one, other) => Math.abs(other.metres) - Math.abs(one.metres))
      .map(({ way, metres }) => ({ x: position.x + way.x * metres, z: position.z + way.z * metres }));
  }

  /** The solid things of the footbridges within reach of a spot, for whoever is on the ground. */
  outlinesNear(spot: WorldPoint, reachMetres = 6): WorldPoint[][] {
    return this.solids.filter((solid) => Math.hypot(solid.x - spot.x, solid.z - spot.z) < solid.reachMetres + reachMetres).map((solid) => solid.outline);
  }
}

/** Collects stretched, coloured boxes and turns them into one instanced mesh. */
class Beams {
  private readonly placements: THREE.Matrix4[] = [];
  private readonly colours: THREE.Color[] = [];

  /** A box from one point to another, `across` wide (level) and `thick` high. */
  add(start: THREE.Vector3, end: THREE.Vector3, across: number, thick: number, colourName: string): void {
    const along = end.clone().sub(start);
    const length = along.length();
    if (length === 0) return;
    along.divideScalar(length);
    const isUpright = Math.abs(along.y) > 0.99;
    const side = isUpright ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-along.z, 0, along.x).normalize();
    const upwards = new THREE.Vector3().crossVectors(side, along);
    const middle = start.clone().add(end).multiplyScalar(0.5);
    this.placements.push(new THREE.Matrix4().makeBasis(along, upwards, side).scale(new THREE.Vector3(length, thick, across)).setPosition(middle));
    this.colours.push(new THREE.Color(colourHex(colourName)));
  }

  toMesh(): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(unitBox, surfaceMaterial('metal', {}), this.placements.length);
    this.placements.forEach((placement, box) => {
      mesh.setMatrixAt(box, placement);
      mesh.setColorAt(box, this.colours[box]);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return instanceSurfacesByColour(mesh);
  }
}

/** One footbridge. `roofs` is on its own so it can be taken off for the view from straight above. */
export function buildFootbridge(footbridge: Footbridge, ground: RaisedGround): { group: THREE.Group; roofs: THREE.InstancedMesh; isNear: (spot: WorldPoint) => boolean } {
  const steel = new Beams();
  const tin = new Beams();
  const railPositions: number[] = [];
  const railPictureSpots: number[] = [];
  const railHeight = style.railing.heightMetres;
  const { roof, beamMetres, deckThicknessMetres, steelColour } = style;

  const decks = footbridge.decks.map((deck) => ({ kind: deck.kind, pieces: piecesOf(deck, ground) }));
  const allPieces = decks.flatMap(({ pieces }) => pieces);
  /** Every floor over or under a spot, as heights. */
  const floorsAt = (spot: THREE.Vector3) => allPieces.flatMap((piece) => heightOnPiece(piece, spot.x, spot.z) ?? []);

  /** Whether another deck goes on at the same height somewhere along this bit of a deck's side, so people walk through there. */
  const isWayThrough = (from: THREE.Vector3, to: THREE.Vector3, outwards: WorldPoint) => {
    const LOOK_EVERY_METRES = 0.2;
    const LOOK_OUT_METRES = 0.5;
    const lookCount = Math.ceil(from.distanceTo(to) / LOOK_EVERY_METRES);
    return Array.from({ length: lookCount + 1 }, (_, look) => from.clone().lerp(to, look / lookCount)).some((spot) =>
      floorsAt(new THREE.Vector3(spot.x + outwards.x * LOOK_OUT_METRES, spot.y, spot.z + outwards.z * LOOK_OUT_METRES)).some((floor) => Math.abs(floor.metres - spot.y) < SAME_FLOOR_METRES * 2),
    );
  };

  for (const { start, end, alongFrom, alongTo } of railingsOf(allPieces, ground)) {
    const corners: Array<[THREE.Vector3, number, number, number]> = [[start, 0, alongFrom, 0], [end, 0, alongTo, 0], [end, railHeight, alongTo, railHeight], [start, railHeight, alongFrom, railHeight]];
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [spot, up, across, high] = corners[corner];
      railPositions.push(spot.x, spot.y + up, spot.z);
      railPictureSpots.push(across, high);
    }
  }

  for (const { kind, pieces } of decks) {
    for (const piece of pieces) {
      const half = piece.halfWidthMetres;
      const isSloping = piece.startAboveGround !== piece.endAboveGround;
      if (kind === 'stairs' && isSloping) {
        const stepCount = Math.max(1, Math.round(Math.abs(piece.end.y - piece.start.y) / style.stepHeightMetres));
        for (let step = 0; step < stepCount; step++) {
          const tread = besidePiece(piece, (step + 0.5) / stepCount, 0);
          const halfTread = new THREE.Vector3(piece.along.x, 0, piece.along.z).multiplyScalar((piece.lengthMetres / stepCount) * 0.55);
          steel.add(tread.clone().sub(halfTread), tread.clone().add(halfTread), half * 2, 0.05, style.deckColour);
        }
      } else {
        steel.add(besidePiece(piece, 0, 0, -deckThicknessMetres / 2), besidePiece(piece, 1, 0, -deckThicknessMetres / 2), half * 2, deckThicknessMetres, style.deckColour);
      }
      for (const side of [half, -half]) {
        steel.add(besidePiece(piece, 0, side, -deckThicknessMetres / 2), besidePiece(piece, 1, side, -deckThicknessMetres / 2), beamMetres, deckThicknessMetres + beamMetres, steelColour);
      }
    }
  }

  for (const cover of footbridge.roofs) {
    const hasBraces = style.braces.onKinds.includes(cover.over);
    const pieces = piecesOf(cover, ground);
    let metresToNextPost = 0;
    const lastTops: Partial<Record<number, { top: THREE.Vector3; foot: THREE.Vector3 }>> = {};
    let postNumber = 0;
    for (const piece of pieces) {
      const half = piece.halfWidthMetres;
      const lift = roof.thicknessMetres;
      tin.add(besidePiece(piece, 0, 0, lift * 1.5), besidePiece(piece, 1, 0, lift * 1.5), half * 2, lift, roof.topColour);
      tin.add(besidePiece(piece, 0, 0, lift / 2), besidePiece(piece, 1, 0, lift / 2), half * 2, lift, roof.undersideColour);
      const postAt = half - 0.2;
      for (const side of [postAt, -postAt]) steel.add(besidePiece(piece, 0, side), besidePiece(piece, 1, side), beamMetres * 0.7, beamMetres * 0.7, steelColour);
      for (let metresAlong = metresToNextPost; ; metresAlong += roof.postEveryMetres) {
        if (metresAlong > piece.lengthMetres) {
          metresToNextPost = metresAlong - piece.lengthMetres;
          break;
        }
        for (const side of [postAt, -postAt]) {
          const top = besidePiece(piece, metresAlong / piece.lengthMetres, side);
          const inwards = besidePiece(piece, metresAlong / piece.lengthMetres, side - Math.sign(side) * 0.3);
          // Down to the lowest deck, through the ones above it, as the posts of a folded ramp do; with no deck there, down to the ground.
          const footMetres = Math.min(...floorsAt(inwards).map((floor) => floor.metres), Infinity);
          const foot = new THREE.Vector3(top.x, Number.isFinite(footMetres) ? footMetres : ground.heightAt(top.x, top.z), top.z);
          steel.add(foot, top, roof.postMetres, roof.postMetres, steelColour);
          const before = lastTops[side];
          // One slanting up, the next one down: the zigzag along the side of the span. None across the way onto a ramp or the stairs.
          const outwards = { x: piece.right.x * Math.sign(side), z: piece.right.z * Math.sign(side) };
          if (hasBraces && before && !isWayThrough(before.foot, foot, outwards)) steel.add(postNumber % 2 === 0 ? before.top : before.foot, postNumber % 2 === 0 ? foot : top, style.braces.metres, style.braces.metres, steelColour);
          lastTops[side] = { top, foot };
        }
        postNumber++;
      }
    }
  }

  const { column } = style;
  for (let index = 0; index < footbridge.columns.length; index += 4) {
    const [x, z, topMetres, isOnFooting] = footbridge.columns.slice(index, index + 4);
    const groundMetres = ground.heightAt(x, z);
    const footing = isOnFooting ? column.footingHeightMetres : 0;
    steel.add(new THREE.Vector3(x, groundMetres + footing, z), new THREE.Vector3(x, ground.land.heightAt(x, z) + topMetres, z), column.metres, column.metres, steelColour);
    if (isOnFooting) steel.add(new THREE.Vector3(x, groundMetres, z), new THREE.Vector3(x, groundMetres + footing, z), column.footingMetres, column.footingMetres, column.footingColour);
  }
  for (let index = 0; index < footbridge.crossbeams.length; index += 5) {
    const [startX, startZ, endX, endZ, aboveGround] = footbridge.crossbeams.slice(index, index + 5);
    const metres = ground.land.heightAt((startX + endX) / 2, (startZ + endZ) / 2) + aboveGround;
    steel.add(new THREE.Vector3(startX, metres, startZ), new THREE.Vector3(endX, metres, endZ), beamMetres * 1.5, beamMetres * 1.5, steelColour);
  }

  const railShape = new THREE.BufferGeometry();
  railShape.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
  railShape.setAttribute('uv', new THREE.Float32BufferAttribute(railPictureSpots, 2));
  railShape.computeVertexNormals();
  // alphaTest makes the gaps between the bars see-through without slow transparency sorting.
  const railings = new THREE.Mesh(railShape, surfaceMaterial('metal', { ...createStreetRailingTexture(style.railing), alphaTest: 0.5, side: THREE.DoubleSide }));
  const roofs = tin.toMesh();
  const group = new THREE.Group().add(steel.toMesh(), railings, roofs);
  const box = new THREE.Box3().setFromPoints(allPieces.flatMap((piece) => [piece.start, piece.end]));
  const isNear = ({ x, z }: WorldPoint) => Math.hypot(x - THREE.MathUtils.clamp(x, box.min.x, box.max.x), z - THREE.MathUtils.clamp(z, box.min.z, box.max.z)) < style.shownWithinMetres;
  return { group, roofs, isNear };
}
