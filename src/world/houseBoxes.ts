import { pointsFromFlat } from './geometry';
import type { WorldPoint } from './projection';

/** The smallest box round a house that lies along its longest wall: what the house looks like from far away. */
export function boxAlongLongestWall(footprint: number[]): { middle: WorldPoint; lengthMetres: number; widthMetres: number; headingDegrees: number } {
  const corners = pointsFromFlat(footprint);
  let along = { x: 1, z: 0 };
  let longestMetres = 0;
  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    const metres = Math.hypot(next.x - corner.x, next.z - corner.z);
    if (metres > longestMetres) [longestMetres, along] = [metres, { x: (next.x - corner.x) / metres, z: (next.z - corner.z) / metres }];
  });
  const alongMetres = corners.map(({ x, z }) => x * along.x + z * along.z);
  const acrossMetres = corners.map(({ x, z }) => -x * along.z + z * along.x);
  const [first, last, left, right] = [Math.min(...alongMetres), Math.max(...alongMetres), Math.min(...acrossMetres), Math.max(...acrossMetres)];
  const [middleAlong, middleAcross] = [(first + last) / 2, (left + right) / 2];
  return {
    middle: { x: along.x * middleAlong - along.z * middleAcross, z: along.z * middleAlong + along.x * middleAcross },
    lengthMetres: last - first,
    widthMetres: right - left,
    headingDegrees: ((Math.atan2(along.x, -along.z) * 180) / Math.PI + 360) % 360,
  };
}
