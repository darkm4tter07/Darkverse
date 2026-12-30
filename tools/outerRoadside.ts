// What stands on and beside the bigger roads of the outer city: the kerb with its plants and lamps between two
// carriageways, and where OpenStreetMap has them bus stops, petrol pumps and speed breakers; and before the signals
// boards that say which road goes where. The rules are in data/config/generation-rules.json → outerArea → roadside.

import { generationRules } from '../src/config/worldConfig';
import type { WalkingNetwork } from '../src/schema/mapOutputSchemas';
import { distanceToSegment, nearestPointOnSegment, rectangle } from '../src/world/geometry';
import { compassHeading } from '../src/world/flyoverShape';
import type { WorldPoint } from '../src/world/projection';
import { directionOfHeading } from '../src/world/viewAngles';
import type { DrivenRoad } from './outerTraffic';
import { RoadSegments, type RoadSegment } from './roadSegments';
import { walkAlong } from './walkAlong';

const { roadside: rules } = generationRules.outerArea;
const { dividers: dividerRules } = generationRules.roadDetails;

export interface NamedRoad extends DrivenRoad {
  name: string | null;
}
export interface PlacedThing extends WorldPoint {
  kind: string;
  headingDegrees: number;
}
export interface Kerb extends WorldPoint {
  headingDegrees: number;
  lengthMetres: number;
  widthMetres: number;
}
export interface Board extends WorldPoint {
  lines: string[];
  headingDegrees: number;
}

/** Left of the way `direction` goes, or right with a negative number of metres. */
const beside = (spot: WorldPoint, direction: WorldPoint, leftMetres: number): WorldPoint => ({ x: spot.x + direction.z * leftMetres, z: spot.z - direction.x * leftMetres });
const further = (spot: WorldPoint, direction: WorldPoint, metres: number): WorldPoint => ({ x: spot.x + direction.x * metres, z: spot.z + direction.z * metres });
const headingOf = (direction: WorldPoint) => Math.round(compassHeading(direction) + 360) % 360;
function directionOf({ start, end }: Pick<RoadSegment, 'start' | 'end'>): WorldPoint {
  const metres = Math.hypot(end.x - start.x, end.z - start.z) || 1;
  return { x: (end.x - start.x) / metres, z: (end.z - start.z) / metres };
}

export class OuterRoadside {
  /** The bigger roads where they lie on the ground; each is known by its number in `roads`. */
  private readonly onGround = new RoadSegments();
  private readonly carriageways = new RoadSegments();

  constructor(
    private readonly roads: NamedRoad[],
    /** Every road on the ground, small ones too. */
    private readonly allRoads: RoadSegments,
    private readonly isOuter: (spot: WorldPoint) => boolean,
    private readonly isRaised: (heightMetres: number) => boolean,
    private readonly isUnderOrOnFlyover: (spot: WorldPoint) => boolean,
  ) {
    roads.forEach((road, number) => {
      road.line.slice(0, -1).forEach((start, index) => {
        if (isRaised(Math.max(road.heights[index], road.heights[index + 1]))) return;
        this.onGround.addRoad(number, [start, road.line[index + 1]], road.widthMetres / 2 + rules.reachMetres);
        if (road.isOneWay && road.kind === 'main') this.carriageways.addRoad(number, [start, road.line[index + 1]], dividerRules.furthestApartMetres);
      });
    });
  }

  /** The kerbs down the middle between two carriageways, and their lamps. The bushes on them are the game's (src/world/outerChunk.ts). */
  dividers(): { kerbs: Kerb[]; things: PlacedThing[] } {
    const OPPOSITE_FROM = Math.cos((20 * Math.PI) / 180);
    const { pieceMetres, narrowestGapMetres, lamps } = rules.dividers;
    const kerbs: Kerb[] = [];
    const things: PlacedThing[] = [];
    this.roads.forEach((road, number) => {
      if (!road.isOneWay || road.kind !== 'main') return;
      let metresSinceLamp = lamps.everyMetres / 2;
      walkAlong(road.line, pieceMetres / 2, () => pieceMetres, (point, direction) => {
        const here = this.carriageways.near(point);
        if (!here.some(({ wayId, start, end }) => wayId === number && distanceToSegment(point.x, point.z, start, end) < 0.5)) return;
        // Who drives on the left has the divider, and those who come the other way, on the right.
        let [nearest, apartMetres]: [RoadSegment | null, number] = [null, dividerRules.furthestApartMetres];
        for (const other of here) {
          const way = directionOf(other);
          if (other.wayId === number || way.x * direction.x + way.z * direction.z > -OPPOSITE_FROM) continue;
          const { x, z } = nearestPointOnSegment(point.x, point.z, other.start, other.end);
          const isOnTheRight = (x - point.x) * -direction.z + (z - point.z) * direction.x > 0;
          const metres = Math.hypot(x - point.x, z - point.z);
          if (isOnTheRight && metres < apartMetres) [nearest, apartMetres] = [other, metres];
        }
        // Each divider is found from both sides; one is enough.
        if (!nearest || nearest.wayId < number) return;
        const gapMetres = apartMetres - road.widthMetres / 2 - this.roads[nearest.wayId].widthMetres / 2;
        if (gapMetres < narrowestGapMetres) return;
        const middle = beside(point, direction, -(road.widthMetres + gapMetres) / 2);
        const ends = [-1, 1].map((end) => further(middle, direction, (pieceMetres / 2) * end));
        if ([middle, ...ends].some((spot) => !this.isOuter(spot) || this.isCrossedAt(spot, direction) || this.isUnderOrOnFlyover(spot))) return;
        const widthMetres = Math.max(dividerRules.kerbWidthMetres.min, Math.min(dividerRules.kerbWidthMetres.max, gapMetres));
        kerbs.push({ ...middle, headingDegrees: headingOf(direction), lengthMetres: pieceMetres, widthMetres });
        metresSinceLamp += pieceMetres;
        if (metresSinceLamp < lamps.everyMetres) return;
        metresSinceLamp = 0;
        things.push({ kind: lamps.kind, ...middle, headingDegrees: (headingOf(direction) + 90) % 360 });
      });
    });
    return { kerbs, things };
  }

  /** Whether a road goes through the divider here; the two carriageways themselves, and what they go on as, run along it. */
  private isCrossedAt(spot: WorldPoint, along: WorldPoint): boolean {
    const CROSSES_FROM = Math.sin((25 * Math.PI) / 180);
    return this.allRoads.near(spot).some((road) => {
      const way = directionOf(road);
      const crosses = Math.abs(way.x * along.z - way.z * along.x) > CROSSES_FROM;
      return distanceToSegment(spot.x, spot.z, road.start, road.end) < road.halfWidth + (crosses ? dividerRules.openBeyondCrossingMetres : 0);
    });
  }

  /** The nearest spot in the middle of a bigger road, and the way that road goes there. */
  private nearestRoad(spot: WorldPoint, withinMetres: number): { middle: WorldPoint; direction: WorldPoint; road: NamedRoad } | null {
    let nearestMetres = withinMetres;
    let nearest: { middle: WorldPoint; direction: WorldPoint; road: NamedRoad } | null = null;
    for (const segment of this.onGround.near(spot)) {
      const middle = nearestPointOnSegment(spot.x, spot.z, segment.start, segment.end);
      const metres = Math.hypot(middle.x - spot.x, middle.z - spot.z);
      if (metres < nearestMetres) [nearestMetres, nearest] = [metres, { middle, direction: directionOf(segment), road: this.roads[segment.wayId] }];
    }
    return nearest;
  }

  /** A spot this far past the edge of the nearest road, on the side the data has it, and the heading at which the road lies to its right. */
  private spotBesideRoad(spot: WorldPoint, pastEdgeMetres: number): { spot: WorldPoint; headingDegrees: number; direction: WorldPoint } | null {
    const nearest = this.nearestRoad(spot, rules.reachMetres);
    if (!nearest) return null;
    const { middle, direction, road } = nearest;
    const isOnTheRight = (spot.x - middle.x) * -direction.z + (spot.z - middle.z) * direction.x > rules.onRoadWithinMetres;
    // Marked on the road itself it belongs to the left, where the traffic drives.
    const drivenWay = isOnTheRight ? { x: -direction.x, z: -direction.z } : direction;
    return { spot: beside(middle, drivenWay, road.widthMetres / 2 + pastEdgeMetres), headingDegrees: headingOf(drivenWay), direction: drivenWay };
  }

  private isFree(outline: WorldPoint[]): boolean {
    return outline.every((spot) => this.isOuter(spot) && !this.isUnderOrOnFlyover(spot) && !this.allRoads.near(spot).some(({ start, end, halfWidth }) => distanceToSegment(spot.x, spot.z, start, end) < halfWidth));
  }

  busStops(marked: WorldPoint[], isBuiltOn: (spot: WorldPoint) => boolean): { stops: PlacedThing[]; madeUp: number } {
    const { kind, pastRoadEdgeMetres, lengthMetres, depthMetres, slidesAtMostMetres, slideStepMetres, madeUpOnKinds, madeUpEveryMetres, madeUpApartMetres } = rules.busStops;
    const stops: PlacedThing[] = [];
    const isNearStop = (spot: WorldPoint, metres: number) => stops.some((stop) => Math.hypot(stop.x - spot.x, stop.z - spot.z) < metres);
    const addAt = (mark: WorldPoint) => {
      const wanted = this.spotBesideRoad(mark, pastRoadEdgeMetres);
      if (!wanted) return;
      for (let slide = 0; slide <= slidesAtMostMetres; slide += slideStepMetres) {
        for (const metres of slide === 0 ? [0] : [slide, -slide]) {
          // Looked up again there: the road may bend.
          const place = metres === 0 ? wanted : this.spotBesideRoad(further(wanted.spot, wanted.direction, metres), pastRoadEdgeMetres);
          if (!place || place.direction.x * wanted.direction.x + place.direction.z * wanted.direction.z < 0) continue;
          const outline = rectangle(place.spot, place.headingDegrees, lengthMetres, depthMetres);
          if (isNearStop(place.spot, lengthMetres * 2) || !this.isFree(outline) || [place.spot, ...outline].some(isBuiltOn)) continue;
          stops.push({ kind, ...place.spot, headingDegrees: place.headingDegrees });
          return;
        }
      }
    };
    marked.forEach(addAt);
    const markedCount = stops.length;
    for (const { line, kind: roadKind, widthMetres, isOneWay } of this.roads) {
      if (!madeUpOnKinds.includes(roadKind)) continue;
      walkAlong(line, madeUpEveryMetres / 2, () => madeUpEveryMetres, (point, direction) => {
        // On both sides of a road that is driven both ways, but not at the same spot: nobody builds two shelters face to face.
        for (const side of isOneWay ? [1] : [1, -1]) {
          const mark = beside(point, direction, side * (widthMetres / 2 + pastRoadEdgeMetres));
          if (!isNearStop(mark, madeUpApartMetres)) addAt(mark);
        }
      });
    }
    return { stops, madeUp: stops.length - markedCount };
  }

  /** `forecourt`: the ground a petrol pump takes up, which no house may stand on. */
  petrolPumps(marked: WorldPoint[]): Array<{ things: PlacedThing[]; forecourt: WorldPoint[]; along: [WorldPoint, WorldPoint] }> {
    const { lengthMetres, depthMetres, things } = rules.petrolPumps;
    return marked.flatMap((mark) => {
      const place = this.spotBesideRoad(mark, depthMetres / 2);
      if (!place) return [];
      // A little smaller than it is: its front edge touches the road.
      const forecourt = rectangle(place.spot, place.headingDegrees, lengthMetres, depthMetres);
      if (!this.isFree(rectangle(place.spot, place.headingDegrees, lengthMetres - 1, depthMetres - 1))) return [];
      return [
        {
          forecourt,
          along: [further(place.spot, place.direction, -lengthMetres / 2), further(place.spot, place.direction, lengthMetres / 2)] as [WorldPoint, WorldPoint],
          things: things.map(({ kind, aheadMetres, leftMetres, turnDegrees }) => ({ kind, ...beside(further(place.spot, place.direction, aheadMetres), place.direction, leftMetres), headingDegrees: (place.headingDegrees + turnDegrees) % 360 })),
        },
      ];
    });
  }

  /** Breakers that lie on a bigger road: [spot, heading of the road, its width]. */
  speedBreakers(marked: WorldPoint[]): Array<WorldPoint & { headingDegrees: number; lengthMetres: number }> {
    return marked.flatMap((mark) => {
      const nearest = this.nearestRoad(mark, rules.onRoadWithinMetres);
      return nearest && this.isOuter(mark) ? [{ ...nearest.middle, headingDegrees: headingOf(nearest.direction), lengthMetres: nearest.road.widthMetres }] : [];
    });
  }

  /** Before the signals of the big roads: where the roads that go on from there lead. */
  directionBoards(signals: WalkingNetwork['signals']): { boards: Board[]; posts: PlacedThing[] } {
    const { beforeSignalMetres, fromHalfWidthMetres, postKind, pastRoadEdgeMetres, boardOverRoadMetres, looksRoundMetres, straightWithinDegrees, arrows } = rules.directionBoards;
    const boards: Board[] = [];
    const posts: PlacedThing[] = [];
    for (const { approaches } of signals) {
      for (const approach of approaches) {
        if (approach.halfWidthMetres < fromHalfWidthMetres) continue;
        const drivenWay = directionOfHeading(approach.headingDegrees);
        const place = this.nearestRoad(further(approach, drivenWay, -beforeSignalMetres), approach.halfWidthMetres);
        if (!place) continue;
        const direction = place.direction.x * drivenWay.x + place.direction.z * drivenWay.z < 0 ? { x: -place.direction.x, z: -place.direction.z } : place.direction;
        const names = this.roadsOnwardFrom(further(approach, drivenWay, approach.stopShortMetres), drivenWay, looksRoundMetres, straightWithinDegrees);
        const lines = (['ahead', 'left', 'right'] as const).flatMap((side) => (names[side] ? [`${arrows[side]}  ${names[side]}`] : []));
        const foot = beside(place.middle, direction, place.road.widthMetres / 2 + pastRoadEdgeMetres);
        // Nobody puts up a board that only says the road goes on.
        if ((!names.left && !names.right) || !this.isFree([foot])) continue;
        const headingDegrees = headingOf(direction);
        posts.push({ kind: postKind, ...foot, headingDegrees: (headingDegrees + 90) % 360 });
        // A little before its post, seen from the driver, or the arms would run through the writing.
        boards.push({ lines, ...further(beside(foot, direction, -boardOverRoadMetres), direction, -rules.directionBoards.boardBeforePostMetres), headingDegrees: (headingDegrees + 180) % 360 });
      }
    }
    return { boards, posts };
  }

  /** The names of the roads that lead away from a junction, by the side they leave it on for who comes `drivenWay`. */
  private roadsOnwardFrom(junction: WorldPoint, drivenWay: WorldPoint, looksRoundMetres: number, straightWithinDegrees: number): Partial<Record<'ahead' | 'left' | 'right', string>> {
    const names: Partial<Record<'ahead' | 'left' | 'right', string>> = {};
    for (const { name, line, heights, kind, isOneWay } of this.roads) {
      if (!name || kind !== 'main') continue;
      // Where the road passes the junction, and where it is some way on.
      line.forEach((point, index) => {
        const next = line[index + 1];
        // From the ground nobody turns onto a flyover that passes over the junction.
        if (!next || this.isRaised(Math.max(heights[index], heights[index + 1]))) return;
        const metresFrom = (spot: WorldPoint) => Math.hypot(spot.x - junction.x, spot.z - junction.z);
        for (const [here, there] of isOneWay ? [[point, next]] : [[point, next], [next, point]]) {
          if (metresFrom(there) > looksRoundMetres * 2 || metresFrom(there) < looksRoundMetres || metresFrom(here) >= metresFrom(there)) continue;
          const away = { x: (there.x - junction.x) / metresFrom(there), z: (there.z - junction.z) / metresFrom(there) };
          const goes = directionOf({ start: here, end: there });
          // It has to lead away from the junction, not just pass it by.
          if (goes.x * away.x + goes.z * away.z < Math.SQRT1_2) continue;
          const turnDegrees = (Math.atan2(drivenWay.x * away.z - drivenWay.z * away.x, drivenWay.x * away.x + drivenWay.z * away.z) * 180) / Math.PI;
          if (Math.abs(turnDegrees) > 180 - straightWithinDegrees) continue;
          names[Math.abs(turnDegrees) < straightWithinDegrees ? 'ahead' : turnDegrees > 0 ? 'right' : 'left'] ??= name;
        }
      });
    }
    return names;
  }
}
