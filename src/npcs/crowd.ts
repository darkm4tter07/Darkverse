// The people walking the galis: generated from data/config/npc-spawns.json (how many,
// where) and npc-types.json (names, looks, pace, what they say), the same every time
// for the same seed: the listed spawns, plus residents for every building on the map.
// They wander the walking network built by the map builder. Only the nearest few are
// drawn and moved (npc-spawns.json → drawing); the rest wait, unseen, where they are.

import * as THREE from 'three';
import { npcSpawns, npcTypes } from '../config/worldConfig';
import { buildCharacterFigure, type CharacterFigure } from '../player/characterModel';
import { graphicsLevel } from '../game/graphicsPreferences';
import type { CharacterLooks } from '../player/characterLooks';
import { rectangle, type Circle } from '../player/collision';
import { toWorld, type WorldPoint } from '../world/projection';
import { SeededRandom } from '../world/seededRandom';
import { placeInQueue, shareOutAt } from './dayRhythm';
import { isVehicleFacingLine, newCrossing, vehicleComingAt, type Crossing, type ShownHand, type VehicleOnTheMove } from './roadCrossing';
import type { RoadNetwork } from './roadNetwork';
import type { GroundHeight } from '../world/raisedGround';

const { crowd: crowdRules, drawing: drawingRules, residents } = npcSpawns;
const crossingRules = crowdRules.crossing;
const stopRules = crowdRules.stops;

/** The compass heading from one spot to another: 0 = north, turning clockwise. */
function headingTowards(from: WorldPoint, to: WorldPoint): number {
  return (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180) / Math.PI;
}

/** A stop made on purpose: buying from a seller, or chatting with someone they met (npc-spawns.json → crowd → stops). */
interface PersonStop {
  /** Where they stand. */
  standAt: WorldPoint;
  /** What they look at while standing there: the seller, or the person they're talking to. */
  facing: WorldPoint;
  secondsLeft: number;
  /** The seller they're buying from, so nobody else queues on the same spot. */
  seller: WorldPoint | null;
  /** The person they're chatting with: when one of the two walks on, so does the other. */
  chattingWith: Person | null;
  /** How far they were from the spot a frame ago, to notice when something solid keeps them from reaching it; null on the first frame. */
  gapMetresLastFrame: number | null;
}

/** Looks for one person of a kind, picked from npc-types.json; the same every time for the same seed text. */
export function randomLooksOf(typeId: string, name: string, seedText: string): CharacterLooks {
  const looks = npcTypes.types[typeId].looks;
  const random = new SeededRandom(seedText);
  const pick = <Item>(list: Item[]) => list[Math.floor(random.next() * list.length)];
  return {
    name,
    bodyType: pick(looks.bodyTypes),
    skinColour: pick(looks.skinColours),
    hairStyle: pick(looks.hairStyles),
    hairColour: pick(looks.hairColours),
    shirtColour: pick(looks.shirtColours),
    trouserColour: pick(looks.trouserColours),
  };
}

export interface Person {
  /** Their place in the list of everyone; part of the seed for their looks. */
  number: number;
  name: string;
  typeId: string;
  position: THREE.Vector3;
  headingDegrees: number;
  figure: CharacterFigure | null;
  // Where they're walking: from one network point to a neighbouring one.
  fromPoint: number;
  toPoint: number;
  progress: number;
  // Which edge of the road they walk along and how near it: -1 far left … 1 far right (see crowd.walkingBandShareOfHalfWidth).
  sideShare: number;
  speed: number;
  pauseSecondsLeft: number;
  /** How long they've been trying to walk and getting nowhere; long enough and they turn back. */
  secondsBlocked: number;
  stridePhase: number;
  random: SeededRandom;
  isTalking: boolean;
  /** Set from the moment they stop at the edge to cross a road until they're on the far side. */
  crossing: Crossing | null;
  /** The parked vehicles and poles close enough to walk into; looked up again whenever the nearest people are picked. */
  fixedThingsNearby: Circle[];
  /** Their place in the day's rhythm (see dayRhythm.ts): they are out while their kind's share for the hour is above it. */
  queuePlace: number;
  /** Whether they're out on the street at this hour; null until first looked at. */
  isOut: boolean | null;
  /** Set while they stand somewhere on purpose (buying, chatting); null while they're just walking. */
  stop: PersonStop | null;
  /** No new stop until this runs out, so nobody stops at every stall in the row. */
  secondsUntilNextStop: number;
  /** The shopkeepers and vendors close enough to walk over to; looked up with fixedThingsNearby. */
  sellersNearby: WorldPoint[];
  /** The seller and the walker they last came close to: each is asked about only once per meeting. */
  sellerLastPassed: WorldPoint | null;
  personLastMet: Person | null;
}

/** What nobody can walk through. */
export interface SolidThings {
  /** Parked vehicles and poles. There are thousands, so this is only asked for now and then, not every frame. */
  fixed: () => Circle[];
  /** Traffic, the player's vehicle and other things that can move. */
  moving: Circle[];
}

/** The shopkeepers and thela vendors of the loaded map, where a passer-by may stop to buy. Asked for only now and then, like the fixed things. */
export type SellersNearby = () => WorldPoint[];

export class Crowd {
  readonly people: Person[] = [];
  private readonly points: WorldPoint[];
  private readonly neighbours: RoadNetwork['neighbours'];
  // The people being drawn right now: the nearest ones, picked again every so often.
  private nearestPeople: Person[] = [];
  private secondsUntilRecheck = 0;

  constructor(
    private readonly scene: THREE.Scene,
    network: RoadNetwork,
    buildingCount: number,
    private readonly groundHeightAt: GroundHeight,
  ) {
    this.points = network.points;
    this.neighbours = network.neighbours;
    this.populate(buildingCount);
  }

  /** Creates everyone: the spawns listed in npc-spawns.json, then the residents, each from their own seeded random numbers. */
  private populate(buildingCount: number): void {
    // Only points that lead somewhere, so nobody starts stuck on a lone point.
    const pointsWithRoads = this.points.map((point, index) => ({ point, index })).filter(({ index }) => this.neighbours[index].length > 0);

    for (const spawn of npcSpawns.spawns) {
      const centre = toWorld(spawn.near.lat, spawn.near.lon);
      const startingPoints = pointsWithRoads.filter(({ point }) => Math.hypot(point.x - centre.x, point.z - centre.z) <= spawn.radiusMetres);
      for (let count = 0; count < spawn.count && startingPoints.length > 0; count++) {
        const random = new SeededRandom(`${npcSpawns.seed}:${this.people.length}`);
        this.addPerson(spawn.type, startingPoints[Math.floor(random.next() * startingPoints.length)].index, random);
      }
    }

    const residentCount = pointsWithRoads.length > 0 ? Math.round(buildingCount * residents.peoplePerBuilding) : 0;
    const roads = pointsWithRoads.flatMap(({ index }) => this.neighbours[index].map((neighbour) => ({ fromPoint: index, toPoint: neighbour.point })));
    const roadLengths = roads.map((road) => Math.hypot(this.points[road.toPoint].x - this.points[road.fromPoint].x, this.points[road.toPoint].z - this.points[road.fromPoint].z));
    for (let count = 0; count < residentCount; count++) {
      const random = new SeededRandom(`${npcSpawns.seed}:resident:${count}`);
      const typeId = random.pickWeighted(
        residents.mix.map((option) => option.value),
        residents.mix.map((option) => option.weight),
      );
      // By length of road, not by point: points sit close together at junctions and bends, and picking
      // a point gave every short stretch there as many people as a long straight road (dozens in one spot).
      const startRoad = random.pickWeighted(roads, roadLengths);
      this.addPerson(typeId, startRoad.fromPoint, random, startRoad.toPoint);
    }
  }

  /** `towardsPoint`: the neighbouring point they start out walking to; left out, one is picked for them. */
  private addPerson(typeId: string, startPoint: number, random: SeededRandom, towardsPoint?: number): void {
    const type = npcTypes.types[typeId];
    const pick = <Item>(list: Item[]) => list[Math.floor(random.next() * list.length)];
    const person: Person = {
      number: this.people.length,
      name: pick(type.names),
      typeId,
      position: new THREE.Vector3(this.points[startPoint].x, 0, this.points[startPoint].z),
      headingDegrees: 0,
      figure: null,
      fromPoint: startPoint,
      toPoint: towardsPoint ?? pick(this.neighbours[startPoint]).point,
      progress: random.next(),
      sideShare: random.between(-1, 1),
      speed: random.between(type.walkMetresPerSecond.min, type.walkMetresPerSecond.max),
      pauseSecondsLeft: 0,
      stridePhase: 0,
      random,
      isTalking: false,
      crossing: null,
      fixedThingsNearby: [],
      secondsBlocked: 0,
      queuePlace: placeInQueue(this.people.length),
      isOut: null,
      stop: null,
      // Part-way through a wait, or everyone near the player would stop to chat in the first minute.
      secondsUntilNextStop: random.between(0, stopRules.notAgainForSeconds.max),
      sellersNearby: [],
      sellerLastPassed: null,
      personLastMet: null,
    };
    // Start part-way along their first road, on their own side of it. Starting everyone on the
    // network point itself put several people on one spot, who then all walked out of it together.
    const start = this.spotOnTheirLine(person, false);
    person.position.set(start.x, 0, start.z);
    this.people.push(person);
  }

  /** Where a person should be right now: `progress` of the way along their road, off to their side of it. */
  private spotOnTheirLine(person: Person, isVehicleNear: boolean): { x: number; z: number; alongX: number; alongZ: number } {
    const from = this.points[person.fromPoint];
    const to = this.points[person.toPoint];
    const linkLength = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const alongX = (to.x - from.x) / linkLength;
    const alongZ = (to.z - from.z) / linkLength;
    const halfWidth = this.neighbours[person.fromPoint].find((neighbour) => neighbour.point === person.toPoint)?.halfWidth ?? 1;
    // People walk along the edges and leave the middle to vehicles; right at the edge while one is coming through.
    const roadEdge = Math.max(0, halfWidth - crowdRules.bodyWidthMetres / 2);
    const band = crowdRules.walkingBandShareOfHalfWidth;
    const ownShare = band.min + Math.abs(person.sideShare) * (band.max - band.min);
    const side = Math.sign(person.sideShare);
    let sideOffset = side * (isVehicleNear ? roadEdge : Math.min(roadEdge, halfWidth * ownShare));

    // Something parked on their line a few steps ahead: walk round it on the road side, like anyone would.
    const { lookAheadMetres, clearanceMetres } = crowdRules.goRound;
    const alongOf = (spot: WorldPoint) => (spot.x - from.x) * alongX + (spot.z - from.z) * alongZ;
    const acrossOf = (spot: WorldPoint) => -(spot.x - from.x) * alongZ + (spot.z - from.z) * alongX;
    const personAlong = alongOf(person.position);
    const thingsAhead = person.fixedThingsNearby
      .filter((thing) => alongOf(thing) > personAlong - thing.radius && alongOf(thing) < personAlong + lookAheadMetres + thing.radius)
      // From their edge of the road inwards, so each step round can only run into things not yet looked at.
      .sort((one, other) => side * (acrossOf(other) - acrossOf(one)));
    for (const thing of thingsAhead) {
      const roomNeeded = thing.radius + crowdRules.bodyWidthMetres / 2 + clearanceMetres;
      if (Math.abs(acrossOf(thing) - sideOffset) < roomNeeded) sideOffset = acrossOf(thing) - side * roomNeeded;
    }
    // Never off the far edge of the road, however much is parked on it.
    sideOffset = THREE.MathUtils.clamp(sideOffset, -roadEdge, roadEdge);
    return { x: from.x + alongX * linkLength * person.progress - alongZ * sideOffset, z: from.z + alongZ * linkLength * person.progress + alongX * sideOffset, alongX, alongZ };
  }

  /** Works out who the nearest people are, and takes away the figures of everyone else. */
  private pickNearestPeople(player: WorldPoint, hourOfDay: number, fixedThings: Circle[], sellers: WorldPoint[]): void {
    const distanceOf = (person: Person) => Math.hypot(person.position.x - player.x, person.position.z - player.z);
    const peopleInRange = this.people.filter((person) => distanceOf(person) <= npcSpawns.activeWithinMetres);
    const shareOutNow = new Map(Object.entries(npcTypes.types).map(([typeId, type]) => [typeId, shareOutAt(type.shareOutByHour, hourOfDay)]));
    for (const person of peopleInRange) {
      // Going in and coming out happens away from the player, so nobody appears or vanishes in front of them.
      if (person.isOut !== null && distanceOf(person) < npcSpawns.dayRhythm.changeOnlyBeyondMetres) continue;
      person.isOut = person.queuePlace < (shareOutNow.get(person.typeId) ?? 1);
    }
    const nearest = peopleInRange
      .filter((person) => person.isOut)
      .sort((one, other) => distanceOf(one) - distanceOf(other))
      .slice(0, graphicsLevel().drawnAtMostPeople);
    const stillDrawn = new Set(nearest);
    for (const person of this.nearestPeople) {
      // Someone mid-conversation stays, however the crowd around them shifts.
      if (stillDrawn.has(person) || !person.figure || person.isTalking) continue;
      this.scene.remove(person.figure.group);
      person.figure.dispose();
      person.figure = null;
    }
    this.nearestPeople = [...nearest, ...this.nearestPeople.filter((person) => person.isTalking && !stillDrawn.has(person))];
    for (const person of this.nearestPeople) {
      person.fixedThingsNearby = fixedThings.filter(
        (thing) => Math.hypot(thing.x - person.position.x, thing.z - person.position.z) <= crowdRules.noticeSolidThingsWithinMetres + thing.radius,
      );
      // Wider than the distance they notice a seller at, by as far as they may walk before the next look-up.
      const sellerReach = stopRules.atSellers.noticeWithinMetres + crowdRules.noticeSolidThingsWithinMetres;
      person.sellersNearby = sellers.filter((seller) => Math.hypot(seller.x - person.position.x, seller.z - person.position.z) <= sellerReach);
    }
  }

  /**
   * `hourOfDay` is the game clock, which decides who is out (see dayRhythm.ts);
   * `vehicles` are the vehicles driving nearby, which people step aside for;
   * `vehiclesOnTheMove` are the same traffic with its direction and speed, which people look at before crossing.
   */
  update(secondsPassed: number, player: WorldPoint, hourOfDay: number, vehicles: Circle[], vehiclesOnTheMove: VehicleOnTheMove[], solidThings: SolidThings, sellers: SellersNearby): void {
    this.secondsUntilRecheck -= secondsPassed;
    if (this.secondsUntilRecheck <= 0) {
      this.secondsUntilRecheck = drawingRules.recheckEverySeconds;
      this.pickNearestPeople(player, hourOfDay, solidThings.fixed(), sellers());
    }

    let figuresBuilt = 0;
    for (const person of this.nearestPeople) {
      if (!person.figure) {
        // Spread over a few frames: building many figures at once would make the game stutter.
        if (figuresBuilt >= drawingRules.newPeoplePerFrame) continue;
        figuresBuilt++;
        // A separate seeded stream from their walking, so looks don't change if walking rules do.
        person.figure = buildCharacterFigure(randomLooksOf(person.typeId, person.name, `${npcSpawns.seed}:looks:${person.name}:${person.typeId}:${person.number}`), npcTypes.types[person.typeId].heightShare);
        this.scene.add(person.figure.group);
      }
      const isVehicleNear = vehicles.some((vehicle) => Math.hypot(vehicle.x - person.position.x, vehicle.z - person.position.z) <= crowdRules.stepAsideForVehiclesMetres);
      const xBefore = person.position.x;
      const zBefore = person.position.z;
      const isWalking = this.move(person, secondsPassed, player, isVehicleNear, vehiclesOnTheMove);
      if (!person.isTalking) {
        this.keepOutOf(person.fixedThingsNearby, person);
        this.keepOutOf(solidThings.moving, person);
        if (isWalking) this.stepRoundOtherPeople(person);
        const movedX = person.position.x - xBefore;
        const movedZ = person.position.z - zBefore;
        this.turnTheWayTheyMoved(person, movedX, movedZ, secondsPassed);
        if (isWalking) this.turnBackIfBlocked(person, Math.hypot(movedX, movedZ), secondsPassed);
      }
      // People are steered on the flat map; only the figure that is drawn stands at the ground's real height.
      person.figure.group.position.copy(person.position).setY(this.groundHeightAt(person.position.x, person.position.z));
      person.figure.group.rotation.y = -THREE.MathUtils.degToRad(person.headingDegrees);
    }
    this.startChats();
  }

  /** Whether they're simply walking: free to stop for a seller or a chat. */
  private isFreeToStop(person: Person): boolean {
    return person.figure !== null && !person.stop && !person.crossing && !person.isTalking && person.secondsUntilNextStop <= 0;
  }

  /** A walker passing a shopkeeper or a thela sometimes turns customer: walks over and stands in front of the seller for a while. */
  private maybeStopAtSeller(person: Person): void {
    const { noticeWithinMetres, stopChance, standAwayMetres, seconds } = stopRules.atSellers;
    const seller = person.sellersNearby.find((candidate) => Math.hypot(candidate.x - person.position.x, candidate.z - person.position.z) <= noticeWithinMetres);
    if (!seller || seller === person.sellerLastPassed) return;
    // Asked once per pass, whatever the answer.
    person.sellerLastPassed = seller;
    if (!this.isFreeToStop(person) || person.random.next() >= stopChance) return;
    if (this.nearestPeople.some((other) => other.stop?.seller === seller)) return;
    const distance = Math.max(0.01, Math.hypot(person.position.x - seller.x, person.position.z - seller.z));
    // On the side they came from, which is the road side: sellers sit against the shops.
    const standAt = { x: seller.x + ((person.position.x - seller.x) / distance) * standAwayMetres, z: seller.z + ((person.position.z - seller.z) / distance) * standAwayMetres };
    person.stop = { standAt, facing: seller, secondsLeft: person.random.between(seconds.min, seconds.max), seller, chattingWith: null, gapMetresLastFrame: null };
  }

  /** Two walkers who come close sometimes stop where they are and talk, facing each other. */
  private startChats(): void {
    const { meetWithinMetres, stopChance, seconds } = stopRules.toChat;
    for (const [index, person] of this.nearestPeople.entries()) {
      for (const other of this.nearestPeople.slice(index + 1)) {
        if (Math.hypot(other.position.x - person.position.x, other.position.z - person.position.z) > meetWithinMetres) continue;
        if (person.personLastMet === other && other.personLastMet === person) continue;
        // Asked once per meeting, whatever the answer.
        person.personLastMet = other;
        other.personLastMet = person;
        if (!this.isFreeToStop(person) || !this.isFreeToStop(other) || person.random.next() >= stopChance) continue;
        const secondsLeft = person.random.between(seconds.min, seconds.max);
        const placeOf = (someone: Person) => ({ x: someone.position.x, z: someone.position.z });
        person.stop = { standAt: placeOf(person), facing: placeOf(other), secondsLeft, seller: null, chattingWith: other, gapMetresLastFrame: null };
        other.stop = { standAt: placeOf(other), facing: placeOf(person), secondsLeft, seller: null, chattingWith: person, gapMetresLastFrame: null };
      }
    }
  }

  /** Ends a stop; the person they were chatting with, if any, walks on too. */
  private endStop(person: Person): void {
    const partner = person.stop?.chattingWith;
    person.stop = null;
    person.secondsUntilNextStop = person.random.between(stopRules.notAgainForSeconds.min, stopRules.notAgainForSeconds.max);
    if (partner?.stop) this.endStop(partner);
  }

  /** Walks a person to the spot they chose and keeps them there, facing who they stopped for. Returns whether they walked this frame. */
  private keepTheirStop(person: Person, stop: PersonStop, secondsPassed: number, isVehicleNear: boolean): boolean {
    // The clock runs from the moment they decide, so a spot they can't reach never holds them for ever.
    stop.secondsLeft -= secondsPassed;
    const halfWidth = this.neighbours[person.fromPoint].find((neighbour) => neighbour.point === person.toPoint)?.halfWidth ?? 1;
    // In a narrow gali someone standing still holds up whatever comes through: they walk on at the edge instead.
    const mustMakeWay = isVehicleNear && halfWidth * 2 < stopRules.makeWayOnRoadsNarrowerThanMetres;
    if (stop.secondsLeft <= 0 || mustMakeWay) {
      this.endStop(person);
      return false;
    }
    const gapX = stop.standAt.x - person.position.x;
    const gapZ = stop.standAt.z - person.position.z;
    const gap = Math.hypot(gapX, gapZ);
    // Something solid in the way (a thela, a parked scooter) and they're getting no nearer: this is as close as it gets, so they stand here.
    const gotNearerBy = stop.gapMetresLastFrame === null ? Infinity : stop.gapMetresLastFrame - gap;
    if (gap > stopRules.arriveWithinMetres && gotNearerBy < person.speed * secondsPassed * crowdRules.blocked.belowShareOfPace) {
      stop.standAt = { x: person.position.x, z: person.position.z };
      return false;
    }
    stop.gapMetresLastFrame = gap;
    if (gap > stopRules.arriveWithinMetres) {
      const stepMetres = Math.min(gap, person.speed * secondsPassed);
      person.position.set(person.position.x + (gapX / gap) * stepMetres, 0, person.position.z + (gapZ / gap) * stepMetres);
      person.stridePhase += ((person.speed * secondsPassed) / crowdRules.strideMetres) * Math.PI;
      person.figure?.animate(person.stridePhase, 1);
      return true;
    }
    this.turnTowards(person, headingTowards(person.position, stop.facing), secondsPassed);
    person.figure?.animate(person.stridePhase, 0);
    return false;
  }

  /** Returns whether they tried to walk this frame (not talking, pausing or waiting for the player to pass). */
  private move(person: Person, secondsPassed: number, player: WorldPoint, isVehicleNear: boolean, vehiclesOnTheMove: VehicleOnTheMove[]): boolean {
    const playerDistance = Math.hypot(person.position.x - player.x, person.position.z - player.z);
    // Every frame, because a figure built again (they went out of sight and came back) starts with both arms down.
    person.figure?.showHand(person.isTalking ? null : (person.crossing?.handArm ?? null));
    if (person.isTalking) {
      // Turn to face the player while talking.
      person.headingDegrees = headingTowards(person.position, player);
      person.figure?.animate(person.stridePhase, 0);
      return false;
    }
    // Before the stop-for-the-player rule: someone a driver has stopped for mustn't stand there holding the traffic up.
    if (person.crossing && person.crossing.step !== 'walkingAcross') {
      this.waitToCross(person, person.crossing, secondsPassed, isVehicleNear, vehiclesOnTheMove);
      return false;
    }
    if (person.stop) return this.keepTheirStop(person, person.stop, secondsPassed, isVehicleNear);
    person.secondsUntilNextStop = Math.max(0, person.secondsUntilNextStop - secondsPassed);
    if (person.pauseSecondsLeft > 0 || playerDistance < crowdRules.stopForPlayerMetres) {
      person.pauseSecondsLeft = Math.max(0, person.pauseSecondsLeft - secondsPassed);
      person.figure?.animate(person.stridePhase, 0);
      return false;
    }

    const from = this.points[person.fromPoint];
    const to = this.points[person.toPoint];
    const linkLength = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const spotBefore = this.spotOnTheirLine(person, isVehicleNear);
    // Their spot only moves on while they're keeping up with it. If it ran ahead while they were
    // held up, they'd end up chasing it in a straight line through whatever is in between.
    const isKeepingUp = Math.hypot(spotBefore.x - person.position.x, spotBefore.z - person.position.z) <= crowdRules.spotWaitsBeyondMetres;
    if (isKeepingUp) person.progress += (person.speed * secondsPassed) / linkLength;

    if (person.progress >= 1) {
      // Arrived: maybe stop for a bit, then carry on to a neighbouring point, not straight back unless it's a dead end.
      const type = npcTypes.types[person.typeId];
      const arrivedAt = person.toPoint;
      const onwards = this.neighbours[arrivedAt].filter((neighbour) => neighbour.point !== person.fromPoint);
      const choices = onwards.length > 0 ? onwards : this.neighbours[arrivedAt];
      person.fromPoint = arrivedAt;
      person.toPoint = choices[Math.floor(person.random.next() * choices.length)].point;
      person.progress = 0;
      // Their side of the next road is a walk over open road from here (the corner cuts across a road): look first.
      const nextSpot = this.spotOnTheirLine(person, false);
      if (this.isCornerARoadCrossing(person, from, to, nextSpot)) person.crossing = newCrossing();
      // No dawdling once they've decided to cross.
      if (!person.crossing && person.random.next() < type.pauseChance) person.pauseSecondsLeft = person.random.between(type.pauseSeconds.min, type.pauseSeconds.max);
      return false;
    }

    if (!person.crossing) this.maybeCrossHere(person, secondsPassed);
    if (!person.crossing) this.maybeStopAtSeller(person);
    const onTheirLine = this.spotOnTheirLine(person, isVehicleNear);
    // Walk towards that spot rather than jumping to it: at a corner the side offset swings to the
    // new road's direction, which on a wide road is several metres in one frame.
    const gapX = onTheirLine.x - person.position.x;
    const gapZ = onTheirLine.z - person.position.z;
    const gap = Math.hypot(gapX, gapZ);
    if (person.crossing) {
      person.crossing.secondsInStep += secondsPassed;
      // Across, or held up half-way for too long: either way the crossing is over and the hand comes down.
      if (gap <= crossingRules.doneWithinMetres || person.crossing.secondsInStep > crossingRules.walkAcrossAtMostSeconds) person.crossing = null;
      // The hand is for a driver: once nothing is left facing them (it passed, or turned off), it comes down.
      else if (person.crossing.handArm && !isVehicleFacingLine(person.position, onTheirLine, vehiclesOnTheMove)) person.crossing.handArm = null;
      if (person.crossing && person.crossing.stopInMiddleAtMetresLeft !== null && gap <= person.crossing.stopInMiddleAtMetresLeft) {
        // The middle of a wide road: stop and check the far half before going on.
        person.crossing.stopInMiddleAtMetresLeft = null;
        person.crossing.hasStoppedInMiddle = true;
        person.crossing.step = 'waiting';
        person.crossing.secondsInStep = 0;
      }
    }
    // Half-way over with a vehicle bearing down on the line they're walking, people step out faster.
    const isHurrying = person.crossing !== null && vehicleComingAt(person.position, onTheirLine, crossingRules.hurry.whenVehicleWithinSeconds, vehiclesOnTheMove) !== null;
    const paceShare = isHurrying ? crossingRules.hurry.paceShare : 1;
    const stepAllowed = person.speed * crowdRules.catchUpSpeedShare * paceShare * secondsPassed;
    if (gap <= stepAllowed) person.position.set(onTheirLine.x, 0, onTheirLine.z);
    else person.position.set(person.position.x + (gapX / gap) * stepAllowed, 0, person.position.z + (gapZ / gap) * stepAllowed);
    person.stridePhase += ((person.speed * paceShare * secondsPassed) / crowdRules.strideMetres) * Math.PI;
    person.figure?.animate(person.stridePhase, 1);
    return true;
  }

  /**
   * Whether carrying on from the corner they've just reached (the end of the road `cameFrom` → `corner`)
   * means walking over open road. Turning towards their own side keeps them on the same edge
   * round the corner, however far the next spot is: nothing to cross.
   */
  private isCornerARoadCrossing(person: Person, cameFrom: WorldPoint, corner: WorldPoint, nextSpot: WorldPoint): boolean {
    const metresToNextSpot = Math.hypot(nextSpot.x - person.position.x, nextSpot.z - person.position.z);
    if (metresToNextSpot <= crossingRules.atCornerBeyondMetres) return false;
    const cameLength = Math.max(0.01, Math.hypot(corner.x - cameFrom.x, corner.z - cameFrom.z));
    const cameX = (corner.x - cameFrom.x) / cameLength;
    const cameZ = (corner.z - cameFrom.z) / cameLength;
    // Which side of the road they came along: + is the same side that turnShare below calls +.
    const ownSide = Math.sign(-(person.position.x - corner.x) * cameZ + (person.position.z - corner.z) * cameX);
    const onwards = this.points[person.toPoint];
    const onwardsLength = Math.max(0.01, Math.hypot(onwards.x - corner.x, onwards.z - corner.z));
    // 1 = a square turn towards that side, -1 = a square turn away from it, 0 = straight on or straight back.
    const turnShare = (-(onwards.x - corner.x) * cameZ + (onwards.z - corner.z) * cameX) / onwardsLength;
    return turnShare * ownSide < crossingRules.sameSideTurnShare;
  }

  /** Now and then someone walking along a road wide enough to have two sides decides to cross to the other one. */
  private maybeCrossHere(person: Person, secondsPassed: number): void {
    const { timesPerMinute, onRoadsWiderThanMetres } = crossingRules.midRoad;
    if (person.random.next() >= (timesPerMinute / 60) * secondsPassed) return;
    const halfWidth = this.neighbours[person.fromPoint].find((neighbour) => neighbour.point === person.toPoint)?.halfWidth ?? 0;
    if (halfWidth * 2 < onRoadsWiderThanMetres) return;
    person.sideShare = -person.sideShare;
    person.crossing = newCrossing();
  }

  /**
   * Standing at the edge before crossing: look left and right, then go if nothing is coming.
   * If something is, wait, and after a while hold a hand out to it. They never ask whether the
   * driver agreed; they just keep watching, and go once the vehicle has slowed right down or passed.
   */
  private waitToCross(person: Person, crossing: Crossing, secondsPassed: number, isVehicleNear: boolean, vehiclesOnTheMove: VehicleOnTheMove[]): void {
    const farSide = this.spotOnTheirLine(person, isVehicleNear);
    const acrossX = farSide.x - person.position.x;
    const acrossZ = farSide.z - person.position.z;
    const acrossDegrees = (Math.atan2(acrossX, -acrossZ) * 180) / Math.PI;
    crossing.secondsInStep += secondsPassed;
    person.figure?.animate(person.stridePhase, 0);

    if (crossing.step === 'looking') {
      // One swing each way over lookSeconds. The whole body turns: the head isn't a separate part.
      const lookShare = crossing.secondsInStep / crossingRules.lookSeconds;
      this.turnTowards(person, acrossDegrees + Math.sin(lookShare * Math.PI * 2) * crossingRules.lookDegrees, secondsPassed);
      if (lookShare >= 1) {
        crossing.step = 'waiting';
        crossing.secondsInStep = 0;
      }
      return;
    }

    this.turnTowards(person, acrossDegrees, secondsPassed);
    const metresAcross = Math.hypot(acrossX, acrossZ);
    // A wide road is crossed one half at a time: from the edge only the near half has to be clear.
    // From the middle the same check covers what's left, which is the far half.
    const isFirstHalfOfWideRoad = crossing.stopInMiddleAtMetresLeft === null && !crossing.hasStoppedInMiddle && metresAcross > crossingRules.halfAtATimeBeyondMetres;
    const checkUpTo = isFirstHalfOfWideRoad ? { x: person.position.x + acrossX / 2, z: person.position.z + acrossZ / 2 } : farSide;
    const secondsToWalkAcross = Math.hypot(checkUpTo.x - person.position.x, checkUpTo.z - person.position.z) / (person.speed * crowdRules.catchUpSpeedShare);
    // The longer they've stood at the edge, the smaller the gap they'll take.
    const { marginShrinksPerSecondWaited, leastMarginSeconds } = crossingRules.impatience;
    const safetyMarginSeconds = Math.max(leastMarginSeconds, crossingRules.safetyMarginSeconds - crossing.secondsInStep * marginShrinksPerSecondWaited);
    const vehicleComing = vehicleComingAt(person.position, checkUpTo, secondsToWalkAcross, vehiclesOnTheMove, safetyMarginSeconds);
    if (!vehicleComing) {
      if (isFirstHalfOfWideRoad) crossing.stopInMiddleAtMetresLeft = metresAcross / 2;
      crossing.step = 'walkingAcross';
      crossing.secondsInStep = 0;
      return;
    }
    if (crossing.secondsInStep < crossingRules.showHandAfterWaitingSeconds) return;
    // Nobody asks a vehicle that's already on top of them to stop: they just let it go by.
    if (Math.hypot(vehicleComing.x - person.position.x, vehicleComing.z - person.position.z) < crossingRules.showHandOnlyToVehiclesBeyondMetres) {
      crossing.handArm = null;
      return;
    }
    // The hand goes out on the side the vehicle is coming from. Facing across, their right is (-acrossZ, acrossX).
    const isVehicleOnTheirRight = (vehicleComing.x - person.position.x) * -acrossZ + (vehicleComing.z - person.position.z) * acrossX > 0;
    crossing.handArm = isVehicleOnTheirRight ? 'right' : 'left';
    crossing.secondsHandShown += secondsPassed;
  }

  /**
   * Someone who keeps walking but gets nowhere (boxed in by parked vehicles, or a vehicle standing
   * in their way) gives up quickly and walks back the way they came.
   */
  private turnBackIfBlocked(person: Person, movedMetres: number, secondsPassed: number): void {
    const { belowShareOfPace, turnBackAfterSeconds } = crowdRules.blocked;
    if (movedMetres >= person.speed * secondsPassed * belowShareOfPace) {
      person.secondsBlocked = 0;
      return;
    }
    person.secondsBlocked += secondsPassed;
    if (person.secondsBlocked < turnBackAfterSeconds) return;
    person.secondsBlocked = 0;
    [person.fromPoint, person.toPoint] = [person.toPoint, person.fromPoint];
    person.progress = 1 - person.progress;
    // Left and right have swapped; this keeps them on the edge of the road they're already on.
    person.sideShare = -person.sideShare;
  }

  /**
   * Faces a person the way they really went this frame. Facing along the road instead made them
   * slide sideways whenever they stepped aside for a vehicle, cut a corner or went round something.
   */
  private turnTheWayTheyMoved(person: Person, movedX: number, movedZ: number, secondsPassed: number): void {
    const movedMetres = Math.hypot(movedX, movedZ);
    // A tiny nudge (being pushed off a pole while standing) says nothing about where they're headed.
    if (movedMetres < person.speed * secondsPassed * crowdRules.turnOnlyAboveShareOfPace) return;
    this.turnTowards(person, (Math.atan2(movedX, -movedZ) * 180) / Math.PI, secondsPassed);
  }

  /** Turns a person towards a compass heading, at most turnDegreesPerSecond, so it's a turn and not a snap. */
  private turnTowards(person: Person, wantedDegrees: number, secondsPassed: number): void {
    // The short way round, e.g. from 350° to 10° is +20°, not -340°. The double % keeps that true for any two angles.
    const turnDegrees = ((((wantedDegrees - person.headingDegrees + 180) % 360) + 360) % 360) - 180;
    const turnAllowed = crowdRules.turnDegreesPerSecond * secondsPassed;
    person.headingDegrees += THREE.MathUtils.clamp(turnDegrees, -turnAllowed, turnAllowed);
  }

  /** Gives way to anyone inside their personal space: a little straight away from them, a little to their own left. */
  private stepRoundOtherPeople(person: Person): void {
    const { metres: personalSpaceMetres, giveWayShare, sidestepShare } = crowdRules.personalSpace;
    const facing = (person.headingDegrees * Math.PI) / 180;
    // Their left, facing the way they walk: people here pass on the left, as the traffic does.
    const leftX = -Math.cos(facing);
    const leftZ = -Math.sin(facing);
    for (const other of this.nearestPeople) {
      if (other === person || !other.figure) continue;
      const awayX = person.position.x - other.position.x;
      const awayZ = person.position.z - other.position.z;
      const distance = Math.hypot(awayX, awayZ);
      if (distance >= personalSpaceMetres) continue;
      const overlap = personalSpaceMetres - distance;
      // Exactly on top of each other there is no "away" direction; the sidestep alone parts them.
      const awayShare = distance === 0 ? 0 : (overlap * giveWayShare) / distance;
      person.position.x += awayX * awayShare + leftX * overlap * sidestepShare;
      person.position.z += awayZ * awayShare + leftZ * overlap * sidestepShare;
    }
  }

  /** Moves a person who has walked into something solid back to its edge, so they slide round it instead of through it. */
  private keepOutOf(solidThings: Circle[], person: Person): void {
    for (const thing of solidThings) {
      const awayX = person.position.x - thing.x;
      const awayZ = person.position.z - thing.z;
      const distance = Math.hypot(awayX, awayZ);
      const closestAllowed = thing.radius + crowdRules.bodyWidthMetres / 2;
      // Exactly on its middle there is no "away" direction; the next step will give one.
      if (distance >= closestAllowed || distance === 0) continue;
      person.position.x = thing.x + (awayX / distance) * closestAllowed;
      person.position.z = thing.z + (awayZ / distance) * closestAllowed;
    }
  }

  /** Outlines of the nearby people, for the player and vehicles to bump into. */
  outlines(): WorldPoint[][] {
    // The square's corners must not stick out past the round body that keepOutOf holds clear of vehicles.
    // When they did, someone standing against the player's vehicle shoved it a little every frame.
    const squareSideMetres = crowdRules.bodyWidthMetres / Math.SQRT2;
    return this.nearestPeople.filter((person) => person.figure).map((person) => rectangle(person.position, person.headingDegrees, squareSideMetres, squareSideMetres));
  }

  /** The nearby people as circles, for traffic to stop for. */
  circles(): Circle[] {
    return this.nearestPeople.filter((person) => person.figure).map((person) => ({ x: person.position.x, z: person.position.z, radius: crowdRules.bodyWidthMetres / 2 }));
  }

  /** The hands held out to the traffic right now, for drivers to give way to (or not). */
  shownHands(): ShownHand[] {
    return this.nearestPeople.flatMap((person) =>
      person.figure && person.crossing?.handArm ? [{ personNumber: person.number, x: person.position.x, z: person.position.z, secondsShown: person.crossing.secondsHandShown }] : [],
    );
  }

  /** The nearest visible person within `reach` of the player, or null. */
  nearestTo(player: WorldPoint, reach: number): Person | null {
    let nearest: Person | null = null;
    let nearestDistance = reach;
    for (const person of this.nearestPeople) {
      if (!person.figure) continue;
      const distance = Math.hypot(person.position.x - player.x, person.position.z - player.z);
      if (distance <= nearestDistance) {
        nearest = person;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  /** Something this person says when the player talks to them. */
  smallTalkOf(person: Person): string {
    const lines = npcTypes.types[person.typeId].smallTalk;
    return lines[Math.floor(person.random.next() * lines.length)];
  }
}
