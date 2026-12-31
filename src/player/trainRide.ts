// The player in a metro train: in through an open door, about in the car and through to the next one, down on a seat, and
// out again at a platform. While it drives, everything here is measured in the car, so the train takes the player along.
// Numbers and texts: data/config/landmarks.json → trains → closeUp → ride.

import * as THREE from 'three';
import { landmarks } from '../config/worldConfig';
import { compassHeading } from '../world/flyoverShape';
import { carAt, carSeats, floorOfCar, hasNose, intoCar, isAirInCar, isInDoorway, isPastTheCar, keepInCar, nearestDoorTo, sideOf, spotOfSeat, type CarSeat, type Side } from '../world/trainInside';
import type { CloseTrain } from '../world/trains';
import { headingDifference } from '../world/viewAngles';

const { ride: rules, solid } = landmarks.trains.closeUp;
const { inside } = rules;

/** A spot in the world, and by how much the train has turned since the frame before. */
export interface CarriedTo {
  position: THREE.Vector3;
  turnedDegrees: number;
  /** From where something in the car was a frame ago to where it is now. */
  moved: THREE.Matrix4;
}

const headingOfCar = (car: THREE.Matrix4) => compassHeading({ x: car.elements[0], z: car.elements[2] });

export class TrainRide {
  seat: CarSeat | null = null;
  private placeBefore: THREE.Matrix4;

  private constructor(
    public train: CloseTrain,
    public car: number,
    private at: THREE.Vector3,
    /** Saved while they ride: nobody can start again in a train. */
    readonly boardedAt: THREE.Vector3,
  ) {
    this.placeBefore = train.cars[car].clone();
  }

  /** In, if they walk towards an open door of a train and stand right before it. */
  static boardFrom(position: THREE.Vector3, way: { x: number; z: number }, trains: CloseTrain[]): TrainRide | null {
    for (const train of trains) {
      if (train.openShare < rules.passableFromShare || train.cars.length === 0) continue;
      const car = carAt(train.cars, position);
      const place = train.cars[car];
      const at = intoCar(position, place);
      const side: Side = at.z < 0 ? -1 : 1;
      if (Math.abs(at.y - floorOfCar) > rules.stepMetres || Math.abs(at.z) > rules.platform.fromMiddleMetres || !isInDoorway(at.x, inside.bodyMetres)) continue;
      if (!train.doorsOpenTowards.some((towards) => sideOf(place, towards) === side)) continue;
      const isGoingIn = -side * (way.x * place.elements[8] + way.z * place.elements[10]) > rules.goesInFromShare;
      if (isGoingIn) return new TrainRide(train, car, at, position.clone());
    }
    return null;
  }

  private get place(): THREE.Matrix4 {
    return this.train.cars[this.car];
  }

  private get openSide(): Side | null {
    const { openShare, doorsOpenTowards } = this.train;
    if (openShare < rules.passableFromShare) return null;
    const side: Side = this.at.z < 0 ? -1 : 1;
    return doorsOpenTowards.some((towards) => sideOf(this.place, towards) === side) ? side : null;
  }

  /** Call every frame once the trains have moved; null when the train is gone. */
  carry(trains: CloseTrain[]): CarriedTo | null {
    const train = trains.find(({ id }) => id === this.train.id);
    if (!train?.cars[this.car]) return null;
    this.train = train;
    const moved = this.place.clone().multiply(this.placeBefore.clone().invert());
    const turnedDegrees = headingDifference(headingOfCar(this.placeBefore), headingOfCar(this.place));
    this.placeBefore = this.place.clone();
    return { position: this.position, turnedDegrees, moved };
  }

  get position(): THREE.Vector3 {
    return this.at.clone().applyMatrix4(this.place);
  }

  /** Walks this far, measured in the world; `others`: people standing in the train. Returns how far they got. */
  walk(way: { x: number; z: number }, secondsPassed: number, others: THREE.Vector3[]): number {
    const before = this.at.clone();
    const { elements } = this.place;
    const wanted = this.at.clone();
    wanted.x += way.x * elements[0] + way.z * elements[2];
    wanted.z += way.x * elements[8] + way.z * elements[10];
    for (const other of others) {
      const them = intoCar(other, this.place);
      const [offAlong, offAcross] = [wanted.x - them.x, wanted.z - them.z];
      const metres = Math.hypot(offAlong, offAcross);
      if (metres >= inside.apartMetres || metres === 0) continue;
      wanted.x += (offAlong / metres) * (inside.apartMetres - metres);
      wanted.z += (offAcross / metres) * (inside.apartMetres - metres);
    }
    const kept = keepInCar(this.at, wanted, inside.bodyMetres, hasNose(this.train.cars, this.car), this.openSide);
    // A door that shuts moves whoever stands in it inside, and does not throw them.
    const mostMetres = Math.max(kept.distanceTo(this.at) > 0 ? rules.pushedMetresPerSecond * secondsPassed : 0, Math.hypot(way.x, way.z));
    this.at.add(kept.sub(this.at).clampLength(0, mostMetres));
    const walked = Math.hypot(this.at.x - before.x, this.at.z - before.z);
    this.goThroughToTheNextCar();
    return walked;
  }

  private goThroughToTheNextCar(): void {
    if (!isPastTheCar(this.at.x)) return;
    const spot = this.position;
    const next = carAt(this.train.cars, spot);
    if (next === this.car) return;
    this.at = intoCar(spot, this.train.cars[next]);
    this.at.y = floorOfCar;
    this.car = next;
    this.placeBefore = this.place.clone();
  }

  /** Whether they have walked out onto the platform. */
  get isOut(): boolean {
    return Math.abs(this.at.z) > rules.platform.fromMiddleMetres;
  }

  /** The free seat they could sit down on. */
  freeSeatNear(isTaken: (seat: CarSeat) => boolean): CarSeat | null {
    const nose = hasNose(this.train.cars, this.car);
    const metresTo = (seat: CarSeat) => Math.hypot(seat.along - this.at.x, seat.side * inside.seatAcrossMetres - this.at.z);
    const near = carSeats.filter((seat) => metresTo(seat) < rules.sitWithinMetres && !(nose && seat.along > inside.driverWallMetres) && !isTaken(seat));
    return near.sort((one, other) => metresTo(one) - metresTo(other))[0] ?? null;
  }

  sitDown(seat: CarSeat): void {
    this.seat = seat;
    this.at.copy(spotOfSeat(seat));
  }

  standUp(): void {
    if (!this.seat) return;
    this.at.set(this.seat.along, floorOfCar, this.seat.side * (inside.aisleHalfMetres - inside.bodyMetres));
    this.seat = null;
  }

  /** The way they look on their seat: across the car. */
  get seatHeadingDegrees(): number {
    const across = this.seat ? -this.seat.side : 1;
    return compassHeading({ x: this.place.elements[8] * across, z: this.place.elements[10] * across });
  }

  /** Before a door on the platform side, for whoever stays in at the last stop; null where no door opens. */
  get spotOutside(): THREE.Vector3 | null {
    const [towards] = this.train.doorsOpenTowards;
    if (!towards) return null;
    return new THREE.Vector3(nearestDoorTo(this.at.x), floorOfCar, sideOf(this.place, towards) * (rules.platform.fromMiddleMetres + solid.widthMetres / 4)).applyMatrix4(this.place);
  }

  /** How far from the player's head towards where it wants to be the camera can go, without leaving the train. */
  cameraShare(from: THREE.Vector3, wanted: THREE.Vector3): number {
    const STEPS = 40;
    const { cars } = this.train;
    for (let step = 1; step <= STEPS; step++) {
      const spot = from.clone().lerp(wanted, step / STEPS);
      const car = carAt(cars, spot);
      if (!isAirInCar(intoCar(spot, cars[car]), hasNose(cars, car))) return Math.max(1, step - 1) / STEPS;
    }
    return 1;
  }
}
