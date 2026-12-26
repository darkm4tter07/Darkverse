// The heaps of rubble and garbage and the stone slabs that are big enough to be solid. The map only says where
// each bit of litter lies (chunks → streetMess, manifest.json → groundLitter); which kinds stop people and
// vehicles, and from what height on, is in data/config/street-styles.json → nala → litter → solid.

import { streetStyles } from '../config/worldConfig';
import { outlineAround } from './geometry';
import { litterShapes } from './nalaMeshes';
import type { WorldPoint } from './projection';

const { kinds, solid } = streetStyles.nala.litter;

export interface SolidHeap {
  /** Its edge on the ground, all the way round. */
  outline: WorldPoint[];
  heightMetres: number;
}

/** The edge of a shape a metre across, seen from above. Taken from the drawn shape itself, so nobody sinks into a heap that bulges out further than its size says. */
function outlineOfShape(shape: keyof typeof litterShapes): WorldPoint[] {
  const corners = litterShapes[shape].getAttribute('position');
  const aboveGround: WorldPoint[] = [];
  for (let corner = 0; corner < corners.count; corner++) if (corners.getY(corner) >= 0) aboveGround.push({ x: corners.getX(corner), z: corners.getZ(corner) });
  return outlineAround(aboveGround);
}

const solidKinds = solid.kinds.map((kind) => ({ kind, heightShareOfSize: kinds[kind].heightShareOfSize, shapeOutline: outlineOfShape(kinds[kind].shape) }));

/** `litter` is a flat [x, z, sizeMetres, turnDegrees, ...] list for each kind. */
export function solidHeapsAmong(litter: Record<string, number[]>): SolidHeap[] {
  const heaps: SolidHeap[] = [];
  for (const { kind, heightShareOfSize, shapeOutline } of solidKinds) {
    const spots = litter[kind] ?? [];
    for (let index = 0; index < spots.length; index += 4) {
      const [x, z, sizeMetres, turnDegrees] = spots.slice(index, index + 4);
      const heightMetres = sizeMetres * heightShareOfSize;
      // Lower ones are a step, not an obstacle.
      if (heightMetres < solid.fromHeightMetres) continue;
      // Turned the way nalaMeshes.ts turns what it draws.
      const turn = (turnDegrees * Math.PI) / 180;
      const [sine, cosine] = [Math.sin(turn), Math.cos(turn)];
      const outline = shapeOutline.map((corner) => ({ x: x + sizeMetres * (corner.x * cosine + corner.z * sine), z: z + sizeMetres * (corner.z * cosine - corner.x * sine) }));
      heaps.push({ outline, heightMetres });
    }
  }
  return heaps;
}
