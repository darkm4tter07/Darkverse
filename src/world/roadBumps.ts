// How high the road is at a spot: 0 on flat road, up over a speed breaker, down in a pothole.
// Where the breakers and potholes are comes from the chunk files; their shape from
// data/config/street-styles.json → roadDetails, and how deep a pothole is from driving.json → bumps.
// Wheels follow this height, which is what makes a breaker felt (see movingVehicle.ts).

import { driving, streetStyles } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import type { WorldPoint } from './projection';
import { SeededRandom } from './seededRandom';
import { directionOfHeading } from './viewAngles';

const breakerStyle = streetStyles.roadDetails.speedBreakers;
const bumpRules = driving.bumps;

interface Bump {
  x: number;
  z: number;
  /** Unit direction of the road here. */
  alongRoad: WorldPoint;
  halfLengthAlongRoad: number;
  halfLengthAcrossRoad: number;
  /** Highest point above the road; negative = the deepest point of a pothole. */
  heightMetres: number;
  /** Only the springs feel a patch: no bang, and nobody brakes for it. */
  isPatch: boolean;
  /** Nothing of the bump is further than this from its middle. */
  reachMetres: number;
}

/** One short stretch of a speed breaker's hump; a breaker is a row of these across the road. */
export interface BreakerPiece {
  /** Where its middle is, measured across the road from the breaker's middle. */
  acrossOffsetMetres: number;
  lengthAcrossMetres: number;
  heightMetres: number;
  colourName: string;
}

/**
 * The pieces still standing of the breaker at (x, z): worn to different heights, some broken off.
 * Seeded by its place, so the same breaker is broken the same way on every visit.
 */
export function breakerPiecesOf(x: number, z: number, lengthAcrossRoadMetres: number): BreakerPiece[] {
  const random = new SeededRandom(`speed-breaker:${x}:${z}`);
  const { wear, colours } = breakerStyle;
  const humpLength = Math.max(breakerStyle.pieceMetres, lengthAcrossRoadMetres - breakerStyle.keepClearOfRoadEdgeMetres * 2);
  const pieceCount = Math.max(1, Math.round(humpLength / breakerStyle.pieceMetres));
  const pieceLength = humpLength / pieceCount;
  const pieces: BreakerPiece[] = [];
  for (let pieceNumber = 0; pieceNumber < pieceCount; pieceNumber++) {
    // Wheels cutting the corner break the ends off first.
    const isAtAnEnd = pieceNumber === 0 || pieceNumber === pieceCount - 1;
    const isMissing = random.next() < (isAtAnEnd ? wear.missingEndPieceShare : wear.missingMiddlePieceShare);
    const heightMetres = breakerStyle.heightMetres * random.between(wear.heightShare.min, wear.heightShare.max);
    const colourName = colours[Math.floor(random.next() * colours.length)];
    if (isMissing) continue;
    pieces.push({ acrossOffsetMetres: -humpLength / 2 + (pieceNumber + 0.5) * pieceLength, lengthAcrossMetres: pieceLength, heightMetres, colourName });
  }
  return pieces;
}

// A chunk's bumps never change, so they're worked out once per chunk and forgotten with it. The patches come after all others.
const bumpsOfChunk = new WeakMap<ChunkData, Bump[]>();

function bumpsIn(chunk: ChunkData): Bump[] {
  let bumps = bumpsOfChunk.get(chunk);
  if (!bumps) {
    bumps = [];
    const { speedBreakers, potholes } = chunk.roadDetails;
    const add = (x: number, z: number, headingDegrees: number, halfLengthAlongRoad: number, halfLengthAcrossRoad: number, heightMetres: number, isPatch = false) =>
      bumps!.push({ x, z, alongRoad: directionOfHeading(headingDegrees), halfLengthAlongRoad, halfLengthAcrossRoad, heightMetres, isPatch, reachMetres: Math.hypot(halfLengthAlongRoad, halfLengthAcrossRoad) });
    for (let index = 0; index < speedBreakers.length; index += 5) {
      const [x, z, headingDegrees, lengthAcrossRoadMetres] = speedBreakers.slice(index, index + 4);
      const alongRoad = directionOfHeading(headingDegrees);
      // Each piece is its own small bump, so a wheel going through a broken gap stays on flat road.
      for (const piece of breakerPiecesOf(x, z, lengthAcrossRoadMetres)) {
        const pieceX = x - alongRoad.z * piece.acrossOffsetMetres;
        const pieceZ = z + alongRoad.x * piece.acrossOffsetMetres;
        add(pieceX, pieceZ, headingDegrees, breakerStyle.depthAlongRoadMetres / 2, piece.lengthAcrossMetres / 2, piece.heightMetres);
      }
    }
    for (let index = 0; index < potholes.length; index += 5) {
      add(potholes[index], potholes[index + 1], potholes[index + 2], potholes[index + 3] / 2, potholes[index + 4] / 2, -bumpRules.potholeDepthMetres);
    }
    // Last, so that a breaker or a pothole wins where they overlap.
    for (const [kind, patches] of Object.entries(chunk.roadDetails.patches)) {
      const { feltMetres } = streetStyles.roadDetails.patches.kinds[kind];
      for (let index = 0; index < patches.length; index += 5) add(patches[index], patches[index + 1], patches[index + 2], patches[index + 3] / 2, patches[index + 4] / 2, feltMetres, true);
    }
    bumpsOfChunk.set(chunk, bumps);
  }
  return bumps;
}

/** Height of the road surface at `point` as far as these bumps go, in metres above flat road. */
function heightOver(point: WorldPoint, bumps: Bump[]): number {
  for (const bump of bumps) {
    const offsetX = point.x - bump.x;
    const offsetZ = point.z - bump.z;
    if (Math.abs(offsetX) > bump.reachMetres || Math.abs(offsetZ) > bump.reachMetres) continue;
    const shareAlong = (offsetX * bump.alongRoad.x + offsetZ * bump.alongRoad.z) / bump.halfLengthAlongRoad;
    const shareAcross = (-offsetX * bump.alongRoad.z + offsetZ * bump.alongRoad.x) / bump.halfLengthAcrossRoad;
    if (bump.heightMetres > 0 && !bump.isPatch) {
      // A breaker is a half-round hump lying across the road, the same shape roadDetails.ts draws.
      if (Math.abs(shareAlong) < 1 && Math.abs(shareAcross) < 1) return bump.heightMetres * Math.sqrt(1 - shareAlong * shareAlong);
    } else {
      // A pothole is a shallow bowl: deepest in the middle, level with the road at its rim. A patch is the same, up or down.
      const shareFromMiddle = shareAlong * shareAlong + shareAcross * shareAcross;
      if (shareFromMiddle < 1) return bump.heightMetres * (1 - shareFromMiddle);
    }
  }
  return 0;
}

// Every wheel asks every frame, and a chunk has hundreds of patches: only those that reach into the wheel's own square are looked at.
const SQUARE_METRES = 5;
const squareNumber = (x: number, z: number) => Math.floor(x / SQUARE_METRES) * 1_000_000 + Math.floor(z / SQUARE_METRES);
const bumpsBySquareOfChunk = new WeakMap<ChunkData, Map<number, Bump[]>>();
function bumpsNear(point: WorldPoint, chunk: ChunkData): Bump[] {
  let squares = bumpsBySquareOfChunk.get(chunk);
  if (!squares) {
    squares = new Map();
    for (const bump of bumpsIn(chunk)) {
      const touched = new Set<number>();
      for (let x = bump.x - bump.reachMetres; x < bump.x + bump.reachMetres + SQUARE_METRES; x += SQUARE_METRES) {
        for (let z = bump.z - bump.reachMetres; z < bump.z + bump.reachMetres + SQUARE_METRES; z += SQUARE_METRES) touched.add(squareNumber(Math.min(x, bump.x + bump.reachMetres), Math.min(z, bump.z + bump.reachMetres)));
      }
      for (const square of touched) {
        if (!squares.has(square)) squares.set(square, []);
        squares.get(square)!.push(bump);
      }
    }
    bumpsBySquareOfChunk.set(chunk, squares);
  }
  return squares.get(squareNumber(point.x, point.z)) ?? NO_BUMPS;
}
const NO_BUMPS: Bump[] = [];

/** Height of the road surface at `point`, in metres above flat road. */
export function roadHeightAt(point: WorldPoint, chunks: Iterable<ChunkData>): number {
  for (const chunk of chunks) {
    const height = heightOver(point, bumpsNear(point, chunk));
    if (height !== 0) return height;
  }
  return 0;
}

/**
 * The biggest rise or dip between two spots, leaving out patches. A fast vehicle covers more than a whole
 * breaker in one frame, so checking only where it ends up would let it skip the bump.
 */
export function roadHeightBetween(from: WorldPoint, to: WorldPoint, chunks: ChunkData[]): number {
  // Every loaded bump is looked at once, to keep the few near this stretch. Looking at all of them
  // again for every sample was the slowest thing in the game on a phone.
  const bumpsOnTheWay: Bump[] = [];
  for (const chunk of chunks) {
    for (const bump of bumpsIn(chunk)) {
      if (bump.isPatch) break;
      const isBesideInX = bump.x < Math.min(from.x, to.x) - bump.reachMetres || bump.x > Math.max(from.x, to.x) + bump.reachMetres;
      const isBesideInZ = bump.z < Math.min(from.z, to.z) - bump.reachMetres || bump.z > Math.max(from.z, to.z) + bump.reachMetres;
      if (!isBesideInX && !isBesideInZ) bumpsOnTheWay.push(bump);
    }
  }
  if (bumpsOnTheWay.length === 0) return 0;

  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / bumpRules.sampleEveryMetres));
  let biggest = 0;
  for (let step = 1; step <= steps; step++) {
    const share = step / steps;
    const height = heightOver({ x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share }, bumpsOnTheWay);
    if (Math.abs(height) > Math.abs(biggest)) biggest = height;
  }
  return biggest;
}
