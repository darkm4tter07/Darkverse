// The open ground of the whole city, in square pieces. Near the player, and wherever there is water to be seen, a piece
// follows every slope and bank; further off a coarse one stands in for it, or the hills and canals of the city would take
// far more memory than all its houses.

import * as THREE from 'three';
import { streetStyles } from '../config/worldConfig';
import { keepOnlyOnTheCard } from './cardMemory';
import type { Bounds } from './mapBounds';
import { buildLandMesh, coarseLandMaterial } from './meshBuilders';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';

const { cellMetres, fineWithinMetres, farPieceMetres, farSinksMetres, skirtMetres, patchMetres } = streetStyles.land;
/** The coarse ground of this many cells each way is one mesh, so what is behind the camera is not drawn. Not a game decision. */
const CELLS_PER_BLOCK = 8;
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

export class LandSheet {
  readonly group = new THREE.Group();
  private readonly cells: Cell[] = [];
  private readonly blocks: Block[] = [];

  /** `dugOut`: the outline of a channel cut into the ground (the nala), which has a ground of its own lower down. */
  constructor(
    bounds: Bounds,
    dugOut: WorldPoint[] | null,
    private readonly raisedGround: RaisedGround,
  ) {
    const beyondMetres = streetStyles.groundBeyondMapMetres;
    const [firstColumn, lastColumn] = [Math.floor((bounds.minX - beyondMetres) / cellMetres), Math.ceil((bounds.maxX + beyondMetres) / cellMetres)];
    const [firstRow, lastRow] = [Math.floor((bounds.minZ - beyondMetres) / cellMetres), Math.ceil((bounds.maxZ + beyondMetres) / cellMetres)];
    const [xs, zs] = [(dugOut ?? []).map(({ x }) => x), (dugOut ?? []).map(({ z }) => z)];
    const fixed = {
      firstColumn: Math.floor(Math.min(...xs) / cellMetres),
      lastColumn: Math.ceil(Math.max(...xs) / cellMetres),
      firstRow: Math.floor(Math.min(...zs) / cellMetres),
      lastRow: Math.ceil(Math.max(...zs) / cellMetres),
    };
    for (let blockColumn = firstColumn; blockColumn < lastColumn; blockColumn += CELLS_PER_BLOCK) {
      for (let blockRow = firstRow; blockRow < lastRow; blockRow += CELLS_PER_BLOCK) {
        const block: Block = { mesh: this.buildCoarse(blockColumn, blockRow), firstColumn: blockColumn, firstRow: blockRow, cells: [], hasChanged: true };
        for (let column = blockColumn; column < blockColumn + CELLS_PER_BLOCK; column++) {
          for (let row = blockRow; row < blockRow + CELLS_PER_BLOCK; row++) {
            const isFixed = dugOut !== null && column >= fixed.firstColumn && column < fixed.lastColumn && row >= fixed.firstRow && row < fixed.lastRow;
            const [minX, minZ] = [column * cellMetres, row * cellMetres];
            const hasWater = raisedGround.hasOpenWaterIn({ minX, maxX: minX + cellMetres, minZ, maxZ: minZ + cellMetres });
            block.cells.push({ column, row, hasWater, block, fine: null, isUnderWay: false, isFixed });
          }
        }
        this.cells.push(...block.cells);
        this.blocks.push(block);
        this.group.add(block.mesh);
      }
    }
    if (dugOut) {
      const [west, east, north, south] = [fixed.firstColumn, fixed.lastColumn, fixed.firstRow, fixed.lastRow].map((line) => line * cellMetres);
      const aroundIt = buildLandMesh({ minX: west, maxX: east, minZ: north, maxZ: south }, raisedGround.land, skirtMetres, dugOut);
      keepOnlyOnTheCard([aroundIt]);
      this.group.add(aroundIt);
    }
    this.showCoarse();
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
    for (const block of this.blocks) {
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
    const metresAway = ({ column, row }: Cell) => Math.hypot(Math.max(column * cellMetres - spot.x, 0, spot.x - (column + 1) * cellMetres), Math.max(row * cellMetres - spot.z, 0, spot.z - (row + 1) * cellMetres));
    let nearest: Cell | null = null;
    let nearestMetres = Infinity;
    for (const cell of this.cells) {
      if (cell.isFixed) continue;
      const metres = metresAway(cell);
      const withinMetres = cell.hasWater ? Math.max(fineWithinMetres, waterWithinMetres) : fineWithinMetres;
      if (cell.fine && metres > withinMetres + cellMetres / 2) {
        this.group.remove(cell.fine);
        for (const part of cell.fine.children) (part as THREE.Mesh).geometry.dispose();
        cell.fine = null;
        cell.block.hasChanged = true;
      }
      if (cell.fine || cell.isUnderWay || metres > withinMetres || metres >= nearestMetres) continue;
      nearest = cell;
      nearestMetres = metres;
    }
    // One after the other, the nearest first; behind the loading screen each frame begins one.
    const isBuilding = this.cells.some(({ isUnderWay }) => isUnderWay);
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
