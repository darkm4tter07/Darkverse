// The animals that share the street: cows standing or sitting in the road, street dogs lying at
// the edge and trotting about. Generated from data/config/street-animals.json, the same every
// time for the same seed. Each has a home stretch of road and never leaves it: it rests, ambles
// to another spot on that road, rests again. Like people, only the nearest few are drawn and move.
// They are solid (traffic and people go round them) and nothing in the game can hurt them.
// How they look and move their legs is in animalDrawing.ts.

import * as THREE from 'three';
import { streetAnimals } from '../config/worldConfig';
import { rectangle, type Circle } from '../player/collision';
import type { StreetAnimalKind } from '../schema/storySchemas';
import type { WorldPoint } from '../world/projection';
import type { GroundHeight } from '../world/raisedGround';
import { directionOfHeading } from '../world/viewAngles';
import { SeededRandom } from '../world/seededRandom';
import { AnimalFigure } from './animalDrawing';
import { shareOutAt } from './dayRhythm';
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
}

export class StreetAnimals {
  private readonly animals: Animal[] = [];
  // The animals being drawn right now: the nearest ones, picked again every so often.
  private nearestAnimals: Animal[] = [];
  private secondsUntilRecheck = 0;
  // Vehicles parked near the player, looked up again with the nearest animals.
  private parkedNearby: Circle[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly network: RoadNetwork,
    /** How high whoever stands at a spot stands: on the drawn road, or up on a pavement. */
    private readonly footingAt: GroundHeight,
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
          seconds: count,
          random,
          figure: null,
        };
        const start = this.spotOnTheirRoad(animal, random.next());
        animal.position.set(start.x, 0, start.z);
        this.animals.push(animal);
      }
    }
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

  /** The same, but clear of parked vehicles: a few other spots are tried first, no more than `shareAround` of the road away. */
  private freeSpotOnTheirRoad(animal: Animal, alongShare: number, shareAround: number): WorldPoint {
    const TRIES = 8;
    let spot = this.spotOnTheirRoad(animal, alongShare);
    for (let attempt = 0; attempt < TRIES && this.isInAParkedVehicle(animal, spot); attempt++) {
      spot = this.spotOnTheirRoad(animal, THREE.MathUtils.clamp(alongShare + animal.random.between(-shareAround, shareAround), 0, 1));
    }
    return spot;
  }

  private isInAParkedVehicle(animal: Animal, spot: WorldPoint): boolean {
    return circlesOf(animal, spot).some((part) => this.parkedNearby.some((vehicle) => Math.hypot(vehicle.x - part.x, vehicle.z - part.z) < vehicle.radius + part.radius));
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
      // It was put on its road without knowing what is parked there; now that it comes into view, it is known.
      if (this.isInAParkedVehicle(animal, animal.position)) {
        const { alongShare, roamShare } = this.placeOnTheirRoad(animal);
        const spot = this.freeSpotOnTheirRoad(animal, alongShare, roamShare);
        animal.position.set(spot.x, 0, spot.z);
        animal.walkingTo = null;
      }
      animal.figure = new AnimalFigure(animal.kindId, animal.kind, animal.coat);
      this.scene.add(animal.figure.group);
    }
    this.nearestAnimals = nearest;
  }

  /** `hourOfDay` is the game clock: dogs are up at night, cows by day (street-animals.json → walkChanceByHour). */
  update(secondsPassed: number, player: WorldPoint, hourOfDay: number, parkedVehicles: () => Circle[]): void {
    this.secondsUntilRecheck -= secondsPassed;
    if (this.secondsUntilRecheck <= 0) {
      this.secondsUntilRecheck = drawing.recheckEverySeconds;
      this.parkedNearby = parkedVehicles().filter((circle) => Math.hypot(circle.x - player.x, circle.z - player.z) < drawing.activeWithinMetres * 1.5);
      this.pickNearestAnimals(player);
    }
    for (const animal of this.nearestAnimals) {
      if (animal.walkingTo) this.walk(animal, animal.walkingTo, secondsPassed, player);
      else this.rest(animal, secondsPassed, hourOfDay);
      animal.seconds += secondsPassed;
      this.pose(animal);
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
    animal.restSecondsLeft = random.between(kind.restSeconds.min, kind.restSeconds.max);
    animal.isLyingDown = random.next() < kind.liesDownChance;
  }

  /** Ambles towards the spot it chose, turning to face the way it goes; waits rather than walk into the player. */
  private walk(animal: Animal, walkingTo: WorldPoint, secondsPassed: number, player: WorldPoint): void {
    const gapX = walkingTo.x - animal.position.x;
    const gapZ = walkingTo.z - animal.position.z;
    const gap = Math.hypot(gapX, gapZ);
    if (gap <= streetAnimals.arriveWithinMetres) {
      this.settle(animal);
      return;
    }
    const stepMetres = Math.min(gap, animal.speed * secondsPassed);
    const nextX = animal.position.x + (gapX / gap) * stepMetres;
    const nextZ = animal.position.z + (gapZ / gap) * stepMetres;
    const nextSpot = { x: nextX, z: nextZ };
    if (circlesOf(animal, nextSpot).some((part) => Math.hypot(part.x - player.x, part.z - player.z) < part.radius + streetAnimals.keepClearOfPlayerMetres)) return;
    // Something is parked in the way: this is as far as it goes. One that is in a vehicle already may walk out.
    if (this.isInAParkedVehicle(animal, nextSpot) && !this.isInAParkedVehicle(animal, animal.position)) {
      this.settle(animal);
      return;
    }
    animal.position.set(nextX, 0, nextZ);
    animal.stridePhase += (stepMetres / animal.kind.strideMetres) * Math.PI;
    // The short way round, e.g. from 350° to 10° is +20°, not -340°.
    const wantedDegrees = (Math.atan2(gapX, -gapZ) * 180) / Math.PI;
    const turnDegrees = ((((wantedDegrees - animal.headingDegrees + 180) % 360) + 360) % 360) - 180;
    const turnAllowed = streetAnimals.turnDegreesPerSecond * secondsPassed;
    animal.headingDegrees += THREE.MathUtils.clamp(turnDegrees, -turnAllowed, turnAllowed);
  }

  /** Puts the drawn figure where the animal is: on the road or up on a pavement, walking, standing or lying down. */
  private pose(animal: Animal): void {
    const figure = animal.figure;
    if (!figure) return;
    figure.group.position.copy(animal.position).setY(this.footingAt(animal.position.x, animal.position.z));
    figure.group.rotation.y = -THREE.MathUtils.degToRad(animal.headingDegrees);
    const isWalking = animal.walkingTo !== null;
    figure.pose(animal.isLyingDown && !isWalking, isWalking, animal.stridePhase, animal.seconds);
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
      return rectangle(spotAhead(animal, animal.position, (headReachMetres - bodyLengthMetres / 2) / 2), animal.headingDegrees, headReachMetres + bodyLengthMetres / 2, bodyWidthMetres);
    });
  }
}

/** The spot this far in front of where the animal is, or would be. */
function spotAhead(animal: Animal, position: WorldPoint, metres: number): WorldPoint {
  const facing = directionOfHeading(animal.headingDegrees);
  return { x: position.x + facing.x * metres, z: position.z + facing.z * metres };
}

/** What is solid of an animal at a spot: its body, and its head in front of that. */
function circlesOf(animal: Animal, position: WorldPoint): Circle[] {
  const { solidRadiusMetres, bodyWidthMetres, headReachMetres } = animal.kind;
  const headRadius = bodyWidthMetres / 2;
  return [
    { x: position.x, z: position.z, radius: solidRadiusMetres },
    { ...spotAhead(animal, position, headReachMetres - headRadius), radius: headRadius },
  ];
}
