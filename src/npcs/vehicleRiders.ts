// Who is in a vehicle of the traffic: its driver and its passengers, and how they get on and off.
// They are people of the crowd (crowd.ts), taken off the street while they ride. At a halt by the
// roadside the passengers climb down one after the other and walk on, people close by come over and
// climb in, and the driver may get down too, to stretch or to buy something. The vehicle only sets
// off once everybody is settled. The rules are in data/config/traffic.json → gettingOnAndOff.

import { driving, streetStyles, traffic, type PassengerSeat } from '../config/worldConfig';
import type { CharacterFigure } from '../player/characterModel';
import type { MovingVehicleBody, SpotBesideVehicle } from '../world/movingVehicle';
import type { WorldPoint } from '../world/projection';
import type { SeededRandom } from '../world/seededRandom';
import { directionOfHeading } from '../world/viewAngles';
import type { Crowd, Person } from './crowd';

const rules = traffic.gettingOnAndOff;

/** The vehicle they ride in, as it stands right now. */
export interface RiddenVehicle {
  type: string;
  body: MovingVehicleBody | null;
  position: WorldPoint;
  headingDegrees: number;
  heightMetres: number;
  lengthMetres: number;
  widthMetres: number;
}

interface Rider {
  person: Person;
  figure: CharacterFigure;
  /** Which of the passenger seats; 'driver' for whoever drives. */
  seat: number | 'driver';
  /** Climbing in or down: how far they are, 0 on the road … 1 on the seat. */
  climb: { direction: 'in' | 'down'; share: number; seconds: number; from: SpotBesideVehicle } | null;
}

/** Someone who was asked over and is walking to the vehicle. */
interface PersonComing {
  person: Person;
  seat: number | 'driver';
  secondsComing: number;
}

export class VehicleRiders {
  private readonly aboard: Rider[] = [];
  private toGetDown: Rider[] = [];
  private coming: PersonComing[] = [];
  /** The driver, while on foot beside the vehicle. */
  private driverOnFoot: Person | null = null;
  private readonly gotDownHere = new Set<Person>();
  private passengersWanted = 0;
  private secondsUntilNextMove = 0;
  private readonly seats: readonly PassengerSeat[];

  constructor(
    private readonly crowd: Crowd,
    private readonly vehicle: RiddenVehicle,
    driverTypeId: string,
    passengerCount: number,
    private readonly random: SeededRandom,
  ) {
    const profile = driving.vehicles[streetStyles.vehicles[vehicle.type].kind];
    this.seats = profile.passengerSeats ?? [];
    if (profile.ridersAreHidden) return;
    const driver = crowd.takeSomeoneUnseen([driverTypeId], random);
    if (driver) this.seat(driver.person, driver.figure, 'driver');
    for (let seatNumber = 0; seatNumber < Math.min(passengerCount, this.seats.length); seatNumber++) {
      const passenger = crowd.takeSomeoneUnseen(rules.passengerTypes, random);
      if (passenger) this.seat(passenger.person, passenger.figure, seatNumber);
    }
  }

  private seat(person: Person, figure: CharacterFigure, seat: Rider['seat']): Rider {
    if (seat === 'driver') this.vehicle.body!.seatDriver(figure);
    else this.vehicle.body!.seatPassenger(figure, this.seats[seat]);
    const rider: Rider = { person, figure, seat, climb: null };
    this.aboard.push(rider);
    return rider;
  }

  get passengerCount(): number {
    return this.aboard.filter((rider) => rider.seat !== 'driver').length;
  }

  /** The vehicle has just pulled over. `passengersWanted`: how many it would like to set off with. */
  startHalt(passengersWanted: number): void {
    this.gotDownHere.clear();
    this.passengersWanted = passengersWanted;
    // Whoever sits nearest the back gets down first; the driver last.
    this.toGetDown = this.aboard.filter((rider) => rider.seat !== 'driver');
    const driver = this.aboard.find((rider) => rider.seat === 'driver');
    if (driver && this.random.next() < rules.driver.getsDownChance) this.toGetDown.push(driver);
  }

  /**
   * One frame of a halt, once the vehicle stands still. `isFree`: whether somebody could stand on a spot.
   * Returns true when nobody is on the way in or out any more, so the vehicle may set off.
   */
  update(secondsPassed: number, secondsUntilSettingOff: number, isFree: (spot: WorldPoint) => boolean): boolean {
    this.secondsUntilNextMove -= secondsPassed;
    this.carryOnClimbing(secondsPassed);
    if (this.aboard.some((rider) => rider.climb)) return false;

    if (this.toGetDown.length > 0) {
      if (this.secondsUntilNextMove <= 0) this.startGettingDown(this.toGetDown.shift()!, isFree);
      return false;
    }
    if (this.driverOnFoot && secondsUntilSettingOff <= rules.driver.comesBackSecondsBefore) {
      this.callOver(this.driverOnFoot, 'driver', isFree);
      this.driverOnFoot = null;
    }
    // In this order: whoever is already here climbs in before the next one is asked over.
    this.letPeopleIn(secondsPassed);
    this.askPeopleOver(secondsUntilSettingOff, isFree);
    return this.coming.length === 0 && this.driverOnFoot === null && !this.aboard.some((rider) => rider.climb);
  }

  private carryOnClimbing(secondsPassed: number): void {
    for (const rider of [...this.aboard]) {
      const { climb } = rider;
      if (!climb) continue;
      climb.share = Math.min(1, climb.share + secondsPassed / climb.seconds);
      this.vehicle.body!.climb(rider.figure, climb.from, climb.direction === 'in' ? climb.share : 1 - climb.share);
      if (climb.share < 1) continue;
      rider.climb = null;
      this.secondsUntilNextMove = rules.secondsBetweenPeople;
      if (climb.direction === 'down') this.stepOntoTheStreet(rider, climb.from);
    }
  }

  private startGettingDown(rider: Rider, isFree: (spot: WorldPoint) => boolean): void {
    const spot = this.spotToStandOn(rider.seat, isFree);
    // Walls all round: they stay on until the next halt.
    if (!spot) return;
    // Facing away from the vehicle: to its left, to its right, or back the way it came.
    const facingDegrees = spot.acrossMetres === 0 ? 180 : Math.sign(spot.acrossMetres) * 90;
    rider.climb = { direction: 'down', share: 0, seconds: rules.climbSeconds, from: { ...spot, facingDegrees } };
  }

  private stepOntoTheStreet(rider: Rider, from: SpotBesideVehicle): void {
    const { person, figure } = rider;
    this.vehicle.body!.removeRider(figure);
    this.aboard.splice(this.aboard.indexOf(rider), 1);
    const spot = this.worldSpotOf(from);
    this.crowd.putOnTheStreet(person, spot, this.vehicle.headingDegrees + from.facingDegrees, rules.staysDrawnSeconds);
    this.gotDownHere.add(person);
    if (rider.seat !== 'driver') return;
    this.driverOnFoot = person;
    // A few steps on, out of the passengers' way, looking at the road.
    const waitsAt = this.worldSpotOf({ ...from, alongMetres: from.alongMetres + rules.driver.waitsAheadMetres });
    this.crowd.sendToVehicle(person, waitsAt, this.worldSpotOf({ ...from, alongMetres: from.alongMetres + rules.driver.waitsAheadMetres, acrossMetres: 0 }), Infinity);
  }

  /** Someone close by for every seat still wanted. */
  private askPeopleOver(secondsUntilSettingOff: number, isFree: (spot: WorldPoint) => boolean): void {
    if (this.secondsUntilNextMove > 0 || secondsUntilSettingOff < rules.asksPeopleUntilSecondsBefore) return;
    this.secondsUntilNextMove = rules.secondsBetweenPeople;
    const taken = new Set([...this.aboard, ...this.coming].map((rider) => rider.seat));
    const passengersComing = this.coming.filter((each) => each.seat !== 'driver').length;
    const freeSeat = this.seats.findIndex((_, seatNumber) => !taken.has(seatNumber));
    if (freeSeat < 0 || this.passengerCount + passengersComing >= this.passengersWanted) return;
    if (this.crowd.isOutOfSight(this.vehicle.position)) {
      const passenger = this.crowd.takeSomeoneUnseen(rules.passengerTypes, this.random);
      if (passenger) this.seat(passenger.person, passenger.figure, freeSeat);
      return;
    }
    const person = this.crowd.someoneWantingARide(this.vehicle.position, rules.passengerTypes, rules.passengersComeFromWithinMetres, this.gotDownHere)
      ?? this.crowd.someoneFromFurtherOff(this.vehicle.position, rules.passengerTypes, rules.passengersComeFromWithinMetres, this.random, rules.staysDrawnSeconds);
    if (person) this.callOver(person, freeSeat, isFree);
  }

  private callOver(person: Person, seat: Rider['seat'], isFree: (spot: WorldPoint) => boolean): void {
    const spot = this.spotToStandOn(seat, isFree);
    if (!spot) {
      // Nowhere to climb in from. A driver has to, somehow: from where they stand.
      if (seat === 'driver') this.coming.push({ person, seat, secondsComing: rules.comesWithinSeconds });
      return;
    }
    this.crowd.sendToVehicle(person, this.worldSpotOf(spot), this.worldSpotOf({ ...spot, acrossMetres: 0, alongMetres: spot.acrossMetres === 0 ? 0 : spot.alongMetres }), Infinity);
    this.coming.push({ person, seat, secondsComing: 0 });
  }

  /** Whoever has reached the vehicle climbs in, one at a time; whoever takes too long is not waited for any longer. */
  private letPeopleIn(secondsPassed: number): void {
    for (const each of [...this.coming]) {
      const { person, seat } = each;
      // The player is talking to them: the vehicle waits.
      if (person.isTalking) continue;
      each.secondsComing += secondsPassed;
      const standAt = person.stop?.isForVehicle ? person.stop.standAt : null;
      const metresToGo = standAt ? Math.hypot(standAt.x - person.position.x, standAt.z - person.position.z) : 0;
      const isLate = each.secondsComing >= rules.comesWithinSeconds;
      const hasArrived = standAt !== null && metresToGo <= rules.climbsInFromWithinMetres && this.metresFromVehicle(person) <= rules.standBesideMetres + rules.climbsInFromWithinMetres;
      if (seat !== 'driver' && !hasArrived && (isLate || standAt === null)) {
        this.coming.splice(this.coming.indexOf(each), 1);
        this.crowd.sendOnTheirWay(person);
        continue;
      }
      // Without its driver it goes nowhere, so a driver who can't get through climbs in from where they are.
      if (!hasArrived && !(seat === 'driver' && isLate)) continue;
      if (this.aboard.some((rider) => rider.climb) || this.secondsUntilNextMove > 0) continue;
      this.coming.splice(this.coming.indexOf(each), 1);
      const from = this.spotOf(person);
      const seconds = Math.max(rules.climbSeconds, this.metresFromVehicle(person) / person.speed);
      const rider = this.seat(person, this.crowd.takeOffTheStreet(person), seat);
      rider.climb = { direction: 'in', share: 0, seconds, from };
      this.vehicle.body!.climb(rider.figure, from, 0);
    }
  }

  /** The vehicle is no longer drawn: whoever sits in it goes back to the crowd, whoever is on foot walks on. */
  dispose(): void {
    for (const { person } of this.aboard) this.crowd.forgetRide(person);
    for (const { person } of this.coming) this.crowd.sendOnTheirWay(person);
    if (this.driverOnFoot) this.crowd.sendOnTheirWay(this.driverOnFoot);
    this.aboard.length = 0;
    this.coming = [];
    this.driverOnFoot = null;
  }

  // -------------------------------------------------------------------------
  // Spots beside the vehicle
  // -------------------------------------------------------------------------

  /** Where to get on or off: on the left, away from the traffic; else behind it; else on the right. Null when there is no room at all. */
  private spotToStandOn(seat: Rider['seat'], isFree: (spot: WorldPoint) => boolean): SpotBesideVehicle | null {
    const { lengthMetres, widthMetres } = this.vehicle;
    const kind = streetStyles.vehicles[this.vehicle.type].kind;
    const [seatAlong] = seat === 'driver' ? driving.vehicles[kind].seat : this.seats[seat].seat;
    const besideMetres = widthMetres / 2 + rules.standBesideMetres;
    const choices = [
      { alongMetres: seatAlong, acrossMetres: -besideMetres },
      { alongMetres: -lengthMetres / 2 - rules.standBesideMetres, acrossMetres: 0 },
      { alongMetres: seatAlong, acrossMetres: besideMetres },
    ];
    for (const choice of choices) {
      const spot = { ...choice, upMetres: 0, facingDegrees: 0 };
      const inWorld = this.worldSpotOf(spot);
      if (isFree(inWorld)) return { ...spot, upMetres: this.crowd.groundHeightAt(inWorld.x, inWorld.z) - this.vehicle.heightMetres };
    }
    return null;
  }

  private worldSpotOf({ alongMetres, acrossMetres }: Pick<SpotBesideVehicle, 'alongMetres' | 'acrossMetres'>): WorldPoint {
    const forward = directionOfHeading(this.vehicle.headingDegrees);
    const { x, z } = this.vehicle.position;
    return { x: x + forward.x * alongMetres - forward.z * acrossMetres, z: z + forward.z * alongMetres + forward.x * acrossMetres };
  }

  /** Where someone on foot stands, as the vehicle sees it. */
  private spotOf(person: Person): SpotBesideVehicle {
    const forward = directionOfHeading(this.vehicle.headingDegrees);
    const [offsetX, offsetZ] = [person.position.x - this.vehicle.position.x, person.position.z - this.vehicle.position.z];
    return {
      alongMetres: offsetX * forward.x + offsetZ * forward.z,
      acrossMetres: -offsetX * forward.z + offsetZ * forward.x,
      upMetres: this.crowd.groundHeightAt(person.position.x, person.position.z) - this.vehicle.heightMetres,
      facingDegrees: person.headingDegrees - this.vehicle.headingDegrees,
    };
  }

  /** From the vehicle's sides, not its middle. */
  private metresFromVehicle(person: Person): number {
    const { alongMetres, acrossMetres } = this.spotOf(person);
    const { lengthMetres, widthMetres } = this.vehicle;
    return Math.hypot(Math.max(0, Math.abs(alongMetres) - lengthMetres / 2), Math.max(0, Math.abs(acrossMetres) - widthMetres / 2));
  }
}
