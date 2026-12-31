// Follows a line that is made of many pieces (the metro's viaduct) both ways from a spot on it: a station lies along its
// tracks, and they are not always straight. Used by the map builder and by the game.

import { nearestPointOnSegment } from './geometry';
import type { WorldPoint } from './projection';
import { directionOfHeading } from './viewAngles';

/** From point to point on the way, and how far beside the way straight on the line may go in one step. Not game decisions. */
const STEP_METRES = 4;
const BESIDE_AT_MOST_METRES = 1.5;
/** The way straight on is taken over so many steps, or every little bend would be carried on. */
const STEPS_LOOKED_BACK = 5;

export interface PlaceOnLine extends WorldPoint {
  /** One long: the way the line runs there. */
  along: WorldPoint;
}

export class LineThrough {
  private readonly points: WorldPoint[];
  private readonly middle: number;

  /** `lines`: those near the spot. Where they end the line goes on straight. */
  constructor(lines: WorldPoint[][], spot: WorldPoint, headingDegrees: number, private readonly reachMetres: number) {
    const near = lines.flatMap((line) =>
      line.slice(1).flatMap((end, index) => {
        const nearest = nearestPointOnSegment(spot.x, spot.z, line[index], end);
        return Math.hypot(nearest.x - spot.x, nearest.z - spot.z) < reachMetres + STEP_METRES * 2 ? [[line[index], end] as const] : [];
      }),
    );
    const walk = (direction: WorldPoint): WorldPoint[] => {
      const walked = [spot];
      let ahead = direction;
      for (let step = 0; step * STEP_METRES < reachMetres + STEP_METRES; step++) {
        const from = walked.at(-1)!;
        const straightOn = { x: from.x + ahead.x * STEP_METRES, z: from.z + ahead.z * STEP_METRES };
        let [next, besideMetres] = [straightOn, BESIDE_AT_MOST_METRES];
        for (const [start, end] of near) {
          const nearest = nearestPointOnSegment(straightOn.x, straightOn.z, start, end);
          const metres = Math.hypot(nearest.x - straightOn.x, nearest.z - straightOn.z);
          if (metres < besideMetres) [next, besideMetres] = [nearest, metres];
        }
        walked.push(next);
        const before = walked[Math.max(0, walked.length - 1 - STEPS_LOOKED_BACK)];
        const metres = Math.hypot(next.x - before.x, next.z - before.z) || 1;
        // The first steps from the spot know the way only from its heading.
        if (walked.length > 2) ahead = { x: (next.x - before.x) / metres, z: (next.z - before.z) / metres };
      }
      return walked.slice(1);
    };
    const forwards = directionOfHeading(headingDegrees);
    const behind = walk({ x: -forwards.x, z: -forwards.z }).reverse();
    this.points = [...behind, spot, ...walk(forwards)];
    this.middle = behind.length;
  }

  at(alongMetres: number): PlaceOnLine {
    const place = this.middle + alongMetres / STEP_METRES;
    const pointAt = (index: number): WorldPoint => {
      const from = Math.min(this.points.length - 2, Math.max(0, Math.floor(index)));
      const [here, next] = [this.points[from], this.points[from + 1]];
      return { x: here.x + (next.x - here.x) * (index - from), z: here.z + (next.z - here.z) * (index - from) };
    };
    const [behind, ahead] = [pointAt(place - 1), pointAt(place + 1)];
    const metres = Math.hypot(ahead.x - behind.x, ahead.z - behind.z) || 1;
    return { ...pointAt(place), along: { x: (ahead.x - behind.x) / metres, z: (ahead.z - behind.z) / metres } };
  }

  /** From one end of it straight to the other. */
  get chord(): WorldPoint {
    const [start, end] = [this.at(-this.reachMetres), this.at(this.reachMetres)];
    const metres = Math.hypot(end.x - start.x, end.z - start.z) || 1;
    return { x: (end.x - start.x) / metres, z: (end.z - start.z) / metres };
  }
}
