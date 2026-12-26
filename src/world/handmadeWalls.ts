// Which walls of a house were put in by hand, and what of them feet and wheels meet. Draws nothing (handmadeFronts.ts
// does), so that the collisions can use it too.

import { buildingStyles } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import type { EntranceBlock } from './entrances';
import { flatBlocksOf } from './entrances';
import type { GroundHeight } from './raisedGround';
import { cornersOf, frontWallFrame, type WallFrame } from './surfaceCollector';

export interface HandmadeWall {
  frame: WallFrame;
  front: NonNullable<Building['handmadeFronts']>[number];
}

export const floorHeightOf = (building: Building): number => building.floorHeightMetres ?? buildingStyles.floorHeightMetres;

export function handmadeWallsOf(building: Building): HandmadeWall[] {
  return (building.handmadeFronts ?? []).flatMap((front) => {
    const frame = frontWallFrame(cornersOf(building.footprint), front.edge);
    return frame ? [{ frame, front }] : [];
  });
}

/** The street in front of the middle of the house's front, from which all its heights are measured. */
export function streetHeightAt(building: Building, groundHeightAt: GroundHeight): number {
  const middle = frontWallFrame(cornersOf(building.footprint), building.frontEdge!)!;
  const spot = middle.pointAt(middle.length / 2, 0);
  return groundHeightAt(spot.x, spot.y);
}

/** What one can walk up on in front of such a wall, and wheels bump against. */
export function solidBlocksOf({ front }: HandmadeWall): Array<Omit<EntranceBlock, 'isRamp'>> {
  const solid = front.blocks.filter((block) => block.isSolid).map(({ along, out, up }) => ({ along, out, topMetres: up[1], isRamp: false }));
  const ramps = front.ramps.map(({ along, out, up }) => ({ along, out, topMetres: up[1], isRamp: true }));
  return flatBlocksOf([...solid, ...ramps]);
}
