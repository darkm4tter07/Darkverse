// The animals that share the street: cows standing or sitting in the road, street dogs lying at
// the edge and trotting about. Generated from data/config/street-animals.json, the same every
// time for the same seed. Each has a home stretch of road and never leaves it: it rests, ambles
// to another spot on that road, rests again. A horn makes one in the way step aside, and some dogs run
// after fast vehicles for a while. Like people, only the nearest few are drawn and move.
// They are solid (traffic and people go round them) and nothing in the game can hurt them.
// How they look and move their legs is in animalDrawing.ts.

import * as THREE from 'three';
import { placeFigure } from './steppingUp';
import { streetAnimals } from '../config/worldConfig';
import type { Circle } from '../player/collision';
import { rectangle } from '../world/geometry';
import type { StreetAnimalKind } from '../schema/storySchemas';
import { toWorld, type WorldPoint } from '../world/projection';
import type { GroundHeight } from '../world/raisedGround';
import { directionOfHeading } from '../world/viewAngles';
import { SeededRandom } from '../world/seededRandom';
import { AnimalFigure } from './animalDrawing';
import { soundBark } from './animalSounds';
import { shareOutAt } from './dayRhythm';
import type { HornBlown, VehicleOnTheMove } from './roadCrossing';
import type { RoadNetwork } from './roadNetwork';

const { drawing } = streetAnimals;

interface Animal {
  kindId: string;
  kind: StreetAnimalKind;
  coat: StreetAnimalKind['coats'][number];
  position: THREE.Vector3;
  headingDegrees: number;
  /** Its home stretch of road: from one network point to a neighbouring one. */
  fromPoint: number;
  toPoint: number;
  /** Which edge of that road it keeps to: -1 left, 1 right. */
  side: number;
  speed: number;
  /** Where it is walking to; null while it rests. */
  walkingTo: WorldPoint | null;
  isLyingDown: boolean;
  restSecondsLeft: number;
  stridePhase: number;
  /** Its own clock, for the small movements of head and tail; every animal starts at a different time. */
  seconds: number;
  random: SeededRandom;
  figure: AnimalFigure | null;
  /** A horn was blown at it: it gets up in this many seconds and hurries there. */
  makingWay: { inSeconds: number; to: WorldPoint } | null;
  /** On its way somewhere in a hurry rather than at a stroll. */
  isHurrying: boolean;
  /** The vehicle it is running after. */
  chase: { vehicleId: string; secondsLeft: number; from: WorldPoint; side: number } | null;
  /** The fast vehicles near it that it made up its mind about, so it does that once for each and not every frame. */
  sizedUpVehicleIds: Set<string>;
  /** How long something has kept it from getting on. */
  secondsHeldUp: number;
  /** The way it ran after a vehicle, for running back the same way and not through the houses. */
  wayHome: WorldPoint[];
  /** Put by hand at a spot, this high above the ground (on a heap): it never leaves it. Null for all the others. */
  staysAtMetres: number | null;
  barksForNoReason: boolean;
  pitchHz: number;
  secondsUntilBark: number;
  secondsSinceBark: number;
}

export class StreetAnimals {
  private readonly animals: Animal[] = [];
  // The animals being drawn right now: the nearest ones, picked again every so often.
  private nearestAnimals: Animal[] = [];
  private secondsUntilRecheck = 0;
  // Every vehicle that can move, driving or standing, whoever stands about, and for one that walks the other animals: new every frame.
  private movingThings: Circle[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly network: RoadNetwork,
    /** How high whoever stands at a spot stands: on the drawn road, or up on a pavement. */
    private readonly footingAt: GroundHeight,
    /** Where a circle ends up when it is pushed out of all that is solid on the map: houses, fences, dividers, poles, heaps, parked vehicles. */
    private readonly pushedOutOfSolids: (circle: Circle) => WorldPoint,
  ) {
    this.populate();
  }

  /** Creates every animal in street-animals.json → kinds, each from its own seeded random numbers. */
  private populate(): void {
    for (const [kindId, kind] of Object.entries(streetAnimals.kinds)) {
      // Each stretch of road once (the network lists it from both ends), if it is this kind's sort of road and wide enough.
      const roads = this.network.neighbours.flatMap((links, fromPoint) =>
        links.filter((link) => link.point > fromPoint && kind.roadKinds.includes(link.kind) && link.clearHalfWidth >= kind.minRoadHalfWidthMetres).map((link) => ({ fromPoint, toPoint: link.point, timesAsMany: kind.timesAsManyOn?.[link.kind] ?? 1 })),
      );
      if (roads.length === 0) continue;
      // By length of road, so a long straight road gets its share and a knot of short ones at a junction doesn't get a herd.
      const roadLengths = roads.map((road) => road.timesAsMany * Math.hypot(this.network.points[road.toPoint].x - this.network.points[road.fromPoint].x, this.network.points[road.toPoint].z - this.network.points[road.fromPoint].z));
      for (let count = 0; count < kind.count; count++) {
        const random = new SeededRandom(`${streetAnimals.seed}:${kindId}:${count}`);
        const road = random.pickWeighted(roads, roadLengths);
        this.animals.push(this.newAnimal(kindId, kind, random, road, count));
      }
    }
    // Every animal has a home road; these never walk on theirs, so any will do.
    const somePoint = this.network.neighbours.findIndex((links) => links.length > 0);
    const anyRoad = { fromPoint: somePoint, toPoint: this.network.neighbours[somePoint][0].point };
    for (const placed of streetAnimals.placed) {
      const kind = streetAnimals.kinds[placed.kind];
      const animal = this.newAnimal(placed.kind, kind, new SeededRandom(placed.name), anyRoad, 0);
      const spot = toWorld(placed.at.lat, placed.at.lon);
      animal.position.set(spot.x, 0, spot.z);
      Object.assign(animal, { headingDegrees: placed.headingDegrees, isLyingDown: placed.isLyingDown, staysAtMetres: placed.upMetres, coat: kind.coats[placed.coatNumber] });
      this.animals.push(animal);
    }
  }

  /** One animal somewhere on its road. `seconds`: where its own clock begins. */
  private newAnimal(kindId: string, kind: StreetAnimalKind, random: SeededRandom, road: { fromPoint: number; toPoint: number }, seconds: number): Animal {
    const animal: Animal = {
      kindId,
      kind,
      coat: kind.coats[Math.floor(random.next() * kind.coats.length)],
      position: new THREE.Vector3(),
      headingDegrees: random.between(0, 360),
      fromPoint: road.fromPoint,
      toPoint: road.toPoint,
      side: random.next() < 0.5 ? -1 : 1,
      speed: random.between(kind.walkMetresPerSecond.min, kind.walkMetresPerSecond.max),
      walkingTo: null,
      isLyingDown: random.next() < kind.liesDownChance,
      // Part-way through a rest, so they don't all get up at the same moment.
      restSecondsLeft: random.between(0, kind.restSeconds.max),
      stridePhase: 0,
      seconds,
      staysAtMetres: null,
      random,
      figure: null,
      makingWay: null,
      isHurrying: false,
      chase: null,
      sizedUpVehicleIds: new Set(),
      wayHome: [],
      secondsHeldUp: 0,
      barksForNoReason: kind.bark !== undefined && random.next() < kind.bark.barkersShare,
      pitchHz: kind.bark ? random.between(kind.bark.pitchHz.min, kind.bark.pitchHz.max) : 0,
      secondsUntilBark: kind.bark ? random.between(0, kind.bark.idleEverySeconds.max) : Infinity,
      secondsSinceBark: Infinity,
    };
    const start = this.spotOnTheirRoad(animal, random.next());
    animal.position.set(start.x, 0, start.z);
    return animal;
  }

  /** A spot on an animal's home road: `alongShare` of the way along it, on its own side, somewhere in the band it keeps to. */
  private spotOnTheirRoad(animal: Animal, alongShare: number): WorldPoint {
    const from = this.network.points[animal.fromPoint];
    const to = this.network.points[animal.toPoint];
    const halfWidth = this.network.neighbours[animal.fromPoint].find((link) => link.point === animal.toPoint)?.clearHalfWidth ?? animal.kind.solidRadiusMetres;
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const { sideShare, solidRadiusMetres } = animal.kind;
    // Never so near the edge that half of it is inside a wall.
    const fromMiddle = animal.side * Math.max(0, halfWidth - solidRadiusMetres) * animal.random.between(sideShare.min, sideShare.max);
    return {
      x: from.x + (to.x - from.x) * alongShare - ((to.z - from.z) / length) * fromMiddle,
      z: from.z + (to.z - from.z) * alongShare + ((to.x - from.x) / length) * fromMiddle,
    };
  }

  /** The same, but clear of everything solid: a few other spots are tried first, no more than `shareAround` of the road away. */
  private freeSpotOnTheirRoad(animal: Animal, alongShare: number, shareAround: number): WorldPoint {
    const TRIES = 8;
    let spot = this.spotOnTheirRoad(animal, alongShare);
    for (let attempt = 0; attempt < TRIES && this.isInSomething(animal, spot); attempt++) {
      spot = this.spotOnTheirRoad(animal, THREE.MathUtils.clamp(alongShare + animal.random.between(-shareAround, shareAround), 0, 1));
    }
    return spot;
  }

  private isInSomething(animal: Animal, spot: WorldPoint): boolean {
    return this.isInAMovingThing(animal, spot) || circlesOf(animal, spot).some((part) => metresBetween(this.pushedOutOfSolids(part), part) > TOUCHES_METRES);
  }

  private isInAMovingThing(animal: Animal, spot: WorldPoint, headingDegrees = animal.headingDegrees): boolean {
    return circlesOf(animal, spot, headingDegrees).some((part) => this.movingThings.some((thing) => metresBetween(thing, part) < thing.radius + part.radius - TOUCHES_METRES));
  }

  /**
   * One step to a spot, turning that way. Body and head are pushed out of all they touch, so an animal goes along a
   * fence or round a vehicle and never through. Returns how far it really got.
   */
  private step(animal: Animal, wanted: WorldPoint, secondsPassed: number): number {
    const headingDegrees = this.turnedTowards(animal, wanted.x - animal.position.x, wanted.z - animal.position.z, secondsPassed);
    const spot = { x: wanted.x, z: wanted.z };
    const PARTS = [0, 1];
    for (const partNumber of PARTS) {
      for (const thing of this.movingThings) {
        const part = circlesOf(animal, spot, headingDegrees)[partNumber];
        const metres = metresBetween(thing, part);
        const tooNear = thing.radius + part.radius - metres;
        if (tooNear <= 0 || metres === 0) continue;
        spot.x += ((part.x - thing.x) / metres) * tooNear;
        spot.z += ((part.z - thing.z) / metres) * tooNear;
      }
    }
    // What stands still comes last: a vehicle must not push it into a wall.
    for (const partNumber of PARTS) {
      const part = circlesOf(animal, spot, headingDegrees)[partNumber];
      const pushed = this.pushedOutOfSolids(part);
      spot.x += pushed.x - part.x;
      spot.z += pushed.z - part.z;
    }
    // Caught between the two there is no way on. One that is in a vehicle already may still get out of it.
    if (this.isInAMovingThing(animal, spot, headingDegrees) && !this.isInAMovingThing(animal, animal.position)) return 0;
    const movedMetres = metresBetween(spot, animal.position);
    animal.position.set(spot.x, 0, spot.z);
    animal.headingDegrees = headingDegrees;
    return movedMetres;
  }

  /** Keeps count of how long an animal has been held up. True when it has had enough. */
  private givesUp(animal: Animal, nearerMetres: number, wantedMetres: number, secondsPassed: number): boolean {
    animal.secondsHeldUp = nearerMetres < wantedMetres * 0.3 ? animal.secondsHeldUp + secondsPassed : 0;
    return animal.secondsHeldUp > streetAnimals.givesUpAfterSeconds;
  }

  /** How far along its road an animal is, 0 to 1, and what share of that road it roams. */
  private placeOnTheirRoad(animal: Animal): { alongShare: number; roamShare: number } {
    const from = this.network.points[animal.fromPoint];
    const to = this.network.points[animal.toPoint];
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const alongShare = ((animal.position.x - from.x) * (to.x - from.x) + (animal.position.z - from.z) * (to.z - from.z)) / (length * length);
    return { alongShare, roamShare: animal.kind.roamMetres / length };
  }

  /** Works out which animals are nearest, and takes away the figures of the others. */
  private pickNearestAnimals(player: WorldPoint): void {
    const distanceOf = (animal: Animal) => Math.hypot(animal.position.x - player.x, animal.position.z - player.z);
    const nearest = this.animals
      .filter((animal) => distanceOf(animal) <= drawing.activeWithinMetres)
      .sort((one, other) => distanceOf(one) - distanceOf(other))
      .slice(0, drawing.drawnAtMostAnimals);
    const stillDrawn = new Set(nearest);
    for (const animal of this.nearestAnimals) {
      if (stillDrawn.has(animal) || !animal.figure) continue;
      this.scene.remove(animal.figure.group);
      animal.figure.dispose();
      animal.figure = null;
    }
    for (const animal of nearest) {
      if (animal.figure) continue;
      // It was put on its road without knowing what stands there; now that it comes into view, it is known.
      if (animal.staysAtMetres === null && this.isInSomething(animal, animal.position)) {
        const { alongShare, roamShare } = this.placeOnTheirRoad(animal);
        const spot = this.freeSpotOnTheirRoad(animal, alongShare, roamShare);
        const pushed = this.pushedOutOfSolids(circlesOf(animal, spot)[0]);
        animal.position.set(pushed.x, 0, pushed.z);
        animal.walkingTo = null;
      }
      animal.chase = null;
      animal.wayHome = [];
      animal.makingWay = null;
      animal.figure = new AnimalFigure(animal.kindId, animal.kind, animal.coat);
      this.scene.add(animal.figure.group);
    }
    this.nearestAnimals = nearest;
  }

  /**
   * `hourOfDay` is the game clock: dogs are up at night, cows by day (street-animals.json → walkChanceByHour).
   * `canBark` is false while a menu is up. `movingThings`: every vehicle that is not part of the map, and whoever stands about.
   */
  update(secondsPassed: number, player: WorldPoint, hourOfDay: number, vehicles: VehicleOnTheMove[], canBark: boolean, movingThings: Circle[]): void {
    this.movingThings = movingThings;
    this.secondsUntilRecheck -= secondsPassed;
    if (this.secondsUntilRecheck <= 0) {
      this.secondsUntilRecheck = drawing.recheckEverySeconds;
      this.pickNearestAnimals(player);
    }
    for (const animal of this.nearestAnimals) {
      const stays = animal.staysAtMetres !== null;
      const isOnItsFeet = animal.walkingTo !== null || animal.chase !== null;
      this.movingThings = isOnItsFeet ? [...movingThings, ...this.nearestAnimals.flatMap((other) => (other === animal ? [] : circlesOf(other, other.position)))] : movingThings;
      if (!stays) this.sizeUpFastVehicles(animal, vehicles);
      if (animal.makingWay) this.getOutOfTheWay(animal, animal.makingWay, secondsPassed);
      if (animal.chase) this.runAfter(animal, animal.chase, secondsPassed, vehicles);
      else if (animal.walkingTo) this.walk(animal, animal.walkingTo, secondsPassed, player);
      else if (!stays) this.rest(animal, secondsPassed, hourOfDay);
      this.maybeBark(animal, secondsPassed, player, canBark);
      animal.seconds += secondsPassed;
      this.pose(animal, secondsPassed);
    }
  }

  /** Stays put; when the rest is over it either sets off for another spot on its road or settles for another rest. */
  private rest(animal: Animal, secondsPassed: number, hourOfDay: number): void {
    animal.restSecondsLeft -= secondsPassed;
    if (animal.restSecondsLeft > 0) return;
    const { kind, random } = animal;
    if (random.next() >= shareOutAt(kind.walkChanceByHour, hourOfDay)) {
      animal.restSecondsLeft = random.between(kind.restSeconds.min, kind.restSeconds.max);
      return;
    }
    const { alongShare, roamShare } = this.placeOnTheirRoad(animal);
    animal.walkingTo = this.freeSpotOnTheirRoad(animal, THREE.MathUtils.clamp(alongShare + random.between(-roamShare, roamShare), 0, 1), roamShare);
    animal.isLyingDown = false;
  }

  /** Done walking: stands or lies down where it is, for a while. */
  private settle(animal: Animal): void {
    const { kind, random } = animal;
    animal.walkingTo = null;
    animal.isHurrying = false;
    animal.wayHome = [];
    animal.secondsHeldUp = 0;
    animal.restSecondsLeft = random.between(kind.restSeconds.min, kind.restSeconds.max);
    animal.isLyingDown = random.next() < kind.liesDownChance;
  }

  /** Ambles towards the spot it chose, turning to face the way it goes; waits rather than walk into the player. */
  private walk(animal: Animal, walkingTo: WorldPoint, secondsPassed: number, player: WorldPoint): void {
    const gapX = walkingTo.x - animal.position.x;
    const gapZ = walkingTo.z - animal.position.z;
    const gap = Math.hypot(gapX, gapZ);
    if (gap <= streetAnimals.arriveWithinMetres) {
      if (animal.wayHome.length > 0) animal.walkingTo = animal.wayHome.pop()!;
      else this.settle(animal);
      return;
    }
    const stepMetres = Math.min(gap, (animal.isHurrying ? animal.kind.horn.hurryMetresPerSecond : animal.speed) * secondsPassed);
    const nextX = animal.position.x + (gapX / gap) * stepMetres;
    const nextZ = animal.position.z + (gapZ / gap) * stepMetres;
    const nextSpot = { x: nextX, z: nextZ };
    // Waiting is for walking into the player; away from them it may always go.
    const isComingNearer = Math.hypot(nextX - player.x, nextZ - player.z) < Math.hypot(animal.position.x - player.x, animal.position.z - player.z);
    if (isComingNearer && circlesOf(animal, nextSpot).some((part) => Math.hypot(part.x - player.x, part.z - player.z) < part.radius + streetAnimals.keepClearOfPlayerMetres)) return;
    const movedMetres = this.step(animal, nextSpot, secondsPassed);
    animal.stridePhase += (movedMetres / animal.kind.strideMetres) * Math.PI;
    if (this.givesUp(animal, gap - metresBetween(walkingTo, animal.position), stepMetres, secondsPassed)) this.settle(animal);
  }

  /** Its heading after turning towards something for one frame. */
  private turnedTowards(animal: Animal, gapX: number, gapZ: number, secondsPassed: number): number {
    // The short way round, e.g. from 350° to 10° is +20°, not -340°.
    const wantedDegrees = (Math.atan2(gapX, -gapZ) * 180) / Math.PI;
    const turnDegrees = ((((wantedDegrees - animal.headingDegrees + 180) % 360) + 360) % 360) - 180;
    const turnAllowed = streetAnimals.turnDegreesPerSecond * secondsPassed;
    return animal.headingDegrees + THREE.MathUtils.clamp(turnDegrees, -turnAllowed, turnAllowed);
  }

  /** A horn blown near them: those in its way get up and go to the side, sooner or later; some could not care less. */
  hearHorn(horn: HornBlown): void {
    const forward = directionOfHeading(horn.headingDegrees);
    for (const animal of this.nearestAnimals) {
      const { heardWithinMetres, heedsItChance, reactsAfterSeconds, asideMetres } = animal.kind.horn;
      const [offsetX, offsetZ] = [animal.position.x - horn.x, animal.position.z - horn.z];
      const isAhead = offsetX * forward.x + offsetZ * forward.z > -animal.kind.bodyLengthMetres;
      const besideMetres = Math.abs(-offsetX * forward.z + offsetZ * forward.x);
      // One on its way home from a chase is moving anyhow, and only that way leads it round the houses.
      if (animal.staysAtMetres !== null || animal.chase || animal.wayHome.length > 0 || animal.makingWay || !isAhead || Math.hypot(offsetX, offsetZ) > heardWithinMetres || besideMetres > asideMetres) continue;
      if (animal.random.next() >= heedsItChance) continue;
      animal.makingWay = { inSeconds: animal.random.between(reactsAfterSeconds.min, reactsAfterSeconds.max), to: this.spotOutOfTheWay(animal, horn) };
    }
  }

  /** To the side of the vehicle that is nearer, as long as its road is wide enough there; else to the other. */
  private spotOutOfTheWay(animal: Animal, horn: HornBlown): WorldPoint {
    const from = this.network.points[animal.fromPoint];
    const to = this.network.points[animal.toPoint];
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const along = { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    // Measured across the road from its middle, to one side positive.
    const acrossOf = (spot: WorldPoint) => -(spot.x - from.x) * along.z + (spot.z - from.z) * along.x;
    const halfWidth = this.network.neighbours[animal.fromPoint].find((link) => link.point === animal.toPoint)?.clearHalfWidth ?? 0;
    const edgeMetres = Math.max(0, halfWidth - animal.kind.solidRadiusMetres * animal.kind.horn.edgeShareOfRadius);
    const { asideMetres } = animal.kind.horn;
    const [vehicleAcross, ownAcross] = [acrossOf(horn), acrossOf(animal.position)];
    const sides = [asideMetres, -asideMetres]
      .map((aside) => THREE.MathUtils.clamp(vehicleAcross + aside, -edgeMetres, edgeMetres))
      .sort((one, other) => Math.abs(one - ownAcross) - Math.abs(other - ownAcross));
    const clearOf = (across: number) => Math.abs(across - vehicleAcross);
    const across = sides.find((side) => clearOf(side) >= asideMetres * animal.kind.horn.clearEnoughShare) ?? (clearOf(sides[0]) >= clearOf(sides[1]) ? sides[0] : sides[1]);
    const alongMetres = (animal.position.x - from.x) * along.x + (animal.position.z - from.z) * along.z;
    return { x: from.x + along.x * alongMetres - along.z * across, z: from.z + along.z * alongMetres + along.x * across };
  }

  private getOutOfTheWay(animal: Animal, makingWay: NonNullable<Animal['makingWay']>, secondsPassed: number): void {
    makingWay.inSeconds -= secondsPassed;
    if (makingWay.inSeconds > 0) return;
    animal.walkingTo = makingWay.to;
    animal.wayHome = [];
    animal.isHurrying = true;
    animal.isLyingDown = false;
    animal.makingWay = null;
  }

  /** Something goes by fast: some dogs cannot let that pass. */
  private sizeUpFastVehicles(animal: Animal, vehicles: VehicleOnTheMove[]): void {
    const { chases } = animal.kind;
    if (!chases || animal.chase) return;
    const near = vehicles.filter((vehicle) => Math.hypot(vehicle.x - animal.position.x, vehicle.z - animal.position.z) < chases.noticesWithinMetres);
    for (const vehicleId of animal.sizedUpVehicleIds) if (!near.some((vehicle) => vehicle.id === vehicleId)) animal.sizedUpVehicleIds.delete(vehicleId);
    // Only one that has just gone past: running at one that is still coming would end under its wheels.
    const hasGonePast = (vehicle: VehicleOnTheMove) => (animal.position.x - vehicle.x) * vehicle.travelX + (animal.position.z - vehicle.z) * vehicle.travelZ < -vehicle.lengthMetres / 2;
    const fastOne = near.find((vehicle) => vehicle.metresPerSecond >= chases.fastFromMetresPerSecond && !animal.sizedUpVehicleIds.has(vehicle.id) && hasGonePast(vehicle));
    if (!fastOne) return;
    animal.sizedUpVehicleIds.add(fastOne.id);
    const { random } = animal;
    if (random.next() >= chases.chance || this.nearestAnimals.filter((other) => other.chase).length >= chases.atMostTogether) return;
    animal.chase = { vehicleId: fastOne.id, secondsLeft: random.between(chases.seconds.min, chases.seconds.max), from: { x: animal.position.x, z: animal.position.z }, side: random.next() < 0.5 ? -1 : 1 };
    animal.isLyingDown = false;
    animal.makingWay = null;
    animal.wayHome = [{ x: animal.position.x, z: animal.position.z }];
    animal.secondsUntilBark = 0;
  }

  /** Runs behind the vehicle until it is out of breath, too far from home, or the vehicle has stopped being fun. Never in front of it. */
  private runAfter(animal: Animal, chase: NonNullable<Animal['chase']>, secondsPassed: number, vehicles: VehicleOnTheMove[]): void {
    const chases = animal.kind.chases!;
    chase.secondsLeft -= secondsPassed;
    const vehicle = vehicles.find((each) => each.id === chase.vehicleId);
    const metresFromHome = Math.hypot(animal.position.x - chase.from.x, animal.position.z - chase.from.z);
    if (!vehicle || chase.secondsLeft <= 0 || metresFromHome > chases.givesUpAfterMetres || vehicle.metresPerSecond < chases.fastFromMetresPerSecond * chases.boredBelowShareOfFast) {
      this.trotHome(animal);
      return;
    }
    const behindMetres = vehicle.lengthMetres / 2 + chases.behindMetres;
    const besideMetres = (chase.side * vehicle.widthMetres) / 2;
    const gapX = vehicle.x - vehicle.travelX * behindMetres - vehicle.travelZ * besideMetres - animal.position.x;
    const gapZ = vehicle.z - vehicle.travelZ * behindMetres + vehicle.travelX * besideMetres - animal.position.z;
    const gap = Math.hypot(gapX, gapZ);
    if (gap < streetAnimals.arriveWithinMetres) return;
    const stepMetres = Math.min(gap, chases.runMetresPerSecond * secondsPassed);
    const nextSpot = { x: animal.position.x + (gapX / gap) * stepMetres, z: animal.position.z + (gapZ / gap) * stepMetres };
    // Another vehicle comes between: let it pass.
    if (vehicles.some((other) => other !== vehicle && Math.hypot(other.x - nextSpot.x, other.z - nextSpot.z) < other.lengthMetres / 2 + animal.kind.solidRadiusMetres)) return;
    const movedMetres = this.step(animal, nextSpot, secondsPassed);
    // A fence or a wall between them: the fun is over.
    if (this.givesUp(animal, movedMetres, stepMetres, secondsPassed)) {
      this.trotHome(animal);
      return;
    }
    const lastMark = animal.wayHome[animal.wayHome.length - 1];
    if (metresBetween(animal.position, lastMark) > chases.strideMetres * 2) animal.wayHome.push({ x: animal.position.x, z: animal.position.z });
    animal.stridePhase += (movedMetres / chases.strideMetres) * Math.PI;
  }

  /** Back over the ground it came, spot by spot. */
  private trotHome(animal: Animal): void {
    animal.chase = null;
    animal.secondsHeldUp = 0;
    animal.walkingTo = animal.wayHome.pop() ?? null;
    animal.isHurrying = true;
  }

  private maybeBark(animal: Animal, secondsPassed: number, player: WorldPoint, canBark: boolean): void {
    const { bark } = animal.kind;
    if (!bark) return;
    animal.secondsSinceBark += secondsPassed;
    animal.secondsUntilBark -= secondsPassed;
    if (animal.secondsUntilBark > 0) return;
    const every = animal.chase ? bark.chasingEverySeconds : bark.idleEverySeconds;
    animal.secondsUntilBark = animal.random.between(every.min, every.max);
    if (!animal.chase && !animal.barksForNoReason) return;
    animal.secondsSinceBark = 0;
    const loudnessShare = 1 - Math.hypot(animal.position.x - player.x, animal.position.z - player.z) / bark.heardWithinMetres;
    if (canBark && loudnessShare > 0) soundBark(bark, animal.pitchHz, loudnessShare);
  }

  /** Puts the drawn figure where the animal is: on the road or up on a pavement, walking, standing or lying down. */
  private pose(animal: Animal, secondsPassed: number): void {
    const figure = animal.figure;
    if (!figure) return;
    placeFigure(figure.group, animal.position, this.footingAt(animal.position.x, animal.position.z) + (animal.staysAtMetres ?? 0), secondsPassed);
    figure.group.rotation.y = -THREE.MathUtils.degToRad(animal.headingDegrees);
    const { chases, bark } = animal.kind;
    const isWalking = animal.walkingTo !== null || animal.chase !== null;
    const barkShare = bark ? Math.max(0, 1 - animal.secondsSinceBark / bark.headTossSeconds) : 0;
    figure.pose(animal.isLyingDown && !isWalking, isWalking, animal.stridePhase, animal.seconds, barkShare, animal.chase && chases ? THREE.MathUtils.degToRad(chases.legSwingDegrees) : undefined);
  }

  /** The nearby animals as circles, for traffic and people to keep out of. */
  circles(): Circle[] {
    return this.nearestAnimals.flatMap((animal) => circlesOf(animal, animal.position));
  }

  /** Outlines of the nearby animals, for the player to bump into. */
  outlines(): WorldPoint[][] {
    return this.nearestAnimals.map((animal) => {
      const { bodyLengthMetres, bodyWidthMetres, headReachMetres } = animal.kind;
      // From the tail to the tip of the nose, so its middle is ahead of the middle of the body.
      return rectangle(spotAhead(animal.position, animal.headingDegrees, (headReachMetres - bodyLengthMetres / 2) / 2), animal.headingDegrees, headReachMetres + bodyLengthMetres / 2, bodyWidthMetres);
    });
  }
}

// Overlapping by less than this is touching.
const TOUCHES_METRES = 0.03;
const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(one.x - other.x, one.z - other.z);

/** The spot this far in front of where the animal is, or would be. */
function spotAhead(position: WorldPoint, headingDegrees: number, metres: number): WorldPoint {
  const facing = directionOfHeading(headingDegrees);
  return { x: position.x + facing.x * metres, z: position.z + facing.z * metres };
}

/** What is solid of an animal at a spot: its body, and its head in front of that. */
function circlesOf(animal: Animal, position: WorldPoint, headingDegrees = animal.headingDegrees): Circle[] {
  const { solidRadiusMetres, bodyWidthMetres, headReachMetres } = animal.kind;
  const headRadius = bodyWidthMetres / 2;
  return [
    { x: position.x, z: position.z, radius: solidRadiusMetres },
    { ...spotAhead(position, headingDegrees, headReachMetres - headRadius), radius: headRadius },
  ];
}
