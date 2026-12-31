// The metro on its pillars and the trains on the ground. They keep to a timetable worked out beforehand, so a train is where
// it would be by the clock, whether anybody saw it come or not. Numbers: data/config/landmarks.json → trains.

import * as THREE from 'three';
import { colourHex, landmarks } from '../config/worldConfig';
import type { CameraWall } from '../player/followCamera';
import type { TrainPathPacked } from '../schema/outerSchemas';
import { compassHeading } from './flyoverShape';
import { distanceToSegment, pointsFromFlat, rectangle } from './geometry';
import { paintedMaterial, shapeByLight } from './landmarkMeshes';
import { toMetres, unpackLine } from './outerPlaces';
import type { WorldPoint } from './projection';
import { lightCloseWindows, TrainCars, type CloseCar } from './trainCars';

const { kinds, shownWithinMetres, windowGlassColour, windowLightColour, windowBrightness, closeUp } = landmarks.trains;

const windowMaterial = new THREE.MeshLambertMaterial({ color: colourHex(windowGlassColour), emissive: colourHex(windowLightColour), emissiveIntensity: 0 });

/** `litShare` is 0 by day and 1 at night. */
export function lightTrainWindows(litShare: number): void {
  windowMaterial.emissiveIntensity = litShare * windowBrightness;
  lightCloseWindows(litShare * windowBrightness * closeUp.windowBrightnessShare);
}

// How finely the timetable is worked out, and how far a car's wheels are from its middle. Not game decisions.
const STEP_METRES = 5;
const WHEELS_FROM_MIDDLE_METRES = 7.4;
/** Not all lines run at the same beat. */
const NOT_ALL_AT_ONCE_SECONDS = 61;
/** Up from the rails: whoever is in the hall below or in the street is not at the platform. */
const ON_PLATFORM_WITHIN_METRES = 2.5;

interface Path {
  rules: (typeof kinds)[string];
  /** The word for the line's colour, with its colon, or nothing. */
  line: string;
  points: THREE.Vector3[];
  /** How far along it each point is. */
  metres: number[];
  lengthMetres: number;
  halfTrain: number;
  /** When the front of a train is at every STEP_METRES, and how fast; a stop is two entries for one place. */
  timetable: Array<{ seconds: number; metres: number; speed: number }>;
  stops: PathStop[];
}

interface PathStop {
  name: string;
  /** Where the front of a train stands, and when it comes and goes, counted from when it set out. */
  metres: number;
  comesSeconds: number;
  goesSeconds: number;
}

function timetableOf(lengthMetres: number, stops: Array<{ name: string; metres: number }>, { topSpeedKmh, speedsUpMetresPerSecondSquared, stopsForSeconds }: Path['rules']): Pick<Path, 'timetable' | 'stops'> {
  const topSpeed = topSpeedKmh / 3.6;
  const speedAt = (metres: number) => Math.min(topSpeed, ...stops.map((stop) => Math.sqrt(2 * speedsUpMetresPerSecondSquared * Math.abs(stop.metres - metres))));
  const timetable: Path['timetable'] = [{ seconds: 0, metres: 0, speed: speedAt(0) }];
  const timedStops: PathStop[] = [];
  let seconds = 0;
  const places = [...new Set([...Array.from({ length: Math.ceil(lengthMetres / STEP_METRES) }, (_, step) => step * STEP_METRES), ...stops.map(({ metres }) => metres), lengthMetres])].filter((metres) => metres > 0 && metres <= lengthMetres).sort((one, other) => one - other);
  for (const metres of places) {
    const before = timetable.at(-1)!;
    const speed = speedAt(metres);
    seconds += (2 * (metres - before.metres)) / Math.max(0.1, before.speed + speed);
    timetable.push({ seconds, metres, speed });
    const stop = stops.find((other) => other.metres === metres);
    if (!stop) continue;
    timedStops.push({ ...stop, comesSeconds: seconds, goesSeconds: seconds + stopsForSeconds });
    timetable.push({ seconds: (seconds += stopsForSeconds), metres, speed });
  }
  return { timetable, stops: timedStops };
}

/** The last entry of a rising list that is not past `wanted`. */
function placeIn<Entry>(list: Entry[], wanted: number, numberOf: (entry: Entry) => number): number {
  let [low, high] = [0, list.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (numberOf(list[middle]) <= wanted) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** A metro train close by. */
export interface CloseTrain {
  id: string;
  middle: THREE.Vector3;
  /** The middle of each car at the top of the rails, the first one first. */
  cars: THREE.Matrix4[];
  metresPerSecond: number;
  /** While it waits at a platform. */
  stop: { id: string; name: string; sinceSeconds: number; leftSeconds: number; isLast: boolean } | null;
  /** The one it goes to, or null after its last one. */
  nextStop: { name: string; isLast: boolean; inSeconds: number } | null;
  openShare: number;
  /** Which ways its doors open there; whoever knows the platforms says so. */
  doorsOpenTowards: WorldPoint[];
}

/** How far its doors are open. */
function openShareOf(stop: CloseTrain['stop']): number {
  if (!stop) return 0;
  const { shutSeconds, movesSeconds } = closeUp.doors;
  return THREE.MathUtils.clamp(Math.min(stop.sinceSeconds - shutSeconds, stop.leftSeconds - shutSeconds) / movesSeconds, 0, 1);
}

const outlineOf = ({ elements }: THREE.Matrix4) => rectangle({ x: elements[12], z: elements[14] }, compassHeading({ x: elements[0], z: elements[2] }), closeUp.solid.lengthMetres, closeUp.solid.widthMetres);

/** A train that will stop somewhere. */
export interface Arrival {
  towards: string;
  nextStop: string | null;
  /** 0 while it stands there. */
  inSeconds: number;
}

export class Trains {
  /** The metro trains whose cars one can look into. */
  close: CloseTrain[] = [];
  /** The one the player is in, which is never lost sight of. */
  playersTrainId: string | null = null;
  private readonly closeCars = new TrainCars();
  readonly group = new THREE.Group();
  private readonly paths: Path[];
  private readonly meshes = new Map<string, THREE.InstancedMesh[]>();
  private secondsOnTheClock = 0;

  constructor(packed: TrainPathPacked[]) {
    this.group.add(this.closeCars.group);
    this.paths = packed.map(({ kind, line, heights, stops, stopNames }) => {
      const [name, lineColour] = kind.split(':');
      const points = pointsFromFlat(unpackLine(line, { x: 0, z: 0 })).map(({ x, z }, index) => new THREE.Vector3(x, toMetres(heights[index]), z));
      let alongMetres = 0;
      const metres = points.map((point, index) => (alongMetres += index > 0 ? point.distanceTo(points[index - 1]) : 0));
      const rules = kinds[name];
      // The front of the train goes past the middle of the platform by half its length.
      const halfTrain = (Math.max(...rules.trains.map(({ cars }) => cars)) * rules.carEveryMetres) / 2;
      return { rules, line: lineColour ? `:${lineColour}` : '', points, metres, lengthMetres: alongMetres, halfTrain, ...timetableOf(alongMetres, stops.map((stop, number) => ({ name: stopNames[number], metres: stop + halfTrain })).filter(({ metres: stop }) => stop < alongMetres), rules) };
    });
  }

  update(spot: WorldPoint, secondsPassed: number): void {
    this.secondsOnTheClock += secondsPassed;
    const cars = new Map<string, THREE.Matrix4[]>();
    const closeBefore = new Map(this.close.map((train) => [train.id, train]));
    this.close = [];
    const closeCars: CloseCar[] = [];
    this.paths.forEach((path, number) => {
      const { rules, timetable, lengthMetres } = path;
      const lastsSeconds = timetable.at(-1)!.seconds;
      const trainCount = Math.ceil(lastsSeconds / rules.everySeconds) + 1;
      const now = this.secondsOnTheClock + number * NOT_ALL_AT_ONCE_SECONDS;
      const newest = Math.floor(now / rules.everySeconds);
      for (let train = newest; train > newest - trainCount; train--) {
        const onTheWaySeconds = now - train * rules.everySeconds;
        if (onTheWaySeconds > lastsSeconds) continue;
        const entry = placeIn(timetable, onTheWaySeconds, (place) => place.seconds);
        const [here, next] = [timetable[entry], timetable[Math.min(entry + 1, timetable.length - 1)]];
        const sinceHere = onTheWaySeconds - here.seconds;
        const speedsUpBy = (next.speed - here.speed) / (next.seconds - here.seconds || 1);
        const front = here.metres + (here.speed + (speedsUpBy * sinceHere) / 2) * sinceHere;
        const { first, middle, last, cars: carCount } = rules.trains[(((train + number) % rules.trains.length) + rules.trains.length) % rules.trains.length];
        // Most of them are at the other end of the city.
        const id = `${number} ${train}`;
        const isPlayers = id === this.playersTrainId;
        const noseAt = this.pointAt(path, Math.min(front, lengthMetres));
        if (!isPlayers && Math.hypot(noseAt.x - spot.x, noseAt.z - spot.z) > shownWithinMetres + carCount * rules.carEveryMetres) continue;
        const middleAt = this.pointAt(path, THREE.MathUtils.clamp(front - (carCount * rules.carEveryMetres) / 2, 0, lengthMetres));
        const isClose = isPlayers || (path.line !== '' && this.closeCars.areReady && Math.hypot(middleAt.x - spot.x, middleAt.z - spot.z) < closeUp.withinMetres + (carCount * rules.carEveryMetres) / 2);
        const isStanding = here.metres === next.metres && next.seconds > here.seconds;
        const close = isClose ? this.closeTrain(path, id, middleAt, onTheWaySeconds, isStanding ? 0 : here.speed + speedsUpBy * sinceHere) : null;
        // Whoever knows the platforms says it only once a frame.
        if (close?.stop) close.doorsOpenTowards = closeBefore.get(id)?.doorsOpenTowards ?? [];
        if (close) this.close.push(close);
        for (let car = 0; car < carCount; car++) {
          const metres = front - (car + 0.5) * rules.carEveryMetres;
          if (metres < WHEELS_FROM_MIDDLE_METRES || metres > lengthMetres - WHEELS_FROM_MIDDLE_METRES) continue;
          const isLast = car === carCount - 1;
          const [ahead, behind] = [this.pointAt(path, metres + WHEELS_FROM_MIDDLE_METRES), this.pointAt(path, metres - WHEELS_FROM_MIDDLE_METRES)];
          if (!isPlayers && Math.hypot(ahead.x - spot.x, ahead.z - spot.z) > shownWithinMetres) continue;
          const kind = (car === 0 ? first : isLast ? last : middle) + path.line;
          const along = ahead.clone().sub(behind).normalize();
          // The last car of a train that can go both ways has its nose behind.
          if (isLast && last === first) along.negate();
          const across = new THREE.Vector3().crossVectors(along, new THREE.Vector3(0, 1, 0)).normalize();
          const place = new THREE.Matrix4().makeBasis(along, new THREE.Vector3().crossVectors(across, along), across).setPosition(ahead.add(behind).multiplyScalar(0.5));
          if (close) {
            close.cars[car] = place;
            closeCars.push({ isHead: kind.startsWith(first), line: path.line.slice(1), place, openShare: close.openShare, opensTowards: close.doorsOpenTowards });
            continue;
          }
          if (!cars.has(kind)) cars.set(kind, []);
          cars.get(kind)!.push(place);
        }
      }
    });
    for (const kind of new Set([...cars.keys(), ...this.meshes.keys()])) this.draw(kind, cars.get(kind) ?? []);
    this.closeCars.draw(closeCars, this.playersTrainId !== null);
  }

  private closeTrain({ stops }: Path, id: string, middle: THREE.Vector3, onTheWaySeconds: number, metresPerSecond: number): CloseTrain {
    const next = stops.findIndex(({ goesSeconds }) => goesSeconds > onTheWaySeconds);
    const isThere = next >= 0 && stops[next].comesSeconds <= onTheWaySeconds;
    const stop = isThere ? { id: `${id} ${next}`, name: stops[next].name, sinceSeconds: onTheWaySeconds - stops[next].comesSeconds, leftSeconds: stops[next].goesSeconds - onTheWaySeconds, isLast: next === stops.length - 1 } : null;
    const after = next < 0 ? -1 : isThere ? next + 1 : next;
    const nextStop = stops[after] ? { name: stops[after].name, isLast: after === stops.length - 1, inSeconds: stops[after].comesSeconds - onTheWaySeconds } : null;
    return { id, middle, cars: [], metresPerSecond, stop, nextStop, openShare: openShareOf(stop), doorsOpenTowards: [] };
  }

  /** The next metro train at the platform somebody stands on: that of the track closest to them. */
  nextAt(spot: WorldPoint & { y: number }): Arrival | null {
    const { withinMetres, trackWithinMetres } = closeUp.ride.platform;
    let [nearest, nearestMetres]: [{ path: Path; number: number; stop: number } | null, number] = [null, trackWithinMetres];
    this.paths.forEach((path, number) => {
      if (path.line === '') return;
      path.stops.forEach(({ metres }, stop) => {
        const middle = this.pointAt(path, metres - path.halfTrain);
        if (Math.hypot(middle.x - spot.x, middle.z - spot.z) > withinMetres || Math.abs(middle.y - spot.y) > ON_PLATFORM_WITHIN_METRES) return;
        const [ahead, behind] = [this.pointAt(path, metres), this.pointAt(path, metres - path.halfTrain * 2)];
        const beside = Math.min(...[[behind, middle], [middle, ahead]].map(([from, to]) => distanceToSegment(spot.x, spot.z, from, to)));
        if (beside < nearestMetres) [nearest, nearestMetres] = [{ path, number, stop }, beside];
      });
    });
    if (!nearest) return null;
    const { path: { stops, rules }, number, stop } = nearest as { path: Path; number: number; stop: number };
    // One comes as often as the next: where the clock stands between two of them says it all.
    const sinceOneSetOut = this.secondsOnTheClock + number * NOT_ALL_AT_ONCE_SECONDS;
    const inSeconds = THREE.MathUtils.euclideanModulo(stops[stop].goesSeconds - sinceOneSetOut, rules.everySeconds) - (stops[stop].goesSeconds - stops[stop].comesSeconds);
    // One that goes out and comes back on the same line is on its way to the far end first.
    const isRoundTrip = stops.length > 2 && stops[0].name === stops.at(-1)!.name;
    const farEnd = stops[Math.floor((stops.length - 1) / 2)];
    return { towards: isRoundTrip && stops[stop].metres < farEnd.metres ? farEnd.name : stops.at(-1)!.name, nextStop: stops[stop + 1]?.name ?? null, inSeconds: Math.max(0, inSeconds) };
  }

  /** A metro train that stands in a station is in the way of whoever is up there; one that comes in pushes nobody about. */
  outlinesNear(spot: WorldPoint & { y: number }): WorldPoint[][] {
    const standing = new Set(this.close.filter(({ stop }) => stop !== null).flatMap(({ cars }) => cars));
    return this.carsNear(spot).filter((car) => standing.has(car)).map(outlineOf);
  }

  /** Metro trains beside somebody, for the camera to stay out of. */
  wallsNear(spot: WorldPoint & { y: number }): CameraWall[] {
    return this.carsNear(spot).map((car) => ({ outline: outlineOf(car), bottomMetres: car.elements[13], topMetres: car.elements[13] + closeUp.solid.heightMetres }));
  }

  private carsNear(spot: WorldPoint & { y: number }): THREE.Matrix4[] {
    const { lengthMetres, heightMetres } = closeUp.solid;
    return this.close.flatMap(({ cars }) =>
      cars.filter(({ elements: [, , , , , , , , , , , , x, y, z] }) => Math.hypot(x - spot.x, z - spot.z) < lengthMetres && spot.y < y + heightMetres && spot.y > y - heightMetres / 2),
    );
  }

  private pointAt({ points, metres }: Path, wanted: number): THREE.Vector3 {
    const index = Math.min(placeIn(metres, wanted, (metresHere) => metresHere), points.length - 2);
    return points[index].clone().lerp(points[index + 1], (wanted - metres[index]) / (metres[index + 1] - metres[index] || 1));
  }

  private draw(kind: string, places: THREE.Matrix4[]): void {
    let meshes = this.meshes.get(kind);
    if (!meshes || meshes[0].instanceMatrix.count < places.length) {
      meshes?.forEach((mesh) => {
        this.group.remove(mesh);
        mesh.geometry.dispose();
        mesh.dispose();
      });
      meshes = [false, true].flatMap((isLitAtNight) => {
        const shape = shapeByLight(kind, isLitAtNight);
        // A few to spare, or every new train would need a bigger list.
        return shape ? [new THREE.InstancedMesh(shape, isLitAtNight ? windowMaterial : paintedMaterial, places.length + 12)] : [];
      });
      for (const mesh of meshes) {
        mesh.castShadow = true;
        mesh.frustumCulled = false;
        this.group.add(mesh);
      }
      this.meshes.set(kind, meshes);
    }
    for (const mesh of meshes) {
      mesh.count = places.length;
      mesh.visible = places.length > 0;
      places.forEach((place, index) => mesh.setMatrixAt(index, place));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
