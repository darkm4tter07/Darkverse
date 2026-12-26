// The raised pavements along the main roads: drawing them, and saying how high a spot on one is, or on the steps of a house.
// People step up onto them, and so do the player's wheels if they are big enough (player/drivableVehicle.ts). Where they run is
// decided by the map builder (chunk file → roadDetails.pavements), how they look is in
// data/config/street-styles.json → roadDetails → pavements.

import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import type { WorldPoint } from './projection';
import { entranceBlocksOf, flatBlocksOf, openFrontOf } from './entrances';
import { facadeStartOf } from './facadeStart';
import { handmadeWallsOf, solidBlocksOf } from './handmadeWalls';
import type { GroundHeight } from './raisedGround';
import type { WallFrame } from './surfaceCollector';
import { directionOfHeading } from './viewAngles';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';

const style = streetStyles.roadDetails.pavements;
/** Above the ground, not above the road: the road itself lies a few centimetres up. */
const topMetres = streetStyles.surfaceHeightsMetres.road + style.heightMetres;

export interface PavementPiece extends WorldPoint {
  headingDegrees: number;
  lengthMetres: number;
  widthMetres: number;
  /** Its top above the ground. */
  topMetres: number;
}

/** The steps and ramps in front of a house, as something to walk up on. */
function entrancePiecesOf(building: ChunkData['buildings'][number]): PavementPiece[] {
  const frame = building.entrance ? openFrontOf(building) : null;
  const ownSteps = frame ? piecesInFrontOf(frame, flatBlocksOf(entranceBlocksOf(building, frame, facadeStartOf(building).firstGroundBay))) : [];
  return [...ownSteps, ...handmadeWallsOf(building).flatMap((wall) => piecesInFrontOf(wall.frame, solidBlocksOf(wall)))];
}

function piecesInFrontOf(frame: WallFrame, blocks: ReturnType<typeof flatBlocksOf>): PavementPiece[] {
  const headingDegrees = THREE.MathUtils.radToDeg(Math.atan2(frame.right.x, -frame.right.z));
  return blocks.map(({ along, out, topMetres: blockTopMetres }) => {
    const middle = frame.pointAt((along[0] + along[1]) / 2, -(out[0] + out[1]) / 2);
    return { x: middle.x, z: middle.y, headingDegrees, lengthMetres: along[1] - along[0], widthMetres: out[1] - out[0], topMetres: blockTopMetres };
  });
}

const piecesByChunk = new WeakMap<ChunkData, PavementPiece[]>();
export function pavementPiecesOf(chunk: ChunkData): PavementPiece[] {
  let pieces = piecesByChunk.get(chunk);
  if (!pieces) {
    const { pavements, lowKerbs, dividers } = chunk.roadDetails;
    const piecesFrom = (numbers: number[], pieceTopMetres: number) =>
      Array.from({ length: numbers.length / 5 }, (_, piece) => {
        const [x, z, headingDegrees, lengthMetres, widthMetres] = numbers.slice(piece * 5, piece * 5 + 5);
        return { x, z, headingDegrees, lengthMetres, widthMetres, topMetres: pieceTopMetres };
      });
    // To feet and wheels a kerb is the same thing wherever it is: a step for the one, a step or a wall for the other, by the size of the wheel. The railing on a divider is solid by itself (player/collision.ts).
    pieces = [...piecesFrom(pavements, topMetres), ...piecesFrom(lowKerbs, topMetres), ...piecesFrom(dividers, streetStyles.surfaceHeightsMetres.road + streetStyles.roadDetails.dividers.kerbHeightMetres), ...chunk.buildings.flatMap(entrancePiecesOf)];
    piecesByChunk.set(chunk, pieces);
  }
  return pieces;
}

// Everybody on the street asks about their footing every frame, so only the few pieces that reach into the asker's own square are looked at.
const SQUARE_METRES = 5;
const squareOf = (x: number, z: number) => `${Math.floor(x / SQUARE_METRES)},${Math.floor(z / SQUARE_METRES)}`;
const piecesBySquareOfChunk = new WeakMap<ChunkData, Map<string, PavementPiece[]>>();
function pieceSquaresOf(chunk: ChunkData): Map<string, PavementPiece[]> {
  let squares = piecesBySquareOfChunk.get(chunk);
  if (!squares) {
    squares = new Map();
    for (const piece of pavementPiecesOf(chunk)) {
      const reach = Math.hypot(piece.lengthMetres, piece.widthMetres) / 2 + style.jointSlackMetres;
      for (let x = Math.floor((piece.x - reach) / SQUARE_METRES); x <= Math.floor((piece.x + reach) / SQUARE_METRES); x++) {
        for (let z = Math.floor((piece.z - reach) / SQUARE_METRES); z <= Math.floor((piece.z + reach) / SQUARE_METRES); z++) {
          const square = `${x},${z}`;
          if (!squares.has(square)) squares.set(square, []);
          squares.get(square)!.push(piece);
        }
      }
    }
    piecesBySquareOfChunk.set(chunk, squares);
  }
  return squares;
}
/** How far a spot is above the ground because it is on a pavement or the steps of a house; 0 everywhere else. */
export function pavementHeightAt(spot: WorldPoint, chunks: Iterable<ChunkData>): number {
  const square = squareOf(spot.x, spot.z);
  let highestMetres = 0;
  for (const chunk of chunks) {
    for (const piece of pieceSquaresOf(chunk).get(square) ?? []) {
      if (piece.topMetres <= highestMetres) continue;
      const [eastMetres, southMetres] = [spot.x - piece.x, spot.z - piece.z];
      const along = directionOfHeading(piece.headingDegrees);
      const isWithinLength = Math.abs(eastMetres * along.x + southMetres * along.z) <= piece.lengthMetres / 2 + style.jointSlackMetres;
      const isWithinWidth = Math.abs(southMetres * along.x - eastMetres * along.z) <= piece.widthMetres / 2;
      if (isWithinLength && isWithinWidth) highestMetres = piece.topMetres;
    }
  }
  return highestMetres;
}

/** One picture for all of it: the painted bands of the kerb along the bottom, paving slabs above. */
function createPavementTexture(): THREE.CanvasTexture {
  const { kerbBandMetres, kerbColours, slabMetres, slabColour, jointColour, jointMetres } = style;
  const PIXELS_PER_METRE = 64;
  const widthMetres = kerbBandMetres * kerbColours.length;
  const canvas = document.createElement('canvas');
  canvas.width = widthMetres * PIXELS_PER_METRE;
  canvas.height = canvas.width;
  const context = canvas.getContext('2d')!;
  context.fillStyle = colourHex(slabColour);
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = colourHex(jointColour);
  const slabCount = Math.max(1, Math.round(widthMetres / slabMetres));
  for (let slab = 0; slab < slabCount; slab++) {
    context.fillRect((slab / slabCount) * canvas.width, 0, jointMetres * PIXELS_PER_METRE, canvas.height);
    context.fillRect(0, (slab / slabCount) * canvas.height, canvas.width, jointMetres * PIXELS_PER_METRE);
  }
  // The lowest quarter of the picture is the kerb.
  kerbColours.forEach((colour, band) => {
    context.fillStyle = colourHex(colour);
    context.fillRect((band / kerbColours.length) * canvas.width, canvas.height * (1 - KERB_SHARE_OF_PICTURE), canvas.width / kerbColours.length, canvas.height * KERB_SHARE_OF_PICTURE);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
const KERB_SHARE_OF_PICTURE = 0.25;
let material: SurfaceMaterial | null = null;

/** A chunk's pavements as one mesh: for every piece its top and its two long sides. The short ends touch the next piece. */
export function buildPavementsMesh(chunk: ChunkData, groundHeightAt: GroundHeight): THREE.Mesh | null {
  // The low kerbs and dividers, which come after the pavements in that list, are drawn with the other dividers (roadDetails.ts).
  const pieces = pavementPiecesOf(chunk).slice(0, chunk.roadDetails.pavements.length / 5);
  if (pieces.length === 0) return null;
  material ??= surfaceMaterial('concrete', { map: createPavementTexture(), side: THREE.DoubleSide }, { isGround: true });
  const pictureMetres = style.kerbBandMetres * style.kerbColours.length;
  const positions: number[] = [];
  const pictureSpots: number[] = [];
  const addFlat = (corners: Array<[THREE.Vector3, number, number]>) => {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [spot, across, up] = corners[corner];
      positions.push(spot.x, spot.y, spot.z);
      pictureSpots.push(across, up);
    }
  };
  for (const piece of pieces) {
    const along = directionOfHeading(piece.headingDegrees);
    const spotAt = (end: number, side: number, upMetres: number) => {
      const x = piece.x + (along.x * piece.lengthMetres * end) / 2 - (along.z * piece.widthMetres * side) / 2;
      const z = piece.z + (along.z * piece.lengthMetres * end) / 2 + (along.x * piece.widthMetres * side) / 2;
      return new THREE.Vector3(x, groundHeightAt(x, z) + upMetres, z);
    };
    // The picture runs on along the road from piece to piece, wherever on the map they are.
    const middleAlong = (piece.x * along.x + piece.z * along.z) / pictureMetres;
    const [from, to] = [middleAlong - piece.lengthMetres / 2 / pictureMetres, middleAlong + piece.lengthMetres / 2 / pictureMetres];
    const slabsTo = KERB_SHARE_OF_PICTURE + (1 - KERB_SHARE_OF_PICTURE) * Math.min(1, piece.widthMetres / (pictureMetres * (1 - KERB_SHARE_OF_PICTURE)));
    addFlat([[spotAt(-1, 1, topMetres), from, KERB_SHARE_OF_PICTURE], [spotAt(1, 1, topMetres), to, KERB_SHARE_OF_PICTURE], [spotAt(1, -1, topMetres), to, slabsTo], [spotAt(-1, -1, topMetres), from, slabsTo]]);
    for (const side of [1, -1]) {
      addFlat([[spotAt(-1, side, 0), from, 0.01], [spotAt(1, side, 0), to, 0.01], [spotAt(1, side, topMetres), to, KERB_SHARE_OF_PICTURE - 0.01], [spotAt(-1, side, topMetres), from, KERB_SHARE_OF_PICTURE - 0.01]]);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(pictureSpots, 2));
  shape.computeVertexNormals();
  const mesh = new THREE.Mesh(shape, material);
  mesh.receiveShadow = true;
  return mesh;
}
