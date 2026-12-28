import type { WorldPoint } from '../src/world/projection';

/**
 * Walks along one side of a road segment, cutting it into plots. Each plot goes
 * as deep as the free land allows (up to a random limit), so the backs of houses
 * from two neighbouring galis meet in the middle of the block, like they do here.
 */
export function walkAlong(line: WorldPoint[], firstStop: number, nextGap: () => number, visit: (point: WorldPoint, direction: WorldPoint, distanceAlong: number, totalLength: number) => void): void {
  const segmentLengths = line.slice(0, -1).map((point, index) => Math.hypot(line[index + 1].x - point.x, line[index + 1].z - point.z));
  const totalLength = segmentLengths.reduce((sum, length) => sum + length, 0);
  let stop = firstStop;
  let segmentIndex = 0;
  let segmentStart = 0;
  while (stop < totalLength && segmentIndex < segmentLengths.length) {
    if (stop > segmentStart + segmentLengths[segmentIndex]) {
      segmentStart += segmentLengths[segmentIndex];
      segmentIndex++;
      continue;
    }
    const length = segmentLengths[segmentIndex];
    if (length > 0) {
      const start = line[segmentIndex];
      const end = line[segmentIndex + 1];
      const direction = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
      const along = stop - segmentStart;
      visit({ x: start.x + direction.x * along, z: start.z + direction.z * along }, direction, stop, totalLength);
    }
    stop += nextGap();
  }
}
