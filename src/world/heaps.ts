// The heaps of rubble and garbage, the stone slabs and the broken bricks lying about: how high each is at every spot.
// The map only says where each bit of litter lies (chunks → streetMess, manifest.json → groundLitter and nala); which
// kinds are hard, and from what height on they stop people, is in data/config/street-styles.json → nala → litter → solid.

import { streetStyles } from '../config/worldConfig';
import { outlineAround } from './geometry';
import { litterShapes } from './nalaMeshes';
import type { WorldPoint } from './projection';

const { kinds, solid } = streetStyles.nala.litter;

export interface Heap extends WorldPoint {
  /** Its edge on the ground, all the way round. */
  outline: WorldPoint[];
  /** Its highest point above what it lies on. */
  heightMetres: number;
  /** How high it is at a spot; 0 beside it. */
  heightAt(spot: WorldPoint): number;
}

type ShapeCorner = [x: number, y: number, z: number];

/** A shape a metre across, taken from what is drawn, so nothing sinks into a heap that bulges out further than its size says. */
function measured(shape: keyof typeof litterShapes) {
  const geometry = litterShapes[shape];
  const position = geometry.getAttribute('position');
  const corners = Array.from({ length: position.count }, (_, corner): ShapeCorner => [position.getX(corner), position.getY(corner), position.getZ(corner)]);
  const aboveGround = corners.filter(([, y]) => y >= 0).map(([x, , z]) => ({ x, z }));
  const cornerOrder = geometry.index ? Array.from(geometry.index.array) : corners.map((_, corner) => corner);
  const triangles = Array.from({ length: cornerOrder.length / 3 }, (_, triangle) => cornerOrder.slice(triangle * 3, triangle * 3 + 3).map((corner) => corners[corner]));
  return { outline: outlineAround(aboveGround), top: Math.max(...corners.map(([, y]) => y)), triangles };
}

/** The highest point of a measured shape straight above a spot, 0 where there is nothing of it. */
function topAbove(x: number, z: number, triangles: ShapeCorner[][]): number {
  let highest = 0;
  for (const [first, second, third] of triangles) {
    const area = (second[0] - first[0]) * (third[2] - first[2]) - (third[0] - first[0]) * (second[2] - first[2]);
    if (area === 0) continue;
    // How much of the second and the third corner there is in this spot; all three shares are positive inside the triangle.
    const secondShare = ((x - first[0]) * (third[2] - first[2]) - (third[0] - first[0]) * (z - first[2])) / area;
    const thirdShare = ((second[0] - first[0]) * (z - first[2]) - (x - first[0]) * (second[2] - first[2])) / area;
    if (secondShare < 0 || thirdShare < 0 || secondShare + thirdShare > 1) continue;
    highest = Math.max(highest, first[1] + secondShare * (second[1] - first[1]) + thirdShare * (third[1] - first[1]));
  }
  return highest;
}

const hardKinds = solid.kinds.map((kind) => ({ kind, heightShareOfSize: kinds[kind].heightShareOfSize, shape: measured(kinds[kind].shape) }));

/** Everything hard among some litter, however low. `litter` is a flat [x, z, sizeMetres, turnDegrees, ...] list for each kind. */
export function heapsAmong(litter: Record<string, number[]>): Heap[] {
  const heaps: Heap[] = [];
  for (const { kind, heightShareOfSize, shape } of hardKinds) {
    const spots = litter[kind] ?? [];
    for (let index = 0; index < spots.length; index += 4) {
      const [x, z, sizeMetres, turnDegrees] = spots.slice(index, index + 4);
      // Turned the way nalaMeshes.ts turns what it draws.
      const turn = (turnDegrees * Math.PI) / 180;
      const [sine, cosine] = [Math.sin(turn), Math.cos(turn)];
      const heightOfOne = sizeMetres * heightShareOfSize;
      heaps.push({
        x,
        z,
        outline: shape.outline.map((corner) => ({ x: x + sizeMetres * (corner.x * cosine + corner.z * sine), z: z + sizeMetres * (corner.z * cosine - corner.x * sine) })),
        heightMetres: shape.top * heightOfOne,
        heightAt(spot) {
          const [eastwards, southwards] = [(spot.x - x) / sizeMetres, (spot.z - z) / sizeMetres];
          return heightOfOne * topAbove(eastwards * cosine - southwards * sine, eastwards * sine + southwards * cosine, shape.triangles);
        },
      });
    }
  }
  return heaps;
}

/** Too tall to step onto: people have to walk around it. */
export const stopsFeet = (heap: Heap) => heap.heightMetres >= solid.fromHeightMetres;
