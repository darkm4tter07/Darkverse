// The inside of a metro car for whoever is in it, the player and the passengers alike: where one can walk, where the seats
// are and where people stand. All spots are measured from the middle of the car: x along, y up from the rails, z across.
// Numbers: data/config/landmarks.json → trains → closeUp → ride → inside. What it looks like: data/famous/metro-train.json.

import * as THREE from 'three';
import { landmarks } from '../config/worldConfig';

const { ride, doors } = landmarks.trains.closeUp;
const { carEveryMetres } = landmarks.trains.kinds.metro;
const { inside } = ride;

export type Side = 1 | -1;
/** Not a game decision. */
const SLIDES_ROUND_SHARE = 0.2;

export interface CarSeat {
  number: number;
  along: number;
  side: Side;
}
/** The seats of a car; those under the driver's wall are missing in a car with a nose. */
export const carSeats: CarSeat[] = ([1, -1] as const).flatMap((side) =>
  inside.benchesAlong.flatMap(([from, to]) => {
    const count = Math.floor((to - from) / inside.seatEveryMetres);
    return Array.from({ length: count }, (_, seat) => ({ along: from + ((seat + 0.5) * (to - from)) / count, side }));
  }),
).map((seat, number) => ({ ...seat, number }));

export const floorOfCar = doors.floorMetres;
export const spotOfSeat = ({ along, side }: CarSeat) => new THREE.Vector3(along, floorOfCar, side * inside.seatAcrossMetres);

/** Where people hold on to a strap: beside the doors, never in front of them, and between the benches. */
export const standingSpots: THREE.Vector3[] = [
  ...doors.alongMetres.flatMap((door) => ([1, -1] as const).flatMap((end) => ([1, -1] as const).map((side) => new THREE.Vector3(door + end * inside.standBesideDoorMetres, floorOfCar, side * inside.standAcrossMetres.atDoor)))),
  ...inside.benchesAlong.flatMap(([from, to], bench) => (bench % 2 === 0 ? [] : [new THREE.Vector3((from + to) / 2, floorOfCar, inside.standAcrossMetres.betweenSeats)])),
];

export const nearestDoorTo = (along: number) => doors.alongMetres.reduce((nearest, door) => (Math.abs(door - along) < Math.abs(nearest - along) ? door : nearest));

/** Whether somebody there is in line with a doorway, far enough from its frame. */
export const isInDoorway = (along: number, bodyMetres: number) => Math.abs(along - nearestDoorTo(along)) <= doors.leafMetres - bodyMetres;

/**
 * Where somebody as wide as this gets to who wants to be at a spot. `openSide`: the doors there are open, and one can go out
 * as far as the platform.
 */
export function keepInCar(from: THREE.Vector3, wanted: THREE.Vector3, bodyMetres: number, hasNose: boolean, openSide: Side | null): THREE.Vector3 {
  const { x: along, y, z: across } = wanted;
  const side: Side = across < 0 ? -1 : 1;
  const isAtDoors = Math.abs(along - nearestDoorTo(along)) < inside.standingRoomMetres - bodyMetres;
  const isBetweenCars = Math.abs(along) > inside.endWallMetres - bodyMetres;
  const wallMetres = isBetweenCars ? inside.throughHalfMetres : isAtDoors ? inside.wallMetres : inside.aisleHalfMetres;
  const mostAcross = side === openSide && isInDoorway(along, bodyMetres) ? Infinity : wallMetres - bodyMetres;
  const mostAlong = hasNose ? inside.driverWallMetres - bodyMetres : Infinity;
  const kept = new THREE.Vector3(Math.min(along, mostAlong), y, side * Math.min(Math.abs(across), mostAcross));
  for (const pole of inside.polesAlong) {
    const [offAlong, offAcross] = [kept.x - pole, kept.z];
    const metres = Math.hypot(offAlong, offAcross);
    if (metres >= bodyMetres || metres === 0) continue;
    // Round it, on the side they lean to: whoever walks straight at it would stand there for ever.
    const [roundAlong, roundAcross] = [-offAcross / metres, offAlong / metres];
    const goes = (wanted.x - from.x) * roundAlong + (wanted.z - from.z) * roundAcross;
    const slides = wanted.distanceTo(from) === 0 ? 0 : (goes < 0 ? -1 : 1) * SLIDES_ROUND_SHARE;
    const round = new THREE.Vector2(offAlong / metres + roundAlong * slides, offAcross / metres + roundAcross * slides).setLength(bodyMetres);
    [kept.x, kept.z] = [pole + round.x, round.y];
  }
  return kept;
}

/** Whether the camera can hang there without looking through a wall or the floor. */
export function isAirInCar({ x: along, y, z: across }: THREE.Vector3, hasNose: boolean): boolean {
  if (y < floorOfCar + inside.cameraAboveFloorMetres) return false;
  if (hasNose && along > inside.driverWallMetres - inside.cameraFromWallMetres) return false;
  return Math.abs(across) < (Math.abs(along) > inside.endWallMetres ? inside.throughHalfMetres : inside.wallMetres) - inside.cameraFromWallMetres;
}

/** The car a spot in the world is in: the one whose middle is nearest. */
export function carAt(cars: THREE.Matrix4[], spot: THREE.Vector3): number {
  let [nearest, nearestMetres] = [0, Infinity];
  cars.forEach((car, number) => {
    const metres = Math.hypot(car.elements[12] - spot.x, car.elements[14] - spot.z);
    if (metres < nearestMetres) [nearest, nearestMetres] = [number, metres];
  });
  return nearest;
}

export const intoCar = (spot: THREE.Vector3, car: THREE.Matrix4) => spot.clone().applyMatrix4(car.clone().invert());
/** Only the first and the last car have a nose, and it points away from the others. */
export const hasNose = (cars: THREE.Matrix4[], car: number) => car === 0 || car === cars.length - 1;
/** Which side of a car a way in the world points to. */
export const sideOf = (car: THREE.Matrix4, { x, z }: { x: number; z: number }): Side => (car.elements[8] * x + car.elements[10] * z > 0 ? 1 : -1);
export const isPastTheCar = (along: number) => Math.abs(along) > carEveryMetres / 2;
