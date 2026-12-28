import { generationRules } from '../src/config/worldConfig';
import type { WorldPoint } from '../src/world/projection';
import type { RoadStretch } from './houseOutlines';

export interface RoadSegment extends RoadStretch {
  wayId: number;
}

const ROAD_BUCKET_METRES = 25;

/** Road segments with their half widths, bucketed by area, so "which road is near here?" only checks nearby ones. */
export class RoadSegments {
  private readonly byBucket = new Map<string, RoadSegment[]>();

  addRoad(wayId: number, points: WorldPoint[], halfWidth: number): void {
    // Each segment is filed under every bucket within reach of it, so one lookup finds it.
    const reach = halfWidth + generationRules.buildings.frontWallReachMetres;
    for (let index = 0; index < points.length - 1; index++) {
      const segment = { wayId, start: points[index], end: points[index + 1], halfWidth };
      const firstColumn = Math.floor((Math.min(segment.start.x, segment.end.x) - reach) / ROAD_BUCKET_METRES);
      const lastColumn = Math.floor((Math.max(segment.start.x, segment.end.x) + reach) / ROAD_BUCKET_METRES);
      const firstRow = Math.floor((Math.min(segment.start.z, segment.end.z) - reach) / ROAD_BUCKET_METRES);
      const lastRow = Math.floor((Math.max(segment.start.z, segment.end.z) + reach) / ROAD_BUCKET_METRES);
      for (let column = firstColumn; column <= lastColumn; column++) {
        for (let row = firstRow; row <= lastRow; row++) {
          const key = `${column},${row}`;
          if (!this.byBucket.has(key)) this.byBucket.set(key, []);
          this.byBucket.get(key)!.push(segment);
        }
      }
    }
  }

  near(point: WorldPoint): RoadSegment[] {
    return this.byBucket.get(`${Math.floor(point.x / ROAD_BUCKET_METRES)},${Math.floor(point.z / ROAD_BUCKET_METRES)}`) ?? [];
  }
}
