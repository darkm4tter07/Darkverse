// What grows where in the whole city: woods, grass, fields, bare earth. A net of small squares, each of one kind
// (generation-rules.json → outerArea → groundCover). It colours the ground and says where trees stand. The trees are not in
// the map files: they follow from the squares, by the same rule for the map builder, which marks the squares where one would
// stand on a road or a house, and for the game.

import * as THREE from 'three';
import { colourHex, generationRules, mapArea, streetStyles } from '../config/worldConfig';
import { tileSizeMetres } from './outerPlaces';
import { chunkGridPosition } from './projection';

const { cellMetres, kinds, parcelMetres } = generationRules.outerArea.groundCover;
export const cellsPerTileSide = tileSizeMetres / cellMetres;
/** Added to the number of a square's kind: no tree can stand on it. */
export const NO_TREE = 128;
const kindOf = (cell: number) => kinds[cell & ~NO_TREE];
export const coverKindNumber = (id: string): number => kinds.findIndex((kind) => kind.id === id);

/** A number from 0 to 1 that is always the same for the same square. `salt`: another number for another question. */
export function luckOfCell(column: number, row: number, salt: number): number {
  let mixed = Math.imul(column, 0x27d4eb2d) ^ Math.imul(row, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b1);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 2 ** 32;
}

/** The tree on a square, or null. `column` and `row` count from the centre of the map. */
export function treeOfCell(cell: number, column: number, row: number): { x: number; z: number; heightMetres: number } | null {
  if (cell & NO_TREE) return null;
  const { share, heightMetres } = kindOf(cell).trees;
  if (luckOfCell(column, row, 0) >= share) return null;
  return {
    x: (column + luckOfCell(column, row, 1)) * cellMetres,
    z: (row + luckOfCell(column, row, 2)) * cellMetres,
    heightMetres: heightMetres.min + luckOfCell(column, row, 3) * (heightMetres.max - heightMetres.min),
  };
}

const FIRST_LETTER = 'a'.charCodeAt(0);

/** Runs of equal squares: a letter for the kind (a capital where no tree can stand), then how many, left out for one. */
export function packCover(cells: Uint8Array): string {
  let packed = '';
  for (let from = 0, to = 0; from < cells.length; from = to) {
    while (to < cells.length && cells[to] === cells[from]) to++;
    const letter = String.fromCharCode(FIRST_LETTER + (cells[from] & ~NO_TREE));
    packed += (cells[from] & NO_TREE ? letter.toUpperCase() : letter) + (to - from > 1 ? to - from : '');
  }
  return packed;
}

export function unpackCover(packed: string, cellCount: number): Uint8Array {
  const cells = new Uint8Array(cellCount);
  let filled = 0;
  for (const [, letter, count] of packed.matchAll(/([a-z])(\d*)/gi)) {
    const small = letter.toLowerCase();
    const cell = (small.charCodeAt(0) - FIRST_LETTER) | (small === letter ? 0 : NO_TREE);
    cells.fill(cell, filled, (filled += count ? Number(count) : 1));
  }
  if (filled !== cellCount) throw new Error(`The ground cover has ${filled} squares and should have ${cellCount}`);
  return cells;
}

const cellsPerChunkSide = mapArea.chunkSizeMetres / cellMetres;
/** The trees of a chunk as a flat [x, z, height, ...] list in world metres. `cells`: those of the tile it lies in. */
export function treesOfChunk(cells: Uint8Array, chunkKey: string): number[] {
  const { column: chunkColumn, row: chunkRow } = chunkGridPosition(chunkKey);
  const trees: number[] = [];
  const withinTile = (place: number) => ((place % cellsPerTileSide) + cellsPerTileSide) % cellsPerTileSide;
  for (let row = chunkRow * cellsPerChunkSide; row < (chunkRow + 1) * cellsPerChunkSide; row++) {
    for (let column = chunkColumn * cellsPerChunkSide; column < (chunkColumn + 1) * cellsPerChunkSide; column++) {
      const tree = treeOfCell(cells[withinTile(row) * cellsPerTileSide + withinTile(column)], column, row);
      if (tree) trees.push(tree.x, tree.z, tree.heightMetres);
    }
  }
  return trees;
}

// ---- The colour of the ground, on the graphics card ----

/** So many tiles each way are kept, always the ones round the player: a tile's place is its number modulo this. Not a game decision. */
const TILES_KEPT = 8;
const picturePixels = TILES_KEPT * cellsPerTileSide;
const dotsOf = (colourName: string): number[] => {
  const { r, g, b } = new THREE.Color(colourHex(colourName)).convertLinearToSRGB();
  return [r, g, b].map((share) => Math.round(share * 255));
};

function picture(dots: Uint8Array, width: number, height: number, wrapping: THREE.Wrapping): THREE.DataTexture {
  const texture = new THREE.DataTexture(dots, width, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = wrapping;
  texture.needsUpdate = true;
  return texture;
}

/** What the ground's material asks for (surfaces.ts). */
export const coverPictures = {
  coverNear: { value: picture(new Uint8Array(4), 1, 1, THREE.RepeatWrapping) },
  coverFar: { value: picture(new Uint8Array(dotsOf(streetStyles.groundColour).concat(255)), 1, 1, THREE.ClampToEdgeWrapping) },
  /** West and north edge of the far picture, and its size, in metres. */
  coverFarBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** What the near picture lies round. */
  coverCentre: { value: new THREE.Vector2() },
};
export const coverNearMetres = TILES_KEPT * tileSizeMetres;

/** Colours the ground: finely round the player, as the tiles come and go, and coarsely all over the city. */
export class GroundCoverPicture {
  private readonly nearColours = kinds.map(({ colours }) => colours.map(dotsOf));

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    far: { firstColumn: number; firstRow: number; columns: number; rows: number; cover: string },
    chunkMetres: number,
  ) {
    const farColours = kinds.map(({ farColour }) => dotsOf(farColour));
    const farDots = Uint8Array.from([...unpackCover(far.cover, far.columns * far.rows)].flatMap((cell) => [...farColours[cell & ~NO_TREE], 255]));
    coverPictures.coverFar.value = picture(farDots, far.columns, far.rows, THREE.ClampToEdgeWrapping);
    coverPictures.coverFarBox.value.set(far.firstColumn, far.firstRow, far.columns, far.rows).multiplyScalar(chunkMetres);
    // Nothing yet, and see-through: there the far picture shows.
    coverPictures.coverNear.value = picture(new Uint8Array(picturePixels * picturePixels * 4), picturePixels, picturePixels, THREE.RepeatWrapping);
  }

  private put(corner: { x: number; z: number }, dots: Uint8Array): void {
    const placeOf = (metres: number) => ((((metres / tileSizeMetres) % TILES_KEPT) + TILES_KEPT) % TILES_KEPT) * cellsPerTileSide;
    const piece = picture(dots, cellsPerTileSide, cellsPerTileSide, THREE.ClampToEdgeWrapping);
    this.renderer.copyTextureToTexture(piece, coverPictures.coverNear.value, null, new THREE.Vector2(placeOf(corner.x), placeOf(corner.z)));
    piece.dispose();
  }

  show(cells: Uint8Array, corner: { x: number; z: number }): void {
    const [west, north] = [Math.round(corner.x / cellMetres), Math.round(corner.z / cellMetres)];
    const [parcelColumns, parcelRows] = [parcelMetres.east / cellMetres, parcelMetres.south / cellMetres];
    const dots = new Uint8Array(cells.length * 4);
    cells.forEach((cell, index) => {
      const colours = this.nearColours[cell & ~NO_TREE];
      const [column, row] = [west + (index % cellsPerTileSide), north + Math.floor(index / cellsPerTileSide)];
      // Every second row of parcels begins half a parcel further on, or the fields would be a chessboard.
      const parcelRow = Math.floor(row / parcelRows);
      const parcelColumn = Math.floor(column / parcelColumns + luckOfCell(parcelRow, 0, 5));
      const colour = colours.length === 1 ? colours[0] : colours[Math.floor(luckOfCell(parcelColumn, parcelRow, 4) * colours.length)];
      dots.set([...colour, 255], index * 4);
    });
    this.put(corner, dots);
  }

  forget(corner: { x: number; z: number }): void {
    this.put(corner, new Uint8Array(cellsPerTileSide * cellsPerTileSide * 4));
  }
}
