// Which shops along a house front are open: shared by the drawing (shopfronts.ts) and the map
// builder, which puts the shopkeepers inside them.

import { buildingStyles } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { isInsidePolygon, pointsFromFlat } from './geometry';
import { SeededRandom } from './seededRandom';
import { baysAcross, cornersOf, frontWallFrame, type WallFrame } from './surfaceCollector';

const { bayWidthMetres, shopGroundFloor } = buildingStyles;
const { inside, openShare, shutter } = shopGroundFloor;

export interface ShopBays {
  frame: WallFrame;
  /** A shop on a real wall is this many times as wide as in the picture. */
  stretch: number;
  /** For each shop from left to right: is it a real room, open in the daytime? */
  isOpen: boolean[];
}

/** The shops on the front of a house; null when it has none. */
export function shopBaysOf(building: Pick<Building, 'id' | 'footprint' | 'frontEdge' | 'shopFront'>): ShopBays | null {
  if (!building.shopFront || building.frontEdge === null) return null;
  const frame = frontWallFrame(cornersOf(building.footprint), building.frontEdge);
  if (!frame) return null;
  const outline = pointsFromFlat(building.footprint);
  const bayCount = Math.max(1, baysAcross(frame.length));
  const stretch = frame.length / (bayCount * bayWidthMetres);
  const isOpen = Array.from({ length: bayCount }, (_, bay) => {
    // A house with a notch beside its front has no room behind some of its shops: the back of the shop would stick out.
    const hasRoomBehind = [shutter.sideGapMetres, bayWidthMetres - shutter.sideGapMetres].every((inBay) => {
      const corner = frame.pointAt((bay * bayWidthMetres + inBay) * stretch, inside.depthMetres);
      return isInsidePolygon(corner.x, corner.y, outline);
    });
    // Seeded by building and shop, so the same shops are open on every visit.
    const opens = new SeededRandom(`shop-open:${building.id}:${bay}`).next() < openShare;
    return opens && frame.depth >= inside.needsBuildingDepthMetres && hasRoomBehind;
  });
  return { frame, stretch, isOpen };
}
