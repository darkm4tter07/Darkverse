// Works out where traffic stops at signals: OpenStreetMap only marks points of the roads as having one. Those of one
// junction are put together, the ways into it are found, and each gets a stop line and a zebra crossing before it.

import { generationRules } from '../src/config/worldConfig';
import type { SignalApproach, WalkingNetwork } from '../src/schema/mapOutputSchemas';
import { pointsFromFlat, roundToDecimetre } from '../src/world/geometry';
import { compassHeading } from '../src/world/flyoverShape';
import type { WorldPoint } from '../src/world/projection';

const { junctions: rules, drivableRoadKinds } = generationRules;

export interface MarkedPoints {
  /** Point number → the way along the road it is meant for, if the data says so. */
  signals: Map<number, 'forward' | 'backward' | undefined>;
  /** Point numbers with a zebra crossing. */
  crossings: number[];
}

/** One way along a stretch of road. */
interface WayIn {
  from: number;
  to: number;
  halfWidthMetres: number;
  lengthMetres: number;
  isOneWay: boolean;
  /** It runs the way the road is drawn in the data. */
  isForward: boolean;
}

export function findRoadControls(network: Omit<WalkingNetwork, 'signals' | 'zebras'>, { signals, crossings }: MarkedPoints): Pick<WalkingNetwork, 'signals' | 'zebras'> {
  const points = pointsFromFlat(network.points);
  const oneWayLinks = new Set(network.oneWayLinks);
  const flyoverLinks = new Set(network.flyoverLinks);
  const waysInto = points.map((): WayIn[] => []);
  network.linkKinds.forEach((kind, link) => {
    if (!drivableRoadKinds.includes(kind)) return;
    const [from, to] = [network.links[link * 2], network.links[link * 2 + 1]];
    const isOneWay = oneWayLinks.has(link);
    const shared = { halfWidthMetres: network.linkHalfWidths[link], lengthMetres: Math.hypot(points[to].x - points[from].x, points[to].z - points[from].z), isOneWay };
    waysInto[to].push({ from, to, ...shared, isForward: true });
    if (!isOneWay) waysInto[from].push({ from: to, to: from, ...shared, isForward: false });
  });
  const directionOf = ({ from, to, lengthMetres }: WayIn): WorldPoint => ({ x: (points[to].x - points[from].x) / (lengthMetres || 1), z: (points[to].z - points[from].z) / (lengthMetres || 1) });

  /** The road `metres` before the end of a way in, following it backwards as straight as it goes. */
  function spotBefore(wayIn: WayIn, metres: number): { spot: WorldPoint; way: WayIn } {
    let [way, metresLeft] = [wayIn, metres];
    while (metresLeft > way.lengthMetres) {
      const direction = directionOf(way);
      const straightnessOf = (before: WayIn) => directionOf(before).x * direction.x + directionOf(before).z * direction.z;
      const before = waysInto[way.from].filter((each) => each.from !== way.to).sort((one, other) => straightnessOf(other) - straightnessOf(one))[0];
      if (!before) break;
      metresLeft -= way.lengthMetres;
      way = before;
    }
    const direction = directionOf(way);
    const back = Math.min(metresLeft, way.lengthMetres);
    return { spot: { x: points[way.to].x - direction.x * back, z: points[way.to].z - direction.z * back }, way };
  }

  /** From a point on a road to where the road that crosses there begins; 0 if none does. */
  function toCrossingRoadMetres(wayIn: WayIn): number {
    const CROSSES_FROM = Math.sin((30 * Math.PI) / 180);
    const direction = directionOf(wayIn);
    return Math.max(
      0,
      ...waysInto[wayIn.to].map((other) => {
        const otherDirection = directionOf(other);
        const across = Math.abs(direction.x * otherDirection.z - direction.z * otherDirection.x);
        return across < CROSSES_FROM ? 0 : other.halfWidthMetres / across;
      }),
    );
  }

  // Signals close to each other belong to one junction.
  const junctionOf = new Map([...signals.keys()].map((point) => [point, point]));
  const headOf = (point: number): number => (junctionOf.get(point) === point ? point : headOf(junctionOf.get(point)!));
  for (const one of signals.keys()) for (const other of signals.keys()) if (Math.hypot(points[one].x - points[other].x, points[one].z - points[other].z) < rules.togetherMetres) junctionOf.set(headOf(one), headOf(other));

  /** Whether whoever comes this way has already passed another signal of the junction: then they drive on out of it. */
  function comesFromInside(wayIn: WayIn): boolean {
    const junction = headOf(wayIn.to);
    const metresTo = new Map([[wayIn.from, wayIn.lengthMetres]]);
    const waiting = [wayIn.from];
    while (waiting.length > 0) {
      const point = waiting.pop()!;
      if (point !== wayIn.to && signals.has(point) && headOf(point) === junction) return true;
      for (const before of waysInto[point]) {
        const metres = metresTo.get(point)! + before.lengthMetres;
        if (before.from === wayIn.to || metres > rules.togetherMetres || metres >= (metresTo.get(before.from) ?? Infinity)) continue;
        metresTo.set(before.from, metres);
        waiting.push(before.from);
      }
    }
    return false;
  }

  const zebras: number[] = [];
  const addZebra = (spot: WorldPoint, { halfWidthMetres }: WayIn, headingDegrees: number) => zebras.push(roundToDecimetre(spot.x), roundToDecimetre(spot.z), Math.round(headingDegrees), roundToDecimetre(halfWidthMetres));
  const headingOf = (way: WayIn) => (compassHeading(directionOf(way)) + 360) % 360;

  const approachesByJunction = new Map<number, SignalApproach[]>();
  for (const [point, onlyWay] of signals) {
    for (const wayIn of waysInto[point]) {
      if ((onlyWay && (onlyWay === 'forward') !== wayIn.isForward) || comesFromInside(wayIn)) continue;
      const zebraEndsMetres = toCrossingRoadMetres(wayIn) + rules.zebraBeyondCrossingRoadMetres;
      const stopShortMetres = zebraEndsMetres + rules.zebraDepthMetres + rules.stopLineBeforeZebraMetres;
      const { spot, way } = spotBefore(wayIn, stopShortMetres);
      const zebra = spotBefore(wayIn, zebraEndsMetres + rules.zebraDepthMetres / 2);
      addZebra(zebra.spot, zebra.way, headingOf(zebra.way));
      const approach: SignalApproach = {
        from: wayIn.from,
        to: point,
        stopShortMetres: roundToDecimetre(stopShortMetres),
        phase: 0,
        x: roundToDecimetre(spot.x),
        z: roundToDecimetre(spot.z),
        headingDegrees: Math.round(headingOf(way)),
        halfWidthMetres: roundToDecimetre(way.halfWidthMetres),
        isOneWay: way.isOneWay,
      };
      approachesByJunction.set(headOf(point), [...(approachesByJunction.get(headOf(point)) ?? []), approach]);
    }
  }
  // The widest road and what comes the other way on it have green together; what crosses it has green while they wait.
  for (const approaches of approachesByJunction.values()) {
    const widest = approaches.reduce((best, approach) => (approach.halfWidthMetres > best.halfWidthMetres ? approach : best));
    for (const approach of approaches) {
      const across = Math.abs(Math.sin(((approach.headingDegrees - widest.headingDegrees) * Math.PI) / 180));
      if (across > Math.SQRT1_2) approach.phase = 1;
    }
  }

  // A crossing at a signal has its zebra already.
  for (const point of crossings) {
    const wayIn = waysInto[point][0];
    if (!wayIn || [...signals.keys()].some((signal) => Math.hypot(points[signal].x - points[point].x, points[signal].z - points[point].z) < rules.togetherMetres)) continue;
    if (toCrossingRoadMetres(wayIn) === 0) addZebra(points[point], wayIn, headingOf(wayIn));
  }
  const isOnFlyover = (approach: SignalApproach) => network.linkKinds.some((_, link) => flyoverLinks.has(link) && network.links[link * 2 + 1] === approach.to && network.links[link * 2] === approach.from);
  return { signals: [...approachesByJunction.values()].map((approaches) => ({ approaches: approaches.filter((approach) => !isOnFlyover(approach)) })).filter(({ approaches }) => approaches.length > 0), zebras };
}
