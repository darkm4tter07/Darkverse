// The people walking the galis: generated from data/config/npc-spawns.json (how many,
// where) and npc-types.json (names, looks, pace, what they say), the same every time
// for the same seed: the listed spawns, plus residents for every building on the map.
// Everyone is always on a trip along the walking network: to a seller, to a corner where people
// meet, or to a doorstep, where they stay a while before the next one (crowd → trips). Only the nearest few are
// drawn and moved (npc-spawns.json → drawing); the rest wait, unseen, where they are.

import * as THREE from 'three';
import { placeFigure } from './steppingUp';
import { npcSpawns, npcTypes } from '../config/worldConfig';
import { buildCharacterFigure, type CharacterFigure, type FigureLooks } from '../player/characterModel';
import { graphicsNow } from '../game/frameRateKeeper';
import { graphicsLevel } from '../game/graphicsPreferences';
import type { Circle } from '../player/collision';
import { distanceToSegment, rectangle } from '../world/geometry';
import { toWorld, type WorldPoint } from '../world/projection';
import { SeededRandom } from '../world/seededRandom';
import { placeInQueue, shareOutAt } from './dayRhythm';
import { isVehicleFacingLine, newCrossing, vehicleComingAt, type Crossing, type ShownHand, type VehicleOnTheMove } from './roadCrossing';
import type { RoadLink, RoadNetwork } from './roadNetwork';
import { RouteFinder } from './routes';
import type { GroundHeight } from '../world/raisedGround';
import { directionOfHeading } from '../world/viewAngles';

const { crowd: crowdRules, drawing: drawingRules, residents } = npcSpawns;
const crossingRules = crowdRules.crossing;
const stopRules = crowdRules.stops;
const tripRules = crowdRules.trips;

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
  seller: Seller | null;
  /** The person they're chatting with: when one of the two walks on, so does the other. */
  chattingWith: Person | null;
  /** The group they stand in: the number of the meeting place, or a negative number for one that formed anywhere else; null while alone. */
  meetingPlace: number | null;
  /** They stand right at the road's edge, out of the way of any vehicle. */
  isOffTheRoad: boolean;
  /** A vehicle's driver or passenger, standing where they were asked to (vehicleRiders.ts). */
  isForVehicle?: boolean;
}

/** Where a trip leads. */
type TripKind = 'seller' | 'meetingPlace' | 'doorstep';

/** Looks for one person of a kind, picked from npc-types.json; the same every time for the same seed text. */
export function randomLooksOf(typeId: string, name: string, seedText: string): FigureLooks {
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
    outfit: random.pickWeighted(looks.outfits, looks.outfits.map((option) => option.weight)).value,
    accentColour: pick(looks.accentColours),
    hasMoustache: random.next() < looks.moustacheChance,
    gamchhaColour: looks.gamchha && random.next() < looks.gamchha.chance ? pick(looks.gamchha.colours) : null,
    bagColour: looks.bag && random.next() < looks.bag.chance ? pick(looks.bag.colours) : null,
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
  /** How often they have been blocked on this stretch of road: first they try the other side, then they turn back. */
  timesBlocked: number;
  /** More than 0 while they are squeezing between parked vehicles, the only way out of a tight spot. */
  squeezeSecondsLeft: number;
  /** The points still to walk through after toPoint, on the way to where they are going; null until their first trip is planned. */
  route: number[] | null;
  tripKind: TripKind;
  /** The seller this trip is to, so they do stop there. */
  tripSeller: Seller | null;
  /** 0 standing … 1 at their own pace: nobody is at full pace from the first step. */
  paceShare: number;
  /** How hard the arms and legs are swinging right now; it follows the real speed, a moment behind. */
  effortShown: number;
  /** Their own clock, for the small movements of someone standing about. */
  seconds: number;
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
  sellersNearby: Seller[];
  /** The seller they last came close to: each is asked about only once per pass. */
  sellerLastPassed: WorldPoint | null;
  /** They are driving or sitting in a vehicle (vehicleRiders.ts); the crowd leaves them alone until they get down. */
  isRiding: boolean;
  /** More than 0 for a while after they got down from a vehicle or set out for one: they are drawn even if others are nearer to the player. */
  staysDrawnSeconds: number;
}

/** What nobody can walk through. */
export interface SolidThings {
  /** Parked vehicles and poles. There are thousands, so this is only asked for now and then, not every frame. */
  fixed: () => Circle[];
  /** Traffic, the player's vehicle and other things that can move. */
  moving: Circle[];
  /** Those of the moving things that are standing still at the moment. */
  standingVehicles: Circle[];
}

/** A shopkeeper (upMetres > 0: on the floor of a shop) or a vendor by the road, facing `headingDegrees`. */
export type Seller = WorldPoint & { headingDegrees: number; upMetres: number };

/** The shopkeepers and thela vendors of the loaded map, where a passer-by may stop to buy. Asked for only now and then, like the fixed things. */
export type SellersNearby = () => Seller[];

export class Crowd {
  readonly people: Person[] = [];
  private readonly points: WorldPoint[];
  private readonly neighbours: RoadNetwork['neighbours'];
  // The people being drawn right now: the nearest ones, picked again every so often.
  private nearestPeople: Person[] = [];
  private playerAtLastPick: WorldPoint | null = null;
  /** Nearer to the player than this, nobody appears or vanishes. */
  private plainSightMetres = 0;
  /** Pairs of walkers (by their numbers) who were close enough to chat a frame ago, so each meeting is asked about only once. */
  private pairsCloseLastFrame = new Set<string>();
  private secondsUntilRecheck = 0;
  /** Vehicles standing in the road right now; people walk round them like round parked ones. */
  private standingVehicles: Circle[] = [];
  private readonly routeFinder: RouteFinder;
  /** Corners where people stand about and talk: every so-manieth junction, the same ones every day. */
  private readonly meetingPlaces: number[];
  private readonly doorsteps: number[];
  /** The sellers of the loaded map, as last looked up. */
  private sellers: Seller[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    network: RoadNetwork,
    buildingCount: number,
    readonly groundHeightAt: GroundHeight,
  ) {
    this.points = network.points;
    this.neighbours = network.neighbours;
    this.routeFinder = new RouteFinder(network);
    const pointNumbers = this.points.map((_, index) => index);
    this.meetingPlaces = pointNumbers.filter((index) => this.neighbours[index].length > 2).filter((_, count) => count % tripRules.meetingPlaces.everySoManiethJunction === 0);
    this.doorsteps = pointNumbers.filter((index) => this.neighbours[index].some((link) => tripRules.doorstepRoadKinds.includes(link.kind)));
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
      timesBlocked: 0,
      squeezeSecondsLeft: 0,
      route: null,
      tripKind: 'doorstep',
      tripSeller: null,
      paceShare: 1,
      effortShown: 0,
      seconds: placeInQueue(this.people.length) * 60,
      queuePlace: placeInQueue(this.people.length),
      isOut: null,
      stop: null,
      // Part-way through a wait, or everyone near the player would stop to chat in the first minute.
      secondsUntilNextStop: random.between(0, stopRules.notAgainForSeconds.max),
      sellersNearby: [],
      sellerLastPassed: null,
      isRiding: false,
      staysDrawnSeconds: 0,
    };
    // Start part-way along their first road, on their own side of it. Starting everyone on the
    // network point itself put several people on one spot, who then all walked out of it together.
    const start = this.spotOnTheirLine(person, false);
    person.position.set(start.x, 0, start.z);
    this.people.push(person);
  }

  private linkOf(person: Person): RoadLink | undefined {
    return this.neighbours[person.fromPoint].find((neighbour) => neighbour.point === person.toPoint);
  }

  /** Where a person should be right now: `progress` of the way along their road, off to their side of it. */
  private spotOnTheirLine(person: Person, isVehicleNear: boolean): { x: number; z: number; alongX: number; alongZ: number } {
    const from = this.points[person.fromPoint];
    const to = this.points[person.toPoint];
    const linkLength = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const alongX = (to.x - from.x) / linkLength;
    const alongZ = (to.z - from.z) / linkLength;
    const link = this.linkOf(person);
    // Never closer to the edge than the nearest wall allows.
    const halfWidth = link ? Math.min(link.halfWidth, link.clearHalfWidth) : 1;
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
    const thingsAhead = [...person.fixedThingsNearby, ...this.standingVehicles]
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
  private pickNearestPeople(player: WorldPoint, hourOfDay: number, fixedThings: Circle[], sellers: Seller[]): void {
    this.sellers = sellers;
    const distanceOf = (person: Person) => Math.hypot(person.position.x - player.x, person.position.z - player.z);
    const peopleInRange = this.people.filter((person) => !person.isRiding && distanceOf(person) <= npcSpawns.activeWithinMetres);
    const shareOutNow = new Map(Object.entries(npcTypes.types).map(([typeId, type]) => [typeId, shareOutAt(type.shareOutByHour, hourOfDay)]));
    for (const person of peopleInRange) {
      // Going in and coming out happens away from the player, so nobody appears or vanishes in front of them.
      if (person.isOut !== null && distanceOf(person) < npcSpawns.dayRhythm.changeOnlyBeyondMetres) continue;
      person.isOut = person.queuePlace < (shareOutNow.get(person.typeId) ?? 1);
    }
    // Arriving somewhere all at once (a new game, a loaded save) there is no "in front of them" yet.
    const hasJumped = !this.playerAtLastPick || Math.hypot(player.x - this.playerAtLastPick.x, player.z - this.playerAtLastPick.z) > npcSpawns.dayRhythm.changeOnlyBeyondMetres;
    this.playerAtLastPick = { x: player.x, z: player.z };
    const byDistance = peopleInRange.filter((person) => person.isOut).sort((one, other) => distanceOf(one) - distanceOf(other));
    // With few people drawn they all stand close by: with the full distance nobody new could come, and the player would walk into an empty street.
    const lastOneDrawn = byDistance[graphicsNow().drawnAtMostPeople - 1];
    this.plainSightMetres = Math.min(npcSpawns.dayRhythm.changeOnlyBeyondMetres, lastOneDrawn ? distanceOf(lastOneDrawn) * drawingRules.plainSightShareOfCrowd : Infinity);
    const isInPlainSight = (person: Person) => !hasJumped && distanceOf(person) < this.plainSightMetres;
    // Fewer are drawn on a slow computer, but nobody goes or comes in plain sight for that.
    // Those chosen last time count as drawn: on a slow computer their figures may still be waiting to be built.
    const chosenBefore = new Set(this.nearestPeople);
    const staying = byDistance.filter((person) => chosenBefore.has(person) && isInPlainSight(person)).slice(0, graphicsLevel().drawnAtMostPeople);
    const others = byDistance.filter((person) => !isInPlainSight(person)).slice(0, Math.max(0, graphicsNow().drawnAtMostPeople - staying.length));
    const nearest = [...staying, ...others];
    const stillDrawn = new Set(nearest);
    const isInTheMiddleOfSomething = (person: Person) => person.isTalking || (distanceOf(person) <= npcSpawns.activeWithinMetres && (person.stop?.isForVehicle || person.staysDrawnSeconds > 0));
    for (const person of this.nearestPeople) {
      // Someone mid-conversation, or getting on or off a vehicle, stays, however the crowd around them shifts.
      if (stillDrawn.has(person) || !person.figure || isInTheMiddleOfSomething(person)) continue;
      this.scene.remove(person.figure.group);
      person.figure = null;
    }
    this.nearestPeople = [...nearest, ...this.nearestPeople.filter((person) => isInTheMiddleOfSomething(person) && !stillDrawn.has(person))];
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

    this.standingVehicles = solidThings.standingVehicles;

    let figuresBuilt = 0;
    for (const person of this.nearestPeople) {
      if (!person.figure) {
        // Spread over a few frames: building many figures at once would make the game stutter.
        if (figuresBuilt >= drawingRules.newPeoplePerFrame) continue;
        figuresBuilt++;
        this.scene.add(this.figureOf(person).group);
      }
      person.staysDrawnSeconds = Math.max(0, person.staysDrawnSeconds - secondsPassed);
      if (!person.route) this.startTheirDay(person);
      const isVehicleNear = vehicles.some((vehicle) => Math.hypot(vehicle.x - person.position.x, vehicle.z - person.position.z) <= crowdRules.stepAsideForVehiclesMetres);
      const xBefore = person.position.x;
      const zBefore = person.position.z;
      const isDodging = !person.isTalking && this.dodgeVehicles(person, secondsPassed, vehiclesOnTheMove);
      const isWalking = isDodging || this.move(person, secondsPassed, player, isVehicleNear, vehiclesOnTheMove);
      if (!person.isTalking) {
        person.squeezeSecondsLeft = Math.max(0, person.squeezeSecondsLeft - secondsPassed);
        this.keepOutOf(person.fixedThingsNearby, person, person.squeezeSecondsLeft > 0 ? crowdRules.blocked.squeezeSizeShare : 1);
        this.keepOutOf(solidThings.moving, person);
        this.makeWayFor(player, person, secondsPassed);
        if (isWalking) this.stepRoundOtherPeople(person);
        const movedX = person.position.x - xBefore;
        const movedZ = person.position.z - zBefore;
        this.turnTheWayTheyMoved(person, movedX, movedZ, secondsPassed);
        if (isWalking && !isDodging) this.goAnotherWayIfBlocked(person, Math.hypot(movedX, movedZ), secondsPassed);
      }
      this.animate(person, Math.hypot(person.position.x - xBefore, person.position.z - zBefore), secondsPassed);
      // People are steered on the flat map; only the figure that is drawn stands at the ground's real height.
      const { group } = this.figureOf(person);
      placeFigure(group, person.position, this.groundHeightAt(person.position.x, person.position.z), secondsPassed);
      group.rotation.y = -THREE.MathUtils.degToRad(person.headingDegrees);
    }
    this.startChats();
  }

  /** The figure they are drawn with, built the first time it is needed. */
  private figureOf(person: Person): CharacterFigure {
    // A separate seeded stream from their walking, so looks don't change if walking rules do.
    person.figure ??= buildCharacterFigure(randomLooksOf(person.typeId, person.name, `${npcSpawns.seed}:looks:${person.name}:${person.typeId}:${person.number}`), npcTypes.types[person.typeId].heightShare);
    return person.figure;
  }

  // -------------------------------------------------------------------------
  // People in vehicles (vehicleRiders.ts): the same people, taken off the street and put back
  // -------------------------------------------------------------------------

  /** Someone of one of these kinds whom nobody can see right now, to be found sitting in a vehicle; null if there is nobody. */
  takeSomeoneUnseen(typeIds: readonly string[], random: SeededRandom): { person: Person; figure: CharacterFigure } | null {
    const startAt = Math.floor(random.next() * this.people.length);
    for (let count = 0; count < this.people.length; count++) {
      const person = this.people[(startAt + count) % this.people.length];
      if (person.isRiding || person.figure || !typeIds.includes(person.typeId) || this.nearestPeople.includes(person)) continue;
      return { person, figure: this.takeOffTheStreet(person) };
    }
    return null;
  }

  /** They are in a vehicle from now on, which draws their figure. */
  takeOffTheStreet(person: Person): CharacterFigure {
    const figure = this.figureOf(person);
    figure.showHand(null);
    person.isRiding = true;
    person.stop = null;
    person.crossing = null;
    this.nearestPeople = this.nearestPeople.filter((other) => other !== person);
    this.scene.remove(figure.group);
    return figure;
  }

  /** They have got down from a vehicle and stand here, about to walk on along the nearest road. */
  putOnTheStreet(person: Person, spot: WorldPoint, headingDegrees: number, staysDrawnSeconds: number): void {
    const figure = this.figureOf(person);
    figure.setPose(null);
    figure.group.rotation.set(0, 0, 0);
    this.scene.add(figure.group);
    person.isRiding = false;
    person.isOut = true;
    person.staysDrawnSeconds = staysDrawnSeconds;
    person.position.set(spot.x, 0, spot.z);
    person.headingDegrees = headingDegrees;
    person.paceShare = 0;
    person.effortShown = 0;
    person.pauseSecondsLeft = 0;
    person.secondsBlocked = 0;
    person.fixedThingsNearby = [];
    person.sellersNearby = [];
    const street = this.nearestStreet(spot);
    if (street) {
      [person.fromPoint, person.toPoint, person.progress] = [street.fromPoint, street.toPoint, street.progress];
      // They stay on the side of the road they got down on.
      person.sideShare = street.side * Math.max(Math.abs(person.sideShare), crowdRules.walkingBandShareOfHalfWidth.min);
      this.planTrip(person, person.toPoint, person.fromPoint);
    }
    this.nearestPeople.push(person);
  }

  /** The vehicle they sit in has driven out of sight: they are back where they were before they rode. */
  forgetRide(person: Person): void {
    person.isRiding = false;
    person.figure = null;
  }

  /** The nearest stretch of road people walk along, and how far its edge is from this spot. */
  private nearestStreet(spot: WorldPoint): { fromPoint: number; toPoint: number; progress: number; side: number; metresFromEdge: number } | null {
    let nearest: { fromPoint: number; link: RoadLink; metresFromEdge: number } | null = null;
    for (const [fromPoint, start] of this.points.entries()) {
      for (const link of this.neighbours[fromPoint]) {
        const metresFromEdge = distanceToSegment(spot.x, spot.z, start, this.points[link.point]) - link.halfWidth;
        if (!nearest || metresFromEdge < nearest.metresFromEdge) nearest = { fromPoint, link, metresFromEdge };
      }
    }
    if (!nearest) return null;
    const { fromPoint, metresFromEdge } = nearest;
    const toPoint = nearest.link.point;
    const [from, to] = [this.points[fromPoint], this.points[toPoint]];
    const along = { x: to.x - from.x, z: to.z - from.z };
    const lengthSquared = Math.max(0.01, along.x ** 2 + along.z ** 2);
    const progress = THREE.MathUtils.clamp(((spot.x - from.x) * along.x + (spot.z - from.z) * along.z) / lengthSquared, 0, 1);
    const side = -(spot.x - from.x) * along.z + (spot.z - from.z) * along.x >= 0 ? 1 : -1;
    return { fromPoint, toPoint, progress, side, metresFromEdge };
  }

  /** Whether someone getting down here is on, or a few steps from, a road people walk along. */
  isNearAStreet(spot: WorldPoint, withinMetres: number): boolean {
    return (this.nearestStreet(spot)?.metresFromEdge ?? Infinity) <= withinMetres;
  }

  /** Too far from the player for anybody on foot to be drawn. */
  isOutOfSight(spot: WorldPoint): boolean {
    return !this.playerAtLastPick || Math.hypot(spot.x - this.playerAtLastPick.x, spot.z - this.playerAtLastPick.z) > npcSpawns.activeWithinMetres;
  }

  /** Someone close by, walking past or standing about, who would take a ride from here. */
  someoneWantingARide(spot: WorldPoint, typeIds: readonly string[], withinMetres: number, notThese: ReadonlySet<Person>): Person | null {
    let nearest: Person | null = null;
    let nearestMetres = withinMetres;
    for (const person of this.nearestPeople) {
      const isBusy = person.isTalking || person.crossing || person.stop?.isForVehicle || person.stop?.seller || person.stop?.chattingWith;
      if (!person.figure || !person.route || isBusy || notThese.has(person) || !typeIds.includes(person.typeId)) continue;
      const metres = Math.hypot(person.position.x - spot.x, person.position.z - spot.z);
      if (metres > nearestMetres) continue;
      nearest = person;
      nearestMetres = metres;
    }
    return nearest;
  }

  /**
   * Far from the player the street is drawn empty, though people live there too: this brings one of them out,
   * some way down the road from a vehicle, to come and take a ride. Null where the player would see them appear.
   */
  someoneFromFurtherOff(spot: WorldPoint, typeIds: readonly string[], metresAway: number, random: SeededRandom, staysDrawnSeconds: number): Person | null {
    const player = this.playerAtLastPick;
    const street = this.nearestStreet(spot);
    if (!player || !street) return null;
    const [from, to] = [this.points[street.fromPoint], this.points[street.toPoint]];
    const lengthMetres = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    // Along the same stretch of road, towards its further end, and no further than that.
    const shareAway = Math.min(metresAway / lengthMetres, Math.max(street.progress, 1 - street.progress));
    const progress = street.progress < 0.5 ? street.progress + shareAway : street.progress - shareAway;
    const comesFrom = { x: from.x + (to.x - from.x) * progress, z: from.z + (to.z - from.z) * progress };
    if (Math.hypot(comesFrom.x - player.x, comesFrom.z - player.z) < this.plainSightMetres) return null;
    const found = this.takeSomeoneUnseen(typeIds, random);
    if (!found) return null;
    this.putOnTheStreet(found.person, comesFrom, headingTowards(comesFrom, spot), staysDrawnSeconds);
    return found.person;
  }

  /** Sends someone to a spot by a vehicle, to stand there facing `facing` for at most this long. */
  sendToVehicle(person: Person, standAt: WorldPoint, facing: WorldPoint, seconds: number): void {
    person.stop = { standAt, facing, secondsLeft: seconds, seller: null, chattingWith: null, meetingPlace: null, isOffTheRoad: true, isForVehicle: true };
    person.crossing = null;
    person.pauseSecondsLeft = 0;
    person.secondsBlocked = 0;
  }

  /** They needn't come after all. */
  sendOnTheirWay(person: Person): void {
    if (person.stop?.isForVehicle) this.endStop(person);
  }

  /** Whether they're simply walking: free to stop for a seller or a chat. */
  private isFreeToStop(person: Person): boolean {
    return person.figure !== null && !person.stop && !person.crossing && !person.isTalking && person.secondsUntilNextStop <= 0;
  }

  /** Where a customer stands who comes from `from`; null when they are not in front of the shop. */
  private customerSpotAt(seller: Seller, from: WorldPoint): WorldPoint | null {
    const { standAwayMetres, inFrontOfShopsMetres } = stopRules.atSellers;
    const [eastMetres, southMetres] = [from.x - seller.x, from.z - seller.z];
    if (seller.upMetres > 0) {
      // Behind a counter: the customer stays outside, straight in front, and nobody buys through the back wall.
      const out = directionOfHeading(seller.headingDegrees);
      if (eastMetres * out.x + southMetres * out.z < inFrontOfShopsMetres) return null;
      return { x: seller.x + out.x * inFrontOfShopsMetres, z: seller.z + out.z * inFrontOfShopsMetres };
    }
    // At a thela: on the side they came from, which is the road side.
    const distance = Math.max(0.01, Math.hypot(eastMetres, southMetres));
    return { x: seller.x + (eastMetres / distance) * standAwayMetres, z: seller.z + (southMetres / distance) * standAwayMetres };
  }

  /** A walker passing a shopkeeper or a thela sometimes turns customer: walks over and stands in front of the seller for a while. */
  private maybeStopAtSeller(person: Person): void {
    const { noticeWithinMetres, stopChance, seconds } = stopRules.atSellers;
    const isClose = (candidate: Seller) => Math.hypot(candidate.x - person.position.x, candidate.z - person.position.z) <= noticeWithinMetres;
    // The one they set out for comes before any other they happen to pass.
    const seller = person.sellersNearby.find((candidate) => candidate === person.tripSeller && isClose(candidate)) ?? person.sellersNearby.find(isClose);
    if (!seller || seller === person.sellerLastPassed) return;
    // Asked once per pass, whatever the answer.
    person.sellerLastPassed = seller;
    const cameForThis = seller === person.tripSeller;
    if (cameForThis) person.tripSeller = null;
    if (!cameForThis && (!this.isFreeToStop(person) || person.random.next() >= stopChance)) return;
    if (this.nearestPeople.some((other) => other.stop?.seller === seller)) return;
    const standAt = this.customerSpotAt(seller, person.position);
    if (!standAt) return;
    person.stop = { standAt, facing: seller, secondsLeft: person.random.between(seconds.min, seconds.max), seller, chattingWith: null, meetingPlace: null, isOffTheRoad: false };
    // Counted afresh for the walk over, so being held up earlier doesn't make them give up on the spot at once.
    person.secondsBlocked = 0;
  }

  /** Two walkers who come close sometimes stop where they are and talk, facing each other. */
  private startChats(): void {
    const { meetWithinMetres, stopChance, seconds } = stopRules.toChat;
    const pairsStillClose = new Set<string>();
    for (const [index, person] of this.nearestPeople.entries()) {
      for (const other of this.nearestPeople.slice(index + 1)) {
        if (Math.hypot(other.position.x - person.position.x, other.position.z - person.position.z) > meetWithinMetres) continue;
        // The smaller number first: the list is in order of distance to the player, which swaps two people about.
        const pair = `${Math.min(person.number, other.number)}:${Math.max(person.number, other.number)}`;
        pairsStillClose.add(pair);
        // Asked once per meeting, whatever the answer: only a pair that has moved apart is asked again.
        if (this.pairsCloseLastFrame.has(pair)) continue;
        if (!this.isFreeToStop(person) || !this.isFreeToStop(other) || person.random.next() >= stopChance) continue;
        const secondsLeft = person.random.between(seconds.min, seconds.max);
        const placeOf = (someone: Person) => ({ x: someone.position.x, z: someone.position.z });
        person.stop = { standAt: placeOf(person), facing: placeOf(other), secondsLeft, seller: null, chattingWith: other, meetingPlace: null, isOffTheRoad: false };
        other.stop = { standAt: placeOf(other), facing: placeOf(person), secondsLeft, seller: null, chattingWith: person, meetingPlace: null, isOffTheRoad: false };
      }
    }
    this.pairsCloseLastFrame = pairsStillClose;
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
    const mustMakeWay = isVehicleNear && !stop.isOffTheRoad && halfWidth * 2 < stopRules.makeWayOnRoadsNarrowerThanMetres;
    if (stop.secondsLeft <= 0 || mustMakeWay) {
      this.endStop(person);
      return false;
    }
    const gapX = stop.standAt.x - person.position.x;
    const gapZ = stop.standAt.z - person.position.z;
    const gap = Math.hypot(gapX, gapZ);
    // Something solid in the way (a thela, a parked scooter) and they're getting no nearer: this is as close as it gets, so they stand here.
    // Held up for a while, not for one frame: a passer-by brushing past or one slow frame must not end the walk over.
    if (gap > stopRules.arriveWithinMetres && person.secondsBlocked >= stopRules.standHereAfterBlockedSeconds) {
      if (stop.isForVehicle) {
        // Standing here would miss the ride: they push through between the parked scooters.
        person.squeezeSecondsLeft = crowdRules.blocked.squeezeSeconds;
        person.secondsBlocked = 0;
        return true;
      }
      stop.standAt = { x: person.position.x, z: person.position.z };
      person.secondsBlocked = 0;
      return false;
    }
    if (gap > stopRules.arriveWithinMetres) {
      this.quicken(person, secondsPassed);
      // The last steps are slower ones.
      const slowingShare = Math.min(1, crowdRules.pace.arriveAtShare + gap / crowdRules.pace.slowDownWithinMetres);
      const stepMetres = Math.min(gap, person.speed * person.paceShare * slowingShare * secondsPassed);
      person.position.set(person.position.x + (gapX / gap) * stepMetres, 0, person.position.z + (gapZ / gap) * stepMetres);
      return true;
    }
    person.paceShare = 0;
    this.turnTowards(person, headingTowards(person.position, stop.facing), secondsPassed);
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
      person.paceShare = 0;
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
      person.paceShare = 0;
      return false;
    }

    const from = this.points[person.fromPoint];
    const to = this.points[person.toPoint];
    const linkLength = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const spotBefore = this.spotOnTheirLine(person, isVehicleNear);
    // Their spot only moves on while they're keeping up with it. If it ran ahead while they were
    // held up, they'd end up chasing it in a straight line through whatever is in between.
    const isKeepingUp = Math.hypot(spotBefore.x - person.position.x, spotBefore.z - person.position.z) <= crowdRules.spotWaitsBeyondMetres;
    this.quicken(person, secondsPassed);
    if (isKeepingUp) person.progress += (person.speed * person.paceShare * secondsPassed) / linkLength;

    // On the last stretch they stop short of the junction: nobody stands about in the middle of a crossing.
    if (person.route?.length === 0 && !person.crossing && (1 - person.progress) * linkLength <= Math.min(linkLength / 2, this.metresClearOf(person.toPoint))) {
      this.arrive(person);
      return false;
    }

    if (person.progress >= 1) {
      // At a junction: on along their way. Now and then someone stops to look round (or at a phone) first.
      const type = npcTypes.types[person.typeId];
      const arrivedAt = person.toPoint;
      if (person.route?.length === 0) this.planTrip(person, arrivedAt, person.fromPoint);
      person.fromPoint = arrivedAt;
      person.toPoint = person.route?.shift() ?? this.neighbours[arrivedAt][0].point;
      person.timesBlocked = 0;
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
    const stepAllowed = person.speed * person.paceShare * crowdRules.catchUpSpeedShare * paceShare * secondsPassed;
    if (gap <= stepAllowed) person.position.set(onTheirLine.x, 0, onTheirLine.z);
    else person.position.set(person.position.x + (gapX / gap) * stepAllowed, 0, person.position.z + (gapZ / gap) * stepAllowed);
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
    person.paceShare = 0;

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
   * Someone who keeps walking but gets nowhere (a parked vehicle, a knot of people) first tries
   * the other side of the road; still blocked, they turn back and go somewhere else.
   */
  private goAnotherWayIfBlocked(person: Person, movedMetres: number, secondsPassed: number): void {
    const { belowShareOfPace, giveUpAfterSeconds, trySidesTimes, squeezeSeconds } = crowdRules.blocked;
    if (movedMetres >= person.speed * person.paceShare * secondsPassed * belowShareOfPace) {
      person.secondsBlocked = 0;
      return;
    }
    person.secondsBlocked += secondsPassed;
    if (person.secondsBlocked < giveUpAfterSeconds) return;
    person.secondsBlocked = 0;
    person.timesBlocked++;
    if (person.timesBlocked <= trySidesTimes) {
      // Not every time: two people wedged against each other must not both step to the same side.
      if (person.random.next() < 0.5) person.sideShare = -person.sideShare;
      // Neither side helps: through the gap between the parked scooters, as people do.
      if (person.timesBlocked === trySidesTimes) person.squeezeSecondsLeft = squeezeSeconds;
      return;
    }
    this.turnBack(person);
  }

  private turnBack(person: Person): void {
    const blockedAhead = person.toPoint;
    [person.fromPoint, person.toPoint] = [person.toPoint, person.fromPoint];
    person.progress = 1 - person.progress;
    // Left and right have swapped; this keeps them on the edge of the road they're already on.
    person.sideShare = -person.sideShare;
    person.timesBlocked = 0;
    person.crossing = null;
    this.planTrip(person, person.toPoint, blockedAhead);
  }

  // -------------------------------------------------------------------------
  // Trips: everyone is on the way to somewhere
  // -------------------------------------------------------------------------

  /** The first time someone is seen: some are already standing about somewhere, the others are on their way. */
  private startTheirDay(person: Person): void {
    this.planTrip(person, person.toPoint, person.fromPoint);
    if (person.random.next() < tripRules.alreadyThereShare) {
      // Nobody has seen them yet, so they may as well be standing with someone nearby.
      const host = this.someoneToJoin(person, tripRules.meetingPlaces.startWithinMetres);
      if (host) {
        [person.fromPoint, person.toPoint, person.progress, person.sideShare] = [host.fromPoint, host.toPoint, host.progress, host.sideShare];
        person.position.copy(host.position);
        this.planTrip(person, person.toPoint, person.fromPoint);
      }
      // Into the very group they were put next to, or they would stand inside that person.
      this.stayAWhile(person, host ? this.groupOf(host) : null);
      // Part-way through their stay, so they don't all leave at once.
      if (person.stop) person.stop.secondsLeft *= person.random.next();
    }
  }

  /** Picks somewhere to go and the way there. `at` is the point they reach next; `cameFrom` is the one they'd rather not go straight back to. */
  private planTrip(person: Person, at: number, cameFrom: number): void {
    const { metres, goesTo, turnBackCostMetres } = tripRules;
    const pick = <Item>(list: Item[]): Item | undefined => list[Math.floor(person.random.next() * list.length)];
    const metresAway = (spot: WorldPoint) => Math.hypot(spot.x - this.points[at].x, spot.z - this.points[at].z);
    const isInReach = (spot: WorldPoint) => metresAway(spot) >= metres.min && metresAway(spot) <= metres.max;
    const choices = goesTo[person.typeId] ?? goesTo.everyoneElse;
    person.tripKind = person.random.pickWeighted(choices.map((choice) => choice.value), choices.map((choice) => choice.weight));
    person.tripSeller = person.tripKind === 'seller' ? (pick(this.sellers.filter(isInReach)) ?? null) : null;

    let goal: number | undefined;
    if (person.tripSeller) goal = this.farEndOfRoadBy(person.tripSeller);
    else {
      if (person.tripKind === 'seller') person.tripKind = 'doorstep';
      // Where people are already standing is where others go.
      const livelyPlaces = person.tripKind === 'meetingPlace' ? this.nearestPeople.flatMap((other) => (other !== person && (other.stop?.meetingPlace ?? -1) >= 0 ? [other.stop!.meetingPlace!] : [])) : [];
      const inReach = (places: number[]) => places.filter((point) => isInReach(this.points[point]));
      goal = pick(inReach(livelyPlaces)) ?? pick(inReach(person.tripKind === 'meetingPlace' ? this.meetingPlaces : this.doorsteps));
    }
    const goingStraightBack = (fromPoint: number, link: RoadLink) => fromPoint === at && link.point === cameFrom;
    person.route = goal === undefined ? null : this.routeFinder.find(at, goal, (fromPoint, link, lengthMetres) => lengthMetres + (goingStraightBack(fromPoint, link) ? turnBackCostMetres : 0));
    // Nowhere to go from here (a corner of the map cut off from the rest): just on to the next point.
    if (!person.route || person.route.length === 0) {
      const onwards = this.neighbours[at].filter((neighbour) => neighbour.point !== cameFrom);
      person.route = [(pick(onwards) ?? this.neighbours[at][0]).point];
    }
  }

  /** The point to walk to so that the way there passes a seller: of the road nearest to them, the end that is further off. */
  private farEndOfRoadBy(seller: Seller): number | undefined {
    let nearest: { point: number; metres: number } | null = null;
    for (const [index, start] of this.points.entries()) {
      if (Math.abs(start.x - seller.x) > tripRules.metres.max || Math.abs(start.z - seller.z) > tripRules.metres.max) continue;
      for (const link of this.neighbours[index]) {
        const end = this.points[link.point];
        const metres = distanceToSegment(seller.x, seller.z, start, end);
        const isFarEnd = Math.hypot(end.x - seller.x, end.z - seller.z) >= Math.hypot(start.x - seller.x, start.z - seller.z);
        if (isFarEnd && (!nearest || metres < nearest.metres)) nearest = { point: link.point, metres };
      }
    }
    return nearest?.point;
  }

  /** How far before a point they are clear of the roads that meet there. */
  private metresClearOf(point: number): number {
    return Math.max(...this.neighbours[point].map((link) => link.halfWidth)) + tripRules.standClearOfJunctionMetres;
  }

  /** At the end of a trip: stay a while, then on to somewhere else. */
  private arrive(person: Person): void {
    const place = person.toPoint;
    this.stayAWhile(person, person.tripKind === 'meetingPlace' ? place : null);
    this.planTrip(person, place, person.fromPoint);
  }

  /** Someone standing about close by whose group has room for one more. */
  private someoneToJoin(person: Person, withinMetres: number): Person | null {
    if (person.random.next() >= tripRules.meetingPlaces.joinChance) return null;
    const groupSize = (group: number) => this.nearestPeople.filter((other) => other.stop?.meetingPlace === group).length;
    return (
      this.nearestPeople.find(
        (other) =>
          other !== person &&
          other.stop?.isOffTheRoad &&
          Math.hypot(other.position.x - person.position.x, other.position.z - person.position.z) <= withinMetres &&
          (other.stop.meetingPlace === null || groupSize(other.stop.meetingPlace) < tripRules.meetingPlaces.atMostPeople),
      ) ?? null
    );
  }

  /** The group someone standing about belongs to; one who stood alone starts a group. */
  private groupOf(host: Person): number {
    return (host.stop!.meetingPlace ??= -1 - host.number);
  }

  /** Stands at the edge of the road, facing it, or with whoever is already standing there. */
  private stayAWhile(person: Person, meetingPlace: number | null = null): void {
    const { atMostPeople, standApartMetres, joinWithinMetres } = tripRules.meetingPlaces;
    if (meetingPlace === null) {
      const host = this.someoneToJoin(person, joinWithinMetres);
      if (host) meetingPlace = this.groupOf(host);
    }
    const seconds = meetingPlace === null ? tripRules.doorstepSeconds : tripRules.meetingPlaces.seconds;
    const [from, to] = [this.points[person.fromPoint], this.points[person.toPoint]];
    const length = Math.max(0.01, Math.hypot(to.x - from.x, to.z - from.z));
    const link = this.linkOf(person);
    const edgeMetres = Math.sign(person.sideShare || 1) * Math.max(0, (link ? Math.min(link.halfWidth, link.clearHalfWidth) : 1) - crowdRules.bodyWidthMetres / 2);
    const across = { x: -(to.z - from.z) / length, z: (to.x - from.x) / length };
    const middle = { x: from.x + (to.x - from.x) * person.progress, z: from.z + (to.z - from.z) * person.progress };
    let standAt = { x: middle.x + across.x * edgeMetres, z: middle.z + across.z * edgeMetres };
    let facing: WorldPoint = middle;
    let isOffTheRoad = true;

    const group = meetingPlace === null ? [] : this.nearestPeople.filter((other) => other !== person && other.stop?.meetingPlace === meetingPlace);
    if (group.length > 0 && group.length < atMostPeople) {
      // A ring: the first one stands at the edge, the ring's middle is half a ring towards the road, the others fill in round it.
      const first = group[0].stop!;
      const toRoad = Math.max(0.01, Math.hypot(first.facing.x - first.standAt.x, first.facing.z - first.standAt.z));
      const radius = standApartMetres / 2;
      const ringMiddle = { x: first.standAt.x + ((first.facing.x - first.standAt.x) / toRoad) * radius, z: first.standAt.z + ((first.facing.z - first.standAt.z) / toRoad) * radius };
      const startAngle = Math.atan2(first.standAt.z - ringMiddle.z, first.standAt.x - ringMiddle.x);
      const angle = startAngle + (group.length * 2 * Math.PI) / atMostPeople;
      standAt = { x: ringMiddle.x + Math.cos(angle) * radius, z: ringMiddle.z + Math.sin(angle) * radius };
      facing = ringMiddle;
      // The ring reaches into the road, so in a narrow gali they must make way.
      isOffTheRoad = false;
      for (const other of group) other.stop!.facing = ringMiddle;
    }
    person.stop = { standAt, facing, secondsLeft: person.random.between(seconds.min, seconds.max), seller: null, chattingWith: null, meetingPlace, isOffTheRoad };
    person.secondsBlocked = 0;
  }

  // -------------------------------------------------------------------------
  // How they move
  // -------------------------------------------------------------------------

  /** Setting off: from standing to their own pace in about a second, not at once. */
  private quicken(person: Person, secondsPassed: number): void {
    const { secondsToFullPace, arriveAtShare } = crowdRules.pace;
    // Quicker towards their own pace, slower the closer they are behind somebody: the push grows steeply over the last steps.
    // Nobody dawdles behind somebody in the middle of a road.
    const change = 1 / secondsToFullPace - (person.crossing ? 0 : this.pushFromPeopleAhead(person));
    person.paceShare = THREE.MathUtils.clamp(Math.max(person.paceShare, arriveAtShare) + change * secondsPassed, crowdRules.following.slowestShare, 1);
  }

  /**
   * How hard the people just ahead, going the same way, hold somebody back, in shares of their pace a second.
   * The formula is CrowdWalk's (github.com/crest-cassia/CrowdWalk → WalkAgent, social force): strength × e^(sharpness × (space − distance)).
   */
  private pushFromPeopleAhead(person: Person): number {
    const { spaceMetres, withinMetres, besideMetres, sameWayWithinDegrees, strength, sharpness } = crowdRules.following;
    const facing = THREE.MathUtils.degToRad(person.headingDegrees);
    const [forwardX, forwardZ] = [Math.sin(facing), -Math.cos(facing)];
    let push = 0;
    for (const other of this.nearestPeople) {
      if (other === person || !other.figure) continue;
      const [awayX, awayZ] = [other.position.x - person.position.x, other.position.z - person.position.z];
      const aheadMetres = awayX * forwardX + awayZ * forwardZ;
      if (aheadMetres <= 0 || aheadMetres > withinMetres || Math.abs(awayX * forwardZ - awayZ * forwardX) > besideMetres) continue;
      // Somebody coming towards them is walked round (stepRoundOtherPeople), not waited for; the same goes for somebody standing.
      if (other.paceShare === 0 || Math.cos(THREE.MathUtils.degToRad(other.headingDegrees) - facing) < Math.cos(THREE.MathUtils.degToRad(sameWayWithinDegrees))) continue;
      push += strength * Math.exp(sharpness * (spaceMetres - Math.hypot(awayX, awayZ)));
    }
    return push;
  }

  /** Swings arms and legs as fast as they are really moving, so feet never slide and nobody walks on the spot. */
  private animate(person: Person, movedMetres: number, secondsPassed: number): void {
    const { strideMetres, pace } = crowdRules;
    person.seconds += secondsPassed;
    const effort = Math.min(pace.mostEffort, movedMetres / secondsPassed / pace.walkMetresPerSecond);
    // People step round each other sideways a few centimetres; that is no walking.
    const wanted = effort < pace.standingBelowEffort ? 0 : effort;
    person.effortShown += THREE.MathUtils.clamp(wanted - person.effortShown, -secondsPassed / pace.settleSeconds, secondsPassed / pace.settleSeconds);
    // Slower walkers take shorter steps as well as fewer.
    const stride = strideMetres * npcTypes.types[person.typeId].heightShare * (0.5 + 0.5 * Math.max(0.2, person.effortShown));
    person.stridePhase += (movedMetres / stride) * Math.PI;
    const isInCompany = person.isTalking || (person.stop !== null && (person.stop.seller !== null || person.stop.chattingWith !== null || (person.stop.meetingPlace !== null && person.stop.facing !== null && this.nearestPeople.some((other) => other !== person && other.stop?.meetingPlace === person.stop!.meetingPlace))));
    person.figure?.animate(person.stridePhase, person.effortShown, { seconds: person.seconds, isInCompany });
  }

  /** Someone about to be run into gets out of the way: sideways, off the vehicle's path, the quicker the closer it is. */
  private dodgeVehicles(person: Person, secondsPassed: number, vehicles: VehicleOnTheMove[]): boolean {
    const { fasterThanMetresPerSecond, withinSeconds, clearByMetres, metresPerSecond } = crowdRules.dodge;
    for (const vehicle of vehicles) {
      if (vehicle.metresPerSecond < fasterThanMetresPerSecond) continue;
      const offsetX = person.position.x - vehicle.x;
      const offsetZ = person.position.z - vehicle.z;
      const aheadMetres = offsetX * vehicle.travelX + offsetZ * vehicle.travelZ;
      if (aheadMetres <= 0 || aheadMetres > vehicle.metresPerSecond * withinSeconds + vehicle.widthMetres) continue;
      const sideMetres = -offsetX * vehicle.travelZ + offsetZ * vehicle.travelX;
      const stillToGo = vehicle.widthMetres / 2 + crowdRules.bodyWidthMetres / 2 + clearByMetres - Math.abs(sideMetres);
      if (stillToGo <= 0) continue;
      const secondsLeft = Math.max(0.1, aheadMetres / vehicle.metresPerSecond);
      const speed = THREE.MathUtils.clamp(stillToGo / secondsLeft, metresPerSecond.min, metresPerSecond.max);
      // Away to the side they are already on.
      const side = sideMetres >= 0 ? 1 : -1;
      const step = Math.min(stillToGo, speed * secondsPassed);
      person.position.x += -vehicle.travelZ * side * step;
      person.position.z += vehicle.travelX * side * step;
      return true;
    }
    return false;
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

  /** The player pushing past: they step aside, to whichever side they already are on, and stay there. */
  private makeWayFor(player: WorldPoint, person: Person, secondsPassed: number): void {
    const { withinMetres, metresPerSecond } = crowdRules.makeWayForPlayer;
    const awayX = person.position.x - player.x;
    const awayZ = person.position.z - player.z;
    const distance = Math.hypot(awayX, awayZ);
    if (distance >= withinMetres || distance === 0) return;
    // Straight back and a little to their left, or they would just be pushed along in front of the player.
    const step = Math.min(withinMetres - distance, metresPerSecond * secondsPassed);
    const moveX = ((awayX + awayZ) / distance / Math.SQRT2) * step;
    const moveZ = ((awayZ - awayX) / distance / Math.SQRT2) * step;
    person.position.x += moveX;
    person.position.z += moveZ;
    if (person.stop) person.stop.standAt = { x: person.stop.standAt.x + moveX, z: person.stop.standAt.z + moveZ };
  }

  /** Moves a person who has walked into something solid back to its edge, so they slide round it instead of through it. */
  private keepOutOf(solidThings: Circle[], person: Person, sizeShare = 1): void {
    for (const thing of solidThings) {
      const awayX = person.position.x - thing.x;
      const awayZ = person.position.z - thing.z;
      const distance = Math.hypot(awayX, awayZ);
      const closestAllowed = (thing.radius + crowdRules.bodyWidthMetres / 2) * sizeShare;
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
