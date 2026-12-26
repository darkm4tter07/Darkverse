// Gives every gali a name: a number of its own inside its region (data/reality/places.json).

import * as z from 'zod';
import { fillIn } from '../src/config/worldConfig';
import type { realityPlacesSchema } from '../src/schema/realitySchemas';
import type { Region } from '../src/schema/mapOutputSchemas';
import { regionAt } from '../src/world/placeNames';
import type { WorldPoint } from '../src/world/projection';
import { osmWayIdOfStretch } from '../src/world/stretchIds';
import { headingDifference } from '../src/world/viewAngles';

/** One piece of a gali as the map has it; a gali can be made of several, one after the other. */
export interface GaliPiece {
  wayId: number;
  nodes: number[];
  line: WorldPoint[];
}

/** Two pieces that bend less than this where they meet are the same gali. A rule of thumb, not a thing to tune for the game. */
const STRAIGHT_ON_DEGREES = 30;

const headingFrom = (from: WorldPoint, to: WorldPoint) => (Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI;
const metresOf = (line: WorldPoint[]) => line.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - line[index].x, point.z - line[index].z), 0);

/** The point halfway along a line. Not halfway between its ends: a U-shaped gali has both on the same road. */
function halfwayAlong(line: WorldPoint[]): WorldPoint {
  let metresLeft = metresOf(line) / 2;
  for (let index = 1; index < line.length; index++) {
    const [from, to] = [line[index - 1], line[index]];
    const metres = metresOf([from, to]);
    if (metres >= metresLeft && metres > 0) return { x: from.x + ((to.x - from.x) * metresLeft) / metres, z: from.z + ((to.z - from.z) * metresLeft) / metres };
    metresLeft -= metres;
  }
  return line[0];
}

/** Joins pieces that run straight on into each other, unless the owner gave them different numbers. `bordersAt` are the crossings with named roads: a gali ends there. */
function joinStraightOn(pieces: GaliPiece[], bordersAt: Set<number>, realNumberOf: (piece: GaliPiece) => string | undefined): GaliPiece[][] {
  const galiOf = new Map(pieces.map((piece) => [piece, [piece]]));
  const endsAt = new Map<number, Array<{ piece: GaliPiece; headingIn: number }>>();
  for (const piece of pieces) {
    const { nodes, line } = piece;
    if (line.length < 2) continue;
    const ends = [
      { node: nodes[0], headingIn: headingFrom(line[1], line[0]) },
      { node: nodes.at(-1)!, headingIn: headingFrom(line.at(-2)!, line.at(-1)!) },
    ];
    for (const { node, headingIn } of ends) if (!bordersAt.has(node)) endsAt.set(node, [...(endsAt.get(node) ?? []), { piece, headingIn }]);
  }
  for (const ends of endsAt.values()) {
    const pairs = ends.flatMap((one, index) => ends.slice(index + 1).map((other) => ({ one, other, bendDegrees: Math.abs(headingDifference(one.headingIn, other.headingIn + 180)) })));
    const taken = new Set<GaliPiece>();
    for (const { one, other, bendDegrees } of pairs.sort((first, second) => first.bendDegrees - second.bendDegrees)) {
      if (bendDegrees > STRAIGHT_ON_DEGREES || taken.has(one.piece) || taken.has(other.piece)) continue;
      taken.add(one.piece).add(other.piece);
      const [gali, otherGali] = [galiOf.get(one.piece)!, galiOf.get(other.piece)!];
      if (gali === otherGali) continue;
      const realNumbers = new Set([...gali, ...otherGali].map(realNumberOf).filter((number) => number !== undefined));
      if (realNumbers.size > 1) continue;
      gali.push(...otherGali);
      for (const piece of otherGali) galiOf.set(piece, gali);
    }
  }
  return [...new Set(galiOf.values())];
}

/** The name of every gali by way id, and the region it is numbered in: a long one can begin in another. */
export function nameGalis(pieces: GaliPiece[], bordersAt: Set<number>, regions: Region[], places: z.infer<typeof realityPlacesSchema>): Map<number, { name: string; number: string; region: string }> {
  const realNumbers = new Map(places.galis.flatMap(({ number, osmWayIds }) => osmWayIds.map((wayId): [number, string] => [wayId, number])));
  const realNumberOf = ({ wayId }: GaliPiece) => realNumbers.get(wayId) ?? realNumbers.get(osmWayIdOfStretch(wayId));
  const galis = joinStraightOn(pieces, bordersAt, realNumberOf).map((galiPieces) => {
    const longest = galiPieces.reduce((best, piece) => (metresOf(piece.line) > metresOf(best.line) ? piece : best));
    const middle = halfwayAlong(longest.line);
    return {
      galiPieces,
      middle,
      row: Math.round(middle.z / places.galiRowMetres),
      region: regionAt(middle, regions)?.name ?? '',
      realNumber: galiPieces.map(realNumberOf).find((number) => number !== undefined),
    };
  });
  // From north to south, and from west to east within a row.
  galis.sort((one, other) => one.row - other.row || one.middle.x - other.middle.x);
  const taken = new Set(galis.filter(({ realNumber }) => realNumber).map(({ region, realNumber }) => `${region}:${realNumber}`));
  const lastNumberIn = new Map<string, number>();
  const names = new Map<number, { name: string; number: string; region: string }>();
  for (const { galiPieces, region, realNumber } of galis) {
    let number = lastNumberIn.get(region) ?? 0;
    if (!realNumber) {
      do number++;
      while (taken.has(`${region}:${number}`));
      lastNumberIn.set(region, number);
    }
    for (const { wayId } of galiPieces) names.set(wayId, { name: fillIn(places.galiName, { number: realNumber ?? number }), number: realNumber ?? `${number}`, region });
  }
  return names;
}
