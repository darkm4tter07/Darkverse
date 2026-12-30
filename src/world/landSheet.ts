// The open ground round the player, in square pieces. Near the player, and wherever there is water to be seen, a piece
// follows every slope and bank; further off a coarse one stands in for it, or the hills and canals of the city would take
// far more memory than all its houses.

import * as THREE from 'three';
import { streetStyles } from '../config/worldConfig';
import { keepOnlyOnTheCard } from './cardMemory';
import type { Bounds } from './mapBounds';
import { buildLandMesh, coarseLandMaterial } from './meshBuilders';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';

const { cellMetres, fineWithinMetres, coarseWithinMetres, farPieceMetres, farSinksMetres, skirtMetres, patchMetres } = streetStyles.land;
/** The coarse ground of this many cells each way is one mesh, so what is behind the camera is not drawn. Not a game decision. */
const CELLS_PER_BLOCK = 4;
const farPiecesPerCell = cellMetres / farPieceMetres;

interface Cell {
  column: number;
  row: number;
  hasWater: boolean;
  block: Block;
  fine: THREE.Group | null;
  isUnderWay: boolean;
  /** Part of the ground round the nala, which is always there. */
  isFixed: boolean;
}

interface Block {
  mesh: THREE.Mesh;
  firstColumn: number;
  firstRow: number;
  cells: Cell[];
  hasChanged: boolean;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const keyOfBlock = (firstColumn: number, firstRow: number) => `${firstColumn}_${firstRow}`;
const metresTo = (spot: WorldPoint, column: number, row: number, cellCount: number) =>
  Math.hypot(Math.max(column * cellMetres - spot.x, 0, spot.x - (column + cellCount) * cellMetres), Math.max(row * cellMetres - spot.z, 0, spot.z - (row + cellCount) * cellMetres));

export class LandSheet {
  readonly group = new THREE.Group();
  private readonly blocks = new Map<string, Block>();
  /** The cells the channel lies in. */
  private readonly fixed: { firstColumn: number; lastColumn: number; firstRow: number; lastRow: number } | null = null;

  /** `dugOut`: the outline of a channel cut into the ground (the nala), which has a ground of its own lower down. `isLandKnown`: whether the heights in a box have been read. */
  constructor(
    private readonly bounds: Bounds,
    dugOut: WorldPoint[] | null,
    private readonly raisedGround: RaisedGround,
    private readonly isLandKnown: (box: Bounds) => boolean,
  ) {
    if (!dugOut) return;
    const [xs, zs] = [dugOut.map(({ x }) => x), dugOut.map(({ z }) => z)];
    this.fixed = {
      firstColumn: Math.floor(Math.min(...xs) / cellMetres),
      lastColumn: Math.ceil(Math.max(...xs) / cellMetres),
      firstRow: Math.floor(Math.min(...zs) / cellMetres),
      lastRow: Math.ceil(Math.max(...zs) / cellMetres),
    };
    const [west, east, north, south] = [this.fixed.firstColumn, this.fixed.lastColumn, this.fixed.firstRow, this.fixed.lastRow].map((line) => line * cellMetres);
    const aroundIt = buildLandMesh({ minX: west, maxX: east, minZ: north, maxZ: south }, raisedGround.land, skirtMetres, dugOut);
    keepOnlyOnTheCard([aroundIt]);
    this.group.add(aroundIt);
  }

  private get cells(): Cell[] {
    return [...this.blocks.values()].flatMap((block) => block.cells);
  }

  private isFixed(column: number, row: number): boolean {
    return this.fixed !== null && column >= this.fixed.firstColumn && column < this.fixed.lastColumn && row >= this.fixed.firstRow && row < this.fixed.lastRow;
  }

  /** The coarse ground goes along with the player, as far as they can see. */
  private keepBlocksRound(spot: WorldPoint): void {
    const beyondMetres = streetStyles.groundBeyondMapMetres;
    const firstOf = (metres: number) => Math.floor(metres / cellMetres / CELLS_PER_BLOCK) * CELLS_PER_BLOCK;
    for (let column = firstOf(Math.max(spot.x - coarseWithinMetres, this.bounds.minX - beyondMetres)); column * cellMetres < Math.min(spot.x + coarseWithinMetres, this.bounds.maxX + beyondMetres); column += CELLS_PER_BLOCK) {
      for (let row = firstOf(Math.max(spot.z - coarseWithinMetres, this.bounds.minZ - beyondMetres)); row * cellMetres < Math.min(spot.z + coarseWithinMetres, this.bounds.maxZ + beyondMetres); row += CELLS_PER_BLOCK) {
        if (this.blocks.has(keyOfBlock(column, row)) || metresTo(spot, column, row, CELLS_PER_BLOCK) > coarseWithinMetres) continue;
        const [minX, minZ, blockMetres] = [column * cellMetres, row * cellMetres, CELLS_PER_BLOCK * cellMetres];
        if (this.isLandKnown({ minX, maxX: minX + blockMetres, minZ, maxZ: minZ + blockMetres })) this.addBlock(column, row);
      }
    }
    for (const [key, block] of this.blocks) {
      if (metresTo(spot, block.firstColumn, block.firstRow, CELLS_PER_BLOCK) < coarseWithinMetres + CELLS_PER_BLOCK * cellMetres || block.cells.some(({ isUnderWay }) => isUnderWay)) continue;
      for (const cell of block.cells) this.dropFine(cell);
      this.group.remove(block.mesh);
      block.mesh.geometry.dispose();
      this.blocks.delete(key);
    }
  }

  private addBlock(firstColumn: number, firstRow: number): void {
    const block: Block = { mesh: this.buildCoarse(firstColumn, firstRow), firstColumn, firstRow, cells: [], hasChanged: true };
    for (let column = firstColumn; column < firstColumn + CELLS_PER_BLOCK; column++) {
      for (let row = firstRow; row < firstRow + CELLS_PER_BLOCK; row++) {
        const [minX, minZ] = [column * cellMetres, row * cellMetres];
        const hasWater = this.raisedGround.hasOpenWaterIn({ minX, maxX: minX + cellMetres, minZ, maxZ: minZ + cellMetres });
        block.cells.push({ column, row, hasWater, block, fine: null, isUnderWay: false, isFixed: this.isFixed(column, row) });
      }
    }
    this.blocks.set(keyOfBlock(firstColumn, firstRow), block);
    this.group.add(block.mesh);
  }

  private dropFine(cell: Cell): void {
    if (!cell.fine) return;
    this.group.remove(cell.fine);
    for (const part of cell.fine.children) (part as THREE.Mesh).geometry.dispose();
    cell.fine = null;
    cell.block.hasChanged = true;
  }

  private buildCoarse(firstColumn: number, firstRow: number): THREE.Mesh {
    const perSide = CELLS_PER_BLOCK * farPiecesPerCell + 1;
    const [positions, normals, uvs] = [new Float32Array(perSide * perSide * 3), new Float32Array(perSide * perSide * 3), new Float32Array(perSide * perSide * 2)];
    const heightAt = this.raisedGround.dryLandAt;
    const facing = new THREE.Vector3();
    for (let row = 0; row < perSide; row++) {
      for (let column = 0; column < perSide; column++) {
        const [x, z, corner] = [firstColumn * cellMetres + column * farPieceMetres, firstRow * cellMetres + row * farPieceMetres, row * perSide + column];
        positions.set([x, heightAt(x, z) - farSinksMetres, z], corner * 3);
        facing.set(heightAt(x - farPieceMetres / 2, z) - heightAt(x + farPieceMetres / 2, z), farPieceMetres, heightAt(x, z - farPieceMetres / 2) - heightAt(x, z + farPieceMetres / 2)).normalize();
        normals.set([facing.x, facing.y, facing.z], corner * 3);
        uvs.set([x, z], corner * 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array((perSide - 1) * (perSide - 1) * 6), 1));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, coarseLandMaterial);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Draws the coarse ground of every cell that has no fine one. */
  private showCoarse(): void {
    const perSide = CELLS_PER_BLOCK * farPiecesPerCell + 1;
    for (const block of this.blocks.values()) {
      if (!block.hasChanged) continue;
      block.hasChanged = false;
      const index = block.mesh.geometry.getIndex()!;
      let count = 0;
      for (const cell of block.cells) {
        if (cell.fine || cell.isFixed) continue;
        const [firstColumn, firstRow] = [(cell.column - block.firstColumn) * farPiecesPerCell, (cell.row - block.firstRow) * farPiecesPerCell];
        for (let row = firstRow; row < firstRow + farPiecesPerCell; row++) {
          for (let column = firstColumn; column < firstColumn + farPiecesPerCell; column++) {
            const corner = row * perSide + column;
            for (const number of [corner, corner + perSide, corner + 1, corner + 1, corner + perSide, corner + perSide + 1]) index.setX(count++, number);
          }
        }
      }
      index.needsUpdate = true;
      block.mesh.geometry.setDrawRange(0, count);
      block.mesh.visible = count > 0;
    }
  }

  /** Call every frame. Water is seen as far as `waterWithinMetres`. `isPlaying`: then no frame has to build a whole piece. */
  update(spot: WorldPoint, waterWithinMetres: number, isPlaying: boolean): void {
    this.keepBlocksRound(spot);
    const { cells } = this;
    let nearest: Cell | null = null;
    let nearestMetres = Infinity;
    for (const cell of cells) {
      if (cell.isFixed) continue;
      const metres = metresTo(spot, cell.column, cell.row, 1);
      const withinMetres = cell.hasWater ? Math.max(fineWithinMetres, waterWithinMetres) : fineWithinMetres;
      if (metres > withinMetres + cellMetres / 2) this.dropFine(cell);
      if (cell.fine || cell.isUnderWay || metres > withinMetres || metres >= nearestMetres) continue;
      nearest = cell;
      nearestMetres = metres;
    }
    // One after the other, the nearest first; behind the loading screen each frame begins one.
    const isBuilding = cells.some(({ isUnderWay }) => isUnderWay);
    if (nearest && (!isPlaying || !isBuilding)) void this.buildFine(nearest, isPlaying);
    this.showCoarse();
  }

  private async buildFine(cell: Cell, isPlaying: boolean): Promise<void> {
    cell.isUnderWay = true;
    const fine = new THREE.Group();
    const [west, north] = [cell.column * cellMetres, cell.row * cellMetres];
    for (let x = west; x < west + cellMetres; x += patchMetres) {
      for (let z = north; z < north + cellMetres; z += patchMetres) {
        const patch = buildLandMesh({ minX: x, maxX: x + patchMetres, minZ: z, maxZ: z + patchMetres }, this.raisedGround.land, skirtMetres);
        fine.add(patch);
        if (isPlaying) await nextFrame();
      }
    }
    keepOnlyOnTheCard([...fine.children]);
    cell.isUnderWay = false;
    cell.fine = fine;
    cell.block.hasChanged = true;
    this.group.add(fine);
  }
}
