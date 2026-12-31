// The metro on its pillars and the trains on the ground. They keep to a timetable worked out beforehand, so a train is where
// it would be by the clock, whether anybody saw it come or not. Numbers: data/config/landmarks.json → trains.

import * as THREE from 'three';
import { colourHex, landmarks } from '../config/worldConfig';
import type { TrainPathPacked } from '../schema/outerSchemas';
import { compassHeading } from './flyoverShape';
import { pointsFromFlat, rectangle } from './geometry';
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

interface Path {
  rules: (typeof kinds)[string];
  /** The word for the line's colour, with its colon, or nothing. */
  line: string;
  points: THREE.Vector3[];
  /** How far along it each point is. */
  metres: number[];
  lengthMetres: number;
  /** When the front of a train is at every STEP_METRES; a stop is two entries for one place. */
  timetable: Array<{ seconds: number; metres: number }>;
}

function timetableOf(lengthMetres: number, stops: number[], { topSpeedKmh, speedsUpMetresPerSecondSquared, stopsForSeconds }: Path['rules']): Path['timetable'] {
  const topSpeed = topSpeedKmh / 3.6;
  const timetable: Path['timetable'] = [{ seconds: 0, metres: 0 }];
  let seconds = 0;
  const places = [...new Set([...Array.from({ length: Math.ceil(lengthMetres / STEP_METRES) }, (_, step) => step * STEP_METRES), ...stops, lengthMetres])].filter((metres) => metres > 0 && metres <= lengthMetres).sort((one, other) => one - other);
  let last = 0;
  for (const metres of places) {
    const middle = (metres + last) / 2;
    const fromStop = Math.min(Infinity, ...stops.map((stop) => Math.abs(stop - middle)));
    seconds += (metres - last) / Math.min(topSpeed, Math.sqrt(2 * speedsUpMetresPerSecondSquared * fromStop));
    timetable.push({ seconds, metres });
    if (stops.includes(metres)) timetable.push({ seconds: (seconds += stopsForSeconds), metres });
    last = metres;
  }
  return timetable;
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
  /** While it waits at a platform. */
  stop: { id: string; sinceSeconds: number; leftSeconds: number } | null;
  /** Which ways its doors open there; whoever knows the platforms says so. */
  doorsOpenTowards: WorldPoint[];
}

/** How far its doors are open. */
function openShareOf({ stop }: CloseTrain): number {
  if (!stop) return 0;
  const { shutSeconds, movesSeconds } = closeUp.doors;
  return THREE.MathUtils.clamp(Math.min(stop.sinceSeconds - shutSeconds, stop.leftSeconds - shutSeconds) / movesSeconds, 0, 1);
}

export class Trains {
  /** The metro trains whose cars one can look into. */
  close: CloseTrain[] = [];
  private readonly closeCars = new TrainCars();
  readonly group = new THREE.Group();
  private readonly paths: Path[];
  private readonly meshes = new Map<string, THREE.InstancedMesh[]>();
  private secondsOnTheClock = 0;

  constructor(packed: TrainPathPacked[]) {
    this.group.add(this.closeCars.group);
    this.paths = packed.map(({ kind, line, heights, stops }) => {
      const [name, lineColour] = kind.split(':');
      const points = pointsFromFlat(unpackLine(line, { x: 0, z: 0 })).map(({ x, z }, index) => new THREE.Vector3(x, toMetres(heights[index]), z));
      let alongMetres = 0;
      const metres = points.map((point, index) => (alongMetres += index > 0 ? point.distanceTo(points[index - 1]) : 0));
      const rules = kinds[name];
      // The front of the train goes past the middle of the platform by half its length.
      const halfTrain = (Math.max(...rules.trains.map(({ cars }) => cars)) * rules.carEveryMetres) / 2;
      return { rules, line: lineColour ? `:${lineColour}` : '', points, metres, lengthMetres: alongMetres, timetable: timetableOf(alongMetres, stops.map((stop) => stop + halfTrain).filter((stop) => stop < alongMetres), rules) };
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
      // Not all lines at the same beat.
      const now = this.secondsOnTheClock + number * 61;
      const newest = Math.floor(now / rules.everySeconds);
      for (let train = newest; train > newest - trainCount; train--) {
        const onTheWaySeconds = now - train * rules.everySeconds;
        if (onTheWaySeconds > lastsSeconds) continue;
        const entry = placeIn(timetable, onTheWaySeconds, (place) => place.seconds);
        const [here, next] = [timetable[entry], timetable[Math.min(entry + 1, timetable.length - 1)]];
        const front = here.metres + (next.metres - here.metres) * ((onTheWaySeconds - here.seconds) / (next.seconds - here.seconds || 1));
        const { first, middle, last, cars: carCount } = rules.trains[(((train + number) % rules.trains.length) + rules.trains.length) % rules.trains.length];
        // Most of them are at the other end of the city.
        const noseAt = this.pointAt(path, Math.min(front, lengthMetres));
        if (Math.hypot(noseAt.x - spot.x, noseAt.z - spot.z) > shownWithinMetres + carCount * rules.carEveryMetres) continue;
        const middleAt = this.pointAt(path, THREE.MathUtils.clamp(front - (carCount * rules.carEveryMetres) / 2, 0, lengthMetres));
        const id = `${number} ${train}`;
        const isClose = path.line !== '' && this.closeCars.areReady && Math.hypot(middleAt.x - spot.x, middleAt.z - spot.z) < closeUp.withinMetres + (carCount * rules.carEveryMetres) / 2;
        const isStanding = here.metres === next.metres && next.seconds > here.seconds;
        const close: CloseTrain | null = isClose ? { id, middle: middleAt, cars: [], stop: isStanding ? { id: `${id} ${entry}`, sinceSeconds: onTheWaySeconds - here.seconds, leftSeconds: next.seconds - onTheWaySeconds } : null, doorsOpenTowards: isStanding ? (closeBefore.get(id)?.doorsOpenTowards ?? []) : [] } : null;
        if (close) this.close.push(close);
        for (let car = 0; car < carCount; car++) {
          const metres = front - (car + 0.5) * rules.carEveryMetres;
          if (metres < WHEELS_FROM_MIDDLE_METRES || metres > lengthMetres - WHEELS_FROM_MIDDLE_METRES) continue;
          const isLast = car === carCount - 1;
          const [ahead, behind] = [this.pointAt(path, metres + WHEELS_FROM_MIDDLE_METRES), this.pointAt(path, metres - WHEELS_FROM_MIDDLE_METRES)];
          if (Math.hypot(ahead.x - spot.x, ahead.z - spot.z) > shownWithinMetres) continue;
          const kind = (car === 0 ? first : isLast ? last : middle) + path.line;
          const along = ahead.clone().sub(behind).normalize();
          // The last car of a train that can go both ways has its nose behind.
          if (isLast && last === first) along.negate();
          const across = new THREE.Vector3().crossVectors(along, new THREE.Vector3(0, 1, 0)).normalize();
          const place = new THREE.Matrix4().makeBasis(along, new THREE.Vector3().crossVectors(across, along), across).setPosition(ahead.add(behind).multiplyScalar(0.5));
          if (close) {
            close.cars[car] = place;
            closeCars.push({ isHead: kind.startsWith(first), line: path.line.slice(1), place, openShare: openShareOf(close), opensTowards: close.doorsOpenTowards });
            continue;
          }
          if (!cars.has(kind)) cars.set(kind, []);
          cars.get(kind)!.push(place);
        }
      }
    });
    for (const kind of new Set([...cars.keys(), ...this.meshes.keys()])) this.draw(kind, cars.get(kind) ?? []);
    this.closeCars.draw(closeCars);
  }

  /** A metro train that stands in a station is in the way of whoever is up there; one that comes in pushes nobody about. */
  outlinesNear(spot: WorldPoint & { y: number }): WorldPoint[][] {
    const { lengthMetres, widthMetres, heightMetres } = closeUp.solid;
    return this.close
      .filter(({ stop }) => stop !== null)
      .flatMap(({ cars }) => cars)
      .flatMap((car) => {
        const [x, y, z] = car.elements.slice(12, 15);
        if (Math.hypot(x - spot.x, z - spot.z) > lengthMetres || spot.y > y + heightMetres || spot.y < y - heightMetres / 2) return [];
        return [rectangle({ x, z }, compassHeading({ x: car.elements[0], z: car.elements[2] }), lengthMetres, widthMetres)];
      });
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
