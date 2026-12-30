// The NPC vehicles: scooters, bikes, cars, autos and e-rickshaws driving the colony's roads.
// Who drives what, how many, and every rule below come from data/config/traffic.json.
//
// How one vehicle drives, each frame:
//   1. it is on a trip: along the cheapest way to a place some way off (routes.ts, traffic.json → trips);
//   2. it picks a lane: left of the middle (India drives on the left), moving over to get round things;
//   3. it steers at a spot further along that lane, or round the next corner, and slows before it gets there;
//   4. it drives as fast as the road is meant for, and stops at red signals (signalClock.ts);
//   5. it looks down the strip of road ahead and never goes faster than it can stop for
//      the nearest thing in it. That one rule is what keeps traffic from hitting anything.
// Now and then some pull over at the roadside, where people get on and off (vehicleRiders.ts); e-rickshaws do little else.
// Only the nearest few vehicles are drawn and really driven. The others within reach carry on
// along their way unseen, without looking out for each other, so traffic keeps flowing in and out.

import * as THREE from 'three';
import { generationRules, streetStyles, traffic, vehicleModelsOfKind, type drivingProfileOf } from '../config/worldConfig';
import { profileOfModel, pullShareAt } from '../player/enginePower';
import type { ChunkData } from '../schema/mapOutputSchemas';
import { circleAround, circlesCovering, type Circle } from '../player/collision';
import { isInsidePolygon, pointsFromFlat, overlapArea, rectangle } from '../world/geometry';
import { heapsAmong, stopsFeet, type Heap } from '../world/heaps';
import { soundHorn } from '../player/vehicleSounds';
import { MovingVehicleBody } from '../world/movingVehicle';
import type { WorldPoint } from '../world/projection';
import { roadHeightAt, roadHeightBetween } from '../world/roadBumps';
import { SeededRandom } from '../world/seededRandom';
import { stepUnderWheel, type Step } from '../world/steps';
import { directionOfHeading } from '../world/viewAngles';
import type { Crowd } from './crowd';
import type { HornBlown, ShownHand, VehicleOnTheMove } from './roadCrossing';
import type { RoadKind } from '../schema/common';
import { placeInQueue, shareOutAt } from './dayRhythm';
import { fitsOn, type RoadLink, type RoadNetwork } from './roadNetwork';
import { RouteFinder } from './routes';
import { SignalClock } from './signalClock';
import { StartingRoads } from './startingRoads';
import { VehicleRiders } from './vehicleRiders';
import { groundTiltUnder, type GroundHeight } from '../world/raisedGround';
import type { FastVehicle } from '../world/cameraPicture';
import { vehicleHeightMetres, vehicleTurnOnGround } from '../world/vehicleModels';

type TrafficFleetEntry = (typeof traffic.fleet)[number];

const { drawing, lanes, playersHorn, signals: signalRules, oneWay, steering, speed: speedRules, noAccidents, reversing, givingWay, honking, roadsideHalts, taxi, haltPlaces, gettingOnAndOff, trips } = traffic;
const { roundPlayer } = drawing;

/** Something a vehicle must not hit. */
interface Obstacle extends Circle {
  /** The player or a person: worth a honk. */
  getsHonkedAt: boolean;
  /** Another vehicle on the move: it will clear by itself, so only vehicles that filter change lane for it. */
  isMoving: boolean;
  /** Which way a vehicle on the move is going and how fast, in metres a second; left out for everything else. */
  velocity?: WorldPoint;
  /** How high it stands; left out for what always stands on the ground. */
  heightMetres?: number;
  /** See TrafficVehicle. */
  placeAtSignal?: number;
}

/** People, the player and other traffic get out of the way sooner or later, even when they stand still now; parked things never do. */
const movesOnByItself = (thing: Obstacle) => thing.getsHonkedAt || thing.velocity !== undefined;

/** A building's outline on the ground, with the box around it for a quick first check. */
interface BuildingWalls {
  outline: WorldPoint[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * The round of a vehicle that pulls over now and then: driving, pulling over, or waiting at the edge.
 * E-rickshaws are shared taxis (traffic.json → taxi); two-wheelers and autos halt less often
 * (traffic.json → roadsideHalts). What people do at a halt is in vehicleRiders.ts.
 */
interface RoadsideRound {
  state: 'running' | 'pullingOver' | 'waiting';
  secondsLeft: number;
  /** How long it drives between halts, and how long a halt lasts. */
  runSeconds: { min: number; max: number };
  waitSeconds: { min: number; max: number };
}

interface TrafficVehicle {
  number: number;
  /** Its place in the day's rhythm (see dayRhythm.ts): it is on the road while the hour's share is above it. */
  queuePlace: number;
  /** Whether it is on the road at this hour; null until first looked at. */
  isOut: boolean | null;
  kind: (typeof traffic.fleet)[number]['kind'];
  /** The model's id in street-styles.json → vehicles. */
  type: string;
  colour: string;
  lengthMetres: number;
  widthMetres: number;
  profile: ReturnType<typeof drivingProfileOf>;
  driverTypeId: string;
  position: WorldPoint;
  headingDegrees: number;
  /** Metres per second right now, and the speed it likes to do on the road it is on, if that is clear. */
  speed: number;
  cruiseSpeed: number;
  /** Its own top speed, and how fast its driver takes any road: 1 = as the road says. */
  fastestSpeed: number;
  temper: number;
  /** The stretch of road it is on: driving from one network point to the next. */
  fromPoint: number;
  toPoint: number;
  minRoadHalfWidth: number;
  /** The points still to drive through after toPoint, on the way to where it is going. */
  route: number[];
  /** The kinds of road it keeps to, e.g. cars stay out of the galis. */
  roadKinds: readonly RoadKind[];
  /** The roads it favours (traffic.json → fleet → mostlyOn), if it has any. */
  mostlyOn?: TrafficFleetEntry['mostlyOn'];
  /** Where across the road it is driving and where it wants to be (see traffic.json → lanes). */
  laneShare: number;
  wantedLaneShare: number;
  /** Its own favourite spot across the road, tried before traffic.json → lanes → tryInOrder. */
  ownLaneShare: number;
  /** Whether it changes lane to slip past slower traffic (traffic.json → fleet → filtersPastSlowerTraffic). */
  filtersPastSlowerTraffic: boolean;
  secondsUntilLaneRethink: number;
  secondsStuck: number;
  /** More than 0 while it is edging past something parked with hardly any room. */
  secondsSqueezingLeft: number;
  giveUpAfterSeconds: number;
  /** Backing out of somewhere too narrow to turn round in: it faces one way and travels the other. */
  isReversing: boolean;
  /** Backing off a little on a one-way road: how much further before it drives on. */
  backOffMetresLeft: number;
  /** Since a wall last stopped it; below 0 it is wedged between two and pays them no attention. */
  secondsSinceWall: number;
  secondsUntilNextHonk: number;
  /** The person whose held-out hand it has already made its mind up about, so it decides once and not every frame. */
  answeredHandOf: number | null;
  /** More than 0 while it is stopping (or stopped) to let that person cross. */
  secondsGivingWayLeft: number;
  /** Standing at a red signal: 1 = at the line, 2 = behind that one, and so on. 0 = not waiting for a signal. */
  placeAtSignal: number;
  /** More than 0 while it makes way for the player, who honked at this spot. */
  secondsMakingWayLeft: number;
  honkedAtFrom: WorldPoint;
  roadsideRound: RoadsideRound | null;
  random: SeededRandom;
  /** The parked vehicles and poles it could reach before they're looked up again (when the nearest vehicles are picked). */
  parkedThingsNearby: Obstacle[];
  /** The buildings close enough to drive into before they're looked up again. */
  buildingsNearby: BuildingWalls[];
  /** How high it stands, and whether that is up on a flyover with room for others to pass underneath. */
  heightMetres: number;
  isOverhead: boolean;
  /** How many ride along with the driver; while it is drawn, `riders` knows. */
  passengerCount: number;
  /** Only while it's one of the nearest vehicles. */
  body: MovingVehicleBody | null;
  riders: VehicleRiders | null;
}

/** The stretch of road a vehicle is on, as seen in its direction of travel. */
interface RoadAhead {
  start: WorldPoint;
  direction: WorldPoint;
  /** Unit direction to the left of travel: the side traffic keeps to. */
  left: WorldPoint;
  lengthMetres: number;
  /** From the middle to the road's edge or the nearest building wall, whichever is closer. */
  halfWidth: number;
  isOneWay: boolean;
  /** How far left of the middle its painted lanes run (RoadLink). */
  laneMiddles: number[];
  /** It is backing off along a one-way road. */
  isAgainstTheWay: boolean;
}

/** What the rest of the game tells traffic each frame. */
export interface TrafficSurroundings {
  player: WorldPoint;
  playerHeightMetres: number;
  /** The game clock, which decides how much of the fleet is out (see dayRhythm.ts). */
  hourOfDay: number;
  /** The player on foot, or the vehicle they're driving. */
  playerCircles: Circle[];
  /** Which way the player's vehicle is going and how fast, in metres a second. */
  playerVelocity: WorldPoint;
  peopleCircles: Circle[];
  /** People at the roadside holding a hand out to cross. */
  shownHands: ShownHand[];
  /** Things standing in the road that aren't in the map files: free vehicles, quest characters and their props. */
  standingCircles: Array<Circle & { heightMetres?: number }>;
  chunks: ChunkData[];
  /** The kerbs, slabs, bricks and heaps within reach of a spot. */
  stepsNear(spot: WorldPoint, reachMetres: number): Step[];
  /** Cows and dogs in the road: worth a honk, and most of them heed it. */
  animalCircles: Circle[];
  /** Told of every horn blown, for the animals to hear. */
  onHonk(horn: HornBlown): void;
  /** False while a menu is up, so horns don't sound over it. */
  canHonk: boolean;
}

/** A heap as drivers and passers-by see it: something round that never moves. */
const asStandingThing = ({ outline }: Heap): Obstacle => ({ ...circleAround(outline), getsHonkedAt: false, isMoving: false });

/** The name of a stretch of road, the same from either end. */
const roadKey = (onePoint: number, otherPoint: number) => `${Math.min(onePoint, otherPoint)}:${Math.max(onePoint, otherPoint)}`;

/** How far apart two directions on the ground are, 0 to 180 degrees. */
const degreesBetween = (one: WorldPoint, other: WorldPoint) => THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(one.x * other.x + one.z * other.z, -1, 1)));

/** How fast somebody going `metresPerSecond` takes a bend. */
function speedRoundBend(metresPerSecond: number, bendDegrees: number): number {
  const crawl = Math.min(metresPerSecond * steering.crawlShare, steering.crawlAtMostMetresPerSecond);
  return THREE.MathUtils.lerp(metresPerSecond, crawl, THREE.MathUtils.clamp((bendDegrees - steering.bendsFreelyDegrees) / (steering.slowestAtDegrees - steering.bendsFreelyDegrees), 0, 1));
}

/** The shortest turn from one compass heading to another, -180 to 180 degrees. */
function turnBetween(fromDegrees: number, toDegrees: number): number {
  return ((toDegrees - fromDegrees + 540) % 360) - 180;
}

/** Whether two things are near enough in height to meet, or one passes over the other. */
export const isSameLevel = (oneMetres: number, otherMetres: number) => Math.abs(oneMetres - otherMetres) < generationRules.flyovers.solidBelowMetres;
/** Whether something at this height has room for others to pass under it. */
export const isOverhead = (heightMetres: number, groundMetres: number) => heightMetres - groundMetres > generationRules.flyovers.solidBelowMetres;

export class Traffic {
  private readonly vehicles: TrafficVehicle[] = [];
  // The vehicles being drawn and driven right now: the nearest ones, picked again every so often.
  private nearestVehicles: TrafficVehicle[] = [];
  // Half a period later than the crowd's look-around (same period, npc-spawns.json): both in one frame made a hitch every half second.
  private secondsUntilRecheck = drawing.recheckEverySeconds / 2;
  // A chunk's parked vehicles, poles and heaps never move, so they're worked out once per chunk.
  private readonly parkedThingsOfChunk = new WeakMap<ChunkData, Obstacle[]>();
  private readonly dumpHeaps: Obstacle[];
  private readonly buildingWallsOfChunk = new WeakMap<ChunkData, BuildingWalls[]>();
  private readonly routeFinder: RouteFinder;
  readonly signalClock: SignalClock;
  /** Where each kind of vehicle may be put down, and how much of the fleet these roads have room for. */
  private readonly startingRoads = new Map<TrafficVehicle['kind'], { anyRoads: StartingRoads; favouriteRoads: StartingRoads; roomShare: number }>();
  /** The points of the network round the player, where the whole fleet is kept: the city is far too big for it. */
  private pointsRoundPlayer: number[] = [];
  private gatheredRound: WorldPoint | null = null;
  private hasNewRoads = false;
  private secondsOnTheClock = 0;
  private playerAtLastPick: WorldPoint | null = null;
  /** Stretches of road where something got stuck lately, as "lower point:higher point", and the clock time until which others go another way. */
  private readonly blockedRoads = new Map<string, number>();
  // The unseen vehicles take turns: whose turn was last, and how many turns are due.
  private lastUnseenMoved = -1;
  private unseenMovesOwed = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly network: RoadNetwork,
    private readonly takenVehicleIds: ReadonlySet<string>,
    private readonly groundHeightAt: GroundHeight,
    /** Where drivers and passengers come from, and where they go when they get down. */
    private readonly crowd: Crowd,
    /** The garbage of the dump yards, which is not in the chunks (manifest.json → groundLitter). */
    groundLitter: Record<string, number[]>,
  ) {
    this.dumpHeaps = heapsAmong(groundLitter).filter(stopsFeet).map(asStandingThing);
    this.routeFinder = new RouteFinder(network);
    this.signalClock = new SignalClock(network.signals);
    this.findStartingRoads();
    this.populate();
  }

  /** Finds the roads each kind of vehicle may be put down on, among those that begin at `points`. */
  private findStartingRoads(points?: number[]): void {
    for (const { kind, minRoadHalfWidthMetres, roadKinds, mostlyOn } of traffic.fleet) {
      const canUse = (link: RoadLink) => fitsOn(link, minRoadHalfWidthMetres) && roadKinds.includes(link.kind);
      const anyRoads = new StartingRoads(this.network, canUse, points);
      const favouriteRoads = new StartingRoads(this.network, (link) => canUse(link) && (mostlyOn?.roadKinds.includes(link.kind) ?? false), points);
      this.startingRoads.set(kind, { anyRoads, favouriteRoads, roomShare: Math.min(1, (favouriteRoads.areThere ? favouriteRoads : anyRoads).metres / roundPlayer.fleetFillsRoadMetres) });
    }
  }

  /** Call when the network has grown. */
  learnRoads(): void {
    this.signalClock.learnJunctions();
    this.hasNewRoads = true;
  }

  /** Keeps the fleet round the player: looks up the roads there again when they have gone some way. `isFarAway`: all who are left behind come along at once. */
  private gatherRound(player: WorldPoint): void {
    if (this.gatheredRound && !this.hasNewRoads && Math.hypot(player.x - this.gatheredRound.x, player.z - this.gatheredRound.z) < roundPlayer.lookAgainAfterMetres) return;
    const isFarAway = !this.gatheredRound || Math.hypot(player.x - this.gatheredRound.x, player.z - this.gatheredRound.z) > roundPlayer.withinMetres / 2;
    this.gatheredRound = { x: player.x, z: player.z };
    this.hasNewRoads = false;
    this.pointsRoundPlayer = this.network.points.flatMap((point, index) => (Math.hypot(point.x - player.x, point.z - player.z) < roundPlayer.withinMetres ? [index] : []));
    this.findStartingRoads(this.pointsRoundPlayer);
    if (isFarAway) for (const vehicle of this.vehicles) if (!vehicle.body && this.isLeftBehind(vehicle)) this.putSomewhere(vehicle);
  }

  /** Whether it is further from the player than the fleet is kept, while there are roads for it nearer to them. */
  private isLeftBehind({ position, kind }: TrafficVehicle): boolean {
    return this.gatheredRound !== null && Math.hypot(position.x - this.gatheredRound.x, position.z - this.gatheredRound.z) > roundPlayer.withinMetres + roundPlayer.lookAgainAfterMetres && this.startingRoads.get(kind)!.anyRoads.areThere;
  }

  /** Creates every vehicle in traffic.json → fleet, each from its own seeded random numbers. */
  private populate(): void {
    for (const fleetEntry of traffic.fleet) {
      const models = vehicleModelsOfKind(fleetEntry.kind);
      const favourite = fleetEntry.mostlyOn;
      if (models.length === 0 || !this.startingRoads.get(fleetEntry.kind)!.anyRoads.areThere) continue;

      for (let count = 0; count < fleetEntry.count; count++) {
        const random = new SeededRandom(`${traffic.seed}:${fleetEntry.kind}:${count}`);
        const pick = <Item>(list: Item[]) => list[Math.floor(random.next() * list.length)];
        const [type, model] = models[
          random.pickWeighted(
            models.map((_, index) => index),
            models.map(([, eachModel]) => eachModel.commonness ?? 1),
          )
        ];
        const colours = model.colours ?? generationRules.parkedVehicles.colours;
        const ownLaneShare = random.between(fleetEntry.ownLaneShare.min, fleetEntry.ownLaneShare.max);
        const vehicle: TrafficVehicle = {
          number: this.vehicles.length,
          queuePlace: placeInQueue(this.vehicles.length),
          isOut: null,
          kind: fleetEntry.kind,
          type,
          colour: random.pickWeighted(
            colours.map((option) => option.value),
            colours.map((option) => option.weight),
          ),
          lengthMetres: model.lengthMetres,
          widthMetres: model.widthMetres,
          profile: profileOfModel(type),
          driverTypeId: pick(fleetEntry.driverTypes),
          position: { x: 0, z: 0 },
          headingDegrees: 0,
          speed: 0,
          cruiseSpeed: 0,
          fastestSpeed: random.between(fleetEntry.fastestMetresPerSecond.min, fleetEntry.fastestMetresPerSecond.max),
          temper: random.between(speedRules.temper.min, speedRules.temper.max),
          fromPoint: 0,
          toPoint: 0,
          route: [],
          minRoadHalfWidth: fleetEntry.minRoadHalfWidthMetres,
          roadKinds: fleetEntry.roadKinds,
          mostlyOn: favourite,
          laneShare: ownLaneShare,
          wantedLaneShare: ownLaneShare,
          ownLaneShare,
          filtersPastSlowerTraffic: fleetEntry.filtersPastSlowerTraffic,
          secondsUntilLaneRethink: 0,
          secondsStuck: 0,
          secondsSqueezingLeft: 0,
          giveUpAfterSeconds: random.between(noAccidents.giveUpAfterSeconds.min, noAccidents.giveUpAfterSeconds.max),
          isReversing: false,
          backOffMetresLeft: 0,
          secondsSinceWall: Infinity,
          secondsUntilNextHonk: 0,
          answeredHandOf: null,
          secondsGivingWayLeft: 0,
          placeAtSignal: 0,
          secondsMakingWayLeft: 0,
          honkedAtFrom: { x: 0, z: 0 },
          roadsideRound: null,
          random,
          parkedThingsNearby: [],
          buildingsNearby: [],
          heightMetres: 0,
          isOverhead: false,
          passengerCount: 0,
          body: null,
          riders: null,
        };
        vehicle.passengerCount = this.newPassengerCount(vehicle);
        if (fleetEntry.kind === taxi.kind) {
          const startsWaiting = random.next() < taxi.startWaitingShare;
          const taxiRound = { runSeconds: taxi.runSeconds, waitSeconds: taxi.waitSeconds };
          vehicle.roadsideRound = startsWaiting
            ? { ...taxiRound, state: 'waiting', secondsLeft: random.between(0, taxi.waitSeconds.max) }
            : { ...taxiRound, state: 'running', secondsLeft: random.between(0, taxi.runSeconds.max) };
          if (startsWaiting) {
            vehicle.laneShare = vehicle.wantedLaneShare = taxi.waitAtLaneShare;
            vehicle.passengerCount = 0;
          }
        } else if (roadsideHalts.kinds.includes(fleetEntry.kind)) {
          // Part-way through a drive, so they don't all pull over at the same moment.
          const secondsLeft = random.between(0, roadsideHalts.runSeconds.max);
          vehicle.roadsideRound = { state: 'running', secondsLeft, runSeconds: roadsideHalts.runSeconds, waitSeconds: roadsideHalts.waitSeconds };
        }

        this.putSomewhere(vehicle);
        this.vehicles.push(vehicle);
      }
    }
  }

  /** Puts a vehicle nobody sees on some road of the map: most cars on a main road, only a few inside the colony. */
  private putSomewhere(vehicle: TrafficVehicle): void {
    const { anyRoads, favouriteRoads } = this.startingRoads.get(vehicle.kind)!;
    const startsOnFavourite = favouriteRoads.areThere && vehicle.random.next() < (vehicle.mostlyOn?.startShare ?? 0);
    const { fromPoint, toPoint } = (startsOnFavourite ? favouriteRoads : anyRoads).pick(vehicle.random);
    Object.assign(vehicle, { fromPoint, toPoint, route: [] });
    // Somewhere along it, in its lane, facing the way it's going.
    this.putOnItsRoad(vehicle, this.roadAheadOf(vehicle).lengthMetres * vehicle.random.next());
  }

  private newPassengerCount(vehicle: TrafficVehicle): number {
    const rules = gettingOnAndOff.passengersByKind[streetStyles.vehicles[vehicle.type].kind];
    if (!rules || vehicle.random.next() >= rules.chance) return 0;
    return rules.count.min + Math.floor(vehicle.random.next() * (rules.count.max - rules.count.min + 1));
  }

  /** Puts a vehicle nobody sees this far along the road it is on, in a lane it likes. */
  private putOnItsRoad(vehicle: TrafficVehicle, alongMetres: number): void {
    const road = this.roadAheadOf(vehicle);
    if (vehicle.roadsideRound?.state !== 'waiting') vehicle.laneShare = vehicle.wantedLaneShare = this.lanesToTry(vehicle, road, alongMetres)[0];
    const leftMetres = this.laneOffset(vehicle, road, vehicle.laneShare);
    vehicle.position = { x: road.start.x + road.direction.x * alongMetres + road.left.x * leftMetres, z: road.start.z + road.direction.z * alongMetres + road.left.z * leftMetres };
    vehicle.headingDegrees = THREE.MathUtils.radToDeg(Math.atan2(road.direction.x, -road.direction.z));
    vehicle.cruiseSpeed = this.speedLikedOn(vehicle, vehicle.fromPoint, vehicle.toPoint);
  }

  /** Nobody floors it in traffic, and a truck or an e-rickshaw could not even if it wanted to. */
  private pullOf({ speed, profile: { handling } }: TrafficVehicle): number {
    return Math.min(speedRules.accelerationMetresPerSecondSquared, handling.accelerationMetresPerSecondSquared * pullShareAt(speed / handling.topSpeedMetresPerSecond));
  }

  /** How fast it likes to go on a stretch of road that is clear. */
  private speedLikedOn(vehicle: TrafficVehicle, fromPoint: number, toPoint: number): number {
    const link = this.linkBetween(fromPoint, toPoint);
    if (!link) return vehicle.cruiseSpeed;
    // No divider, people on foot and doors that open: there nobody drives as fast as the sign says.
    const roomSpeed = link.kind === 'main' ? Infinity : link.clearHalfWidth * 2 * speedRules.forEachMetreOfWidth;
    return Math.min(vehicle.fastestSpeed, Math.min(link.metresPerSecond, roomSpeed) * vehicle.temper);
  }

  /** The stretch of road between two points, whichever way it may be driven. */
  private linkBetween(fromPoint: number, toPoint: number): RoadLink | undefined {
    return this.network.neighbours[fromPoint].find((link) => link.point === toPoint) ?? this.network.neighbours[toPoint].find((link) => link.point === fromPoint);
  }

  /** The stretch of road its way goes on along after this one; null if it does not know yet. */
  private roadAfterNext(vehicle: TrafficVehicle): RoadAhead | null {
    const nextPoint = vehicle.route[0];
    if (vehicle.isReversing || nextPoint === undefined || !this.network.neighbours[vehicle.toPoint].some((link) => link.point === nextPoint)) return null;
    return this.roadBetween(vehicle.toPoint, nextPoint, vehicle);
  }

  private roadAheadOf(vehicle: TrafficVehicle): RoadAhead {
    return this.roadBetween(vehicle.fromPoint, vehicle.toPoint, vehicle);
  }

  private roadBetween(fromPoint: number, toPoint: number, vehicle: TrafficVehicle): RoadAhead {
    const start = this.network.points[fromPoint];
    const end = this.network.points[toPoint];
    // Never quite zero, so the division below is safe on two points at the same spot.
    const lengthMetres = Math.max(0.01, Math.hypot(end.x - start.x, end.z - start.z));
    const direction = { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
    const link = this.linkBetween(fromPoint, toPoint);
    // The low walls of a flyover stand on its road.
    const wallMetres = link?.isFlyover ? streetStyles.flyovers.parapet.thicknessMetres : 0;
    return { start, direction, left: { x: direction.z, z: -direction.x }, lengthMetres, halfWidth: (link?.clearHalfWidth ?? vehicle.minRoadHalfWidth) - wallMetres, isOneWay: link?.isOneWay ?? false, laneMiddles: link?.laneMiddles ?? [], isAgainstTheWay: !this.network.neighbours[fromPoint].some((each) => each.point === toPoint) };
  }

  /** How far left of the middle of the road a lane is, for this vehicle on this road. */
  private laneOffset(vehicle: TrafficVehicle, road: RoadAhead, laneShare: number): number {
    const roomMetres = Math.max(0, road.halfWidth - vehicle.widthMetres / 2 - lanes.edgeGapMetres);
    // Nobody comes the other way on a one-way road, so what is the left half elsewhere is spread over the whole road there.
    if (!road.isOneWay) return laneShare * roomMetres;
    // Backing off along it, left and right have swapped.
    return (road.isAgainstTheWay ? -Math.max(-1, -laneShare * 2 - 1) : Math.max(-1, laneShare * 2 - 1)) * roomMetres;
  }

  /** The lane share that keeps it this far left of the middle: laneOffset the other way round. */
  private laneShareAt(vehicle: TrafficVehicle, road: RoadAhead, leftMetres: number): number {
    const roomMetres = Math.max(0.01, road.halfWidth - vehicle.widthMetres / 2 - lanes.edgeGapMetres);
    const share = THREE.MathUtils.clamp(leftMetres / roomMetres, -1, 1);
    return road.isOneWay ? (share + 1) / 2 : share;
  }

  /** Which side the next real turn on its way goes to, if it is near: it gets into that lane in time. */
  private sideOfNextTurn(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number): 'left' | 'right' | 'round' | null {
    let metres = road.lengthMetres - alongMetres;
    let [before, at] = [road, vehicle.toPoint];
    for (const next of vehicle.route) {
      if (metres > lanes.painted.turnLaneWithinMetres) return null;
      const after = this.roadBetween(at, next, vehicle);
      const turnDegrees = degreesBetween(before.direction, after.direction);
      if (turnDegrees > lanes.painted.turnRoundFromDegrees) return 'round';
      if (turnDegrees > lanes.painted.turnFromDegrees) return after.direction.x * before.left.x + after.direction.z * before.left.z > 0 ? 'left' : 'right';
      metres += after.lengthMetres;
      [before, at] = [after, next];
    }
    return null;
  }

  /** The places across this road it tries, best first. */
  private lanesToTry(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number): number[] {
    const makesWay = vehicle.secondsMakingWayLeft > 0;
    // On the wrong side past a whole queue it would only meet whoever has green.
    const anywhere = lanes.tryInOrder.filter((laneShare) => laneShare >= 0 || vehicle.placeAtSignal === 0);
    if (road.laneMiddles.length === 0) return makesWay ? [1, vehicle.ownLaneShare, ...anywhere] : [vehicle.ownLaneShare, ...anywhere];
    const shareAt = (leftMetres: number) => this.laneShareAt(vehicle, road, leftMetres);
    const turn = this.sideOfNextTurn(vehicle, road, alongMetres);
    const likes = turn === 'left' ? 1 : turn === 'right' ? 0 : vehicle.ownLaneShare;
    const painted = [...road.laneMiddles].sort((one, other) => Math.abs(shareAt(one) - likes) - Math.abs(shareAt(other) - likes));
    if (makesWay) {
      // Any lane but the one the player comes along, the left ones first.
      const hornLeft = this.placeOnRoad(vehicle.honkedAtFrom, road, alongMetres).leftMetres;
      const isPlayersLane = (leftMetres: number) => road.laneMiddles.every((other) => Math.abs(other - hornLeft) >= Math.abs(leftMetres - hornLeft));
      painted.sort((one, other) => Number(isPlayersLane(one)) - Number(isPlayersLane(other)) || other - one);
    }
    // Two-wheelers and autos slip through between the lanes as well.
    const betweenLanes = vehicle.filtersPastSlowerTraffic ? [...road.laneMiddles.slice(1).map((middle, lane) => (middle + road.laneMiddles[lane]) / 2), road.halfWidth] : [];
    return [...painted, ...betweenLanes].map(shareAt).concat(anywhere);
  }

  /** Whether it may move over to get past slower traffic here. On a big road nobody does just before a turn: those who turn would cut each other off. */
  private mayOvertake(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number): boolean {
    return road.laneMiddles.length > 1 ? !this.sideOfNextTurn(vehicle, road, alongMetres) : vehicle.filtersPastSlowerTraffic;
  }

  /** How far its way goes on more or less straight: beyond that, what lies ahead is not in its way. */
  private straightMetresAhead(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number, neededMetres: number): number {
    let metres = road.lengthMetres - alongMetres;
    let at = vehicle.toPoint;
    for (const next of vehicle.isReversing ? [] : vehicle.route) {
      if (metres >= neededMetres) break;
      const after = this.roadBetween(at, next, vehicle);
      if (degreesBetween(road.direction, after.direction) > lanes.painted.bendDegrees) break;
      metres += after.lengthMetres;
      at = next;
    }
    return metres;
  }

  // -------------------------------------------------------------------------
  // Which vehicles are drawn
  // -------------------------------------------------------------------------

  /** Works out which vehicles are nearest, and takes the others off the road. */
  private pickNearestVehicles(player: WorldPoint, hourOfDay: number, chunks: ChunkData[]): void {
    this.gatherRound(player);
    const distanceOf = (vehicle: TrafficVehicle) => Math.hypot(vehicle.position.x - player.x, vehicle.position.z - player.z);
    const vehiclesInRange = this.vehicles.filter((vehicle) => distanceOf(vehicle) <= drawing.activeWithinMetres);
    const shareOutNow = shareOutAt(traffic.dayRhythm.shareOutByHour, hourOfDay);
    for (const vehicle of vehiclesInRange) {
      // Leaving and joining the traffic happens away from the player, so nothing appears or vanishes in front of them.
      if (vehicle.isOut !== null && distanceOf(vehicle) < traffic.dayRhythm.changeOnlyBeyondMetres) continue;
      vehicle.isOut = vehicle.queuePlace < shareOutNow * this.startingRoads.get(vehicle.kind)!.roomShare;
    }
    // Arriving somewhere all at once (a new game, a loaded save) there is no "in front of them" yet.
    const hasJumped = !this.playerAtLastPick || Math.hypot(player.x - this.playerAtLastPick.x, player.z - this.playerAtLastPick.z) > drawing.joinOnlyBeyondMetres;
    this.playerAtLastPick = { x: player.x, z: player.z };
    // A vehicle joins only where there is room for it, and not under the player's nose.
    const standing = this.nearestVehicles.filter((vehicle) => vehicle.body);
    // There are thousands of parked vehicles and poles; sorting out each vehicle's few here keeps that work out of every frame.
    const lookAheadOf = (vehicle: TrafficVehicle) => Math.max(noAccidents.lookAheadMetres, lanes.lookAheadMetres, vehicle.cruiseSpeed * Math.max(noAccidents.lookAheadSeconds, lanes.painted.lookAheadSeconds));
    const furthestReachMetres = Math.max(...vehiclesInRange.map((vehicle) => lookAheadOf(vehicle) + vehicle.lengthMetres + vehicle.cruiseSpeed * drawing.recheckEverySeconds), 0);
    const wellWithinReachMetres = drawing.activeWithinMetres + furthestReachMetres;
    const parkedThings = this.parkedThingsNear(chunks, player, wellWithinReachMetres);
    const hasRoomToJoin = (vehicle: TrafficVehicle) => {
      // Put down on top of a parked one it could never move off again.
      const parts = circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres);
      if (!this.isOnFlyover(vehicle) && parts.some((part) => parkedThings.some((thing) => Math.hypot(thing.x - part.x, thing.z - part.z) < thing.radius + part.radius))) return false;
      const heightMetres = this.heightOnItsRoad(vehicle);
      return !standing.some((other) => other !== vehicle && isSameLevel(this.heightOnItsRoad(other), heightMetres) && Math.hypot(other.position.x - vehicle.position.x, other.position.z - vehicle.position.z) < (other.lengthMetres + vehicle.lengthMetres) / 2 + drawing.joinGapMetres);
    };
    const mayBeDrawn = (vehicle: TrafficVehicle) => {
      if (vehicle.body) return true;
      if ((!hasJumped && distanceOf(vehicle) < drawing.joinOnlyBeyondMetres) || !hasRoomToJoin(vehicle)) return false;
      // The next one asked must keep clear of this one too.
      standing.push(vehicle);
      return true;
    };
    const rankOf = (vehicle: TrafficVehicle) => distanceOf(vehicle) - (vehicle.body ? drawing.staysDrawnMetres : 0);
    const nearest = vehiclesInRange
      .filter((vehicle) => vehicle.isOut)
      .sort((one, other) => rankOf(one) - rankOf(other))
      .filter(mayBeDrawn)
      .slice(0, drawing.drawnAtMostVehicles);
    const stillDrawn = new Set(nearest);
    for (const vehicle of this.nearestVehicles) {
      if (stillDrawn.has(vehicle) || !vehicle.body) continue;
      this.scene.remove(vehicle.body.group);
      vehicle.passengerCount = vehicle.riders?.passengerCount ?? 0;
      vehicle.riders?.dispose();
      vehicle.riders = null;
      vehicle.body.dispose();
      vehicle.body = null;
      vehicle.speed = 0;
    }
    this.nearestVehicles = nearest;
    for (const vehicle of nearest) if (!vehicle.body && vehicle.roadsideRound?.state !== 'waiting') vehicle.speed = vehicle.cruiseSpeed * drawing.unseenPaceShare;

    const buildingWalls = chunks
      .flatMap((chunk) => this.buildingWallsIn(chunk))
      .filter((building) => building.minX < player.x + wellWithinReachMetres && building.maxX > player.x - wellWithinReachMetres && building.minZ < player.z + wellWithinReachMetres && building.maxZ > player.z - wellWithinReachMetres);
    for (const vehicle of nearest) {
      const reachMetres = lookAheadOf(vehicle) + vehicle.lengthMetres + vehicle.cruiseSpeed * drawing.recheckEverySeconds;
      vehicle.parkedThingsNearby = parkedThings.filter((thing) => Math.hypot(thing.x - vehicle.position.x, thing.z - vehicle.position.z) <= reachMetres + thing.radius);
      vehicle.buildingsNearby = buildingWalls.filter(
        (building) =>
          vehicle.position.x > building.minX - reachMetres &&
          vehicle.position.x < building.maxX + reachMetres &&
          vehicle.position.z > building.minZ - reachMetres &&
          vehicle.position.z < building.maxZ + reachMetres,
      );
    }
  }

  /**
   * Carries the vehicles nobody can see along their way, a stretch at a time. All over the map, or they would gather where
   * the moving part ends and the roads round the player would run empty; a few each frame, so that it costs hardly anything.
   */
  private moveUnseenVehicles(secondsPassed: number): void {
    const { unseenMovesEverySeconds } = drawing;
    this.unseenMovesOwed += (this.vehicles.length * secondsPassed) / unseenMovesEverySeconds;
    for (; this.unseenMovesOwed >= 1; this.unseenMovesOwed--) {
      this.lastUnseenMoved = (this.lastUnseenMoved + 1) % this.vehicles.length;
      const vehicle = this.vehicles[this.lastUnseenMoved];
      if (vehicle.body) continue;
      if (this.isLeftBehind(vehicle)) this.putSomewhere(vehicle);
      if (vehicle.roadsideRound?.state === 'waiting') {
        this.doRoadsideRound(vehicle, unseenMovesEverySeconds);
        continue;
      }
      vehicle.isReversing = false;
      let road = this.roadAheadOf(vehicle);
      let alongMetres = (vehicle.position.x - road.start.x) * road.direction.x + (vehicle.position.z - road.start.z) * road.direction.z + vehicle.cruiseSpeed * drawing.unseenPaceShare * unseenMovesEverySeconds;
      // On a fast road that can be several short stretches at once.
      for (let stretch = 0; stretch < trips.wanderRoads && alongMetres >= road.lengthMetres; stretch++) {
        alongMetres -= road.lengthMetres;
        // The end of a one-way road that goes on too narrow for it: it could never leave again, and they would all gather there.
        if (road.isOneWay && this.roadsOnwardFor(vehicle).length === 0) this.putSomewhere(vehicle);
        else this.takeNextRoad(vehicle);
        road = this.roadAheadOf(vehicle);
      }
      this.putOnItsRoad(vehicle, Math.min(alongMetres, road.lengthMetres));
    }
  }

  /** How high the road it is on lies: on a flyover, the deck. */
  private heightOnItsRoad(vehicle: TrafficVehicle): number {
    if (vehicle.body) return vehicle.heightMetres;
    return this.groundHeightAt(vehicle.position.x, vehicle.position.z, this.isOnFlyover(vehicle) ? this.deckLevelAt(vehicle, 0.5) : undefined);
  }

  // -------------------------------------------------------------------------
  // Every frame
  // -------------------------------------------------------------------------

  update(secondsPassed: number, surroundings: TrafficSurroundings): void {
    this.secondsOnTheClock += secondsPassed;
    this.signalClock.update(secondsPassed);
    this.secondsUntilRecheck -= secondsPassed;
    this.moveUnseenVehicles(secondsPassed);
    if (this.secondsUntilRecheck <= 0) {
      this.secondsUntilRecheck = drawing.recheckEverySeconds;
      this.pickNearestVehicles(surroundings.player, surroundings.hourOfDay, surroundings.chunks);
    }

    let vehiclesBuilt = 0;
    for (const vehicle of this.nearestVehicles) {
      // Spread over a few frames: building many vehicles at once would make the game stutter.
      if (vehicle.body || vehiclesBuilt >= drawing.newVehiclesPerFrame) continue;
      vehiclesBuilt++;
      vehicle.body = new MovingVehicleBody(vehicle.type, vehicle.colour);
      vehicle.riders = new VehicleRiders(this.crowd, vehicle, vehicle.driverTypeId, vehicle.passengerCount, vehicle.random);
      // Already standing at the roadside: it is there to pick people up.
      if (vehicle.roadsideRound?.state === 'waiting') vehicle.riders.startHalt(this.newPassengerCount(vehicle));
      this.placeBody(vehicle);
      this.scene.add(vehicle.body.group);
    }

    const asObstacles = (circles: Circle[], getsHonkedAt: boolean): Obstacle[] => circles.map((circle) => ({ ...circle, getsHonkedAt, isMoving: false }));
    const isPlayerMoving = Math.hypot(surroundings.playerVelocity.x, surroundings.playerVelocity.z) > noAccidents.standingStillBelowMetresPerSecond;
    const player = asObstacles(surroundings.playerCircles, true).map((obstacle) => ({ ...obstacle, heightMetres: surroundings.playerHeightMetres, isMoving: isPlayerMoving, velocity: surroundings.playerVelocity }));
    const standingThings = [...asObstacles([...surroundings.peopleCircles, ...surroundings.animalCircles], true), ...asObstacles(surroundings.standingCircles, false)];

    // Worked out once a frame for everyone, not once per pair of vehicles.
    const drawnVehicles = this.nearestVehicles.filter((vehicle) => vehicle.body);
    const obstaclesOf = new Map<TrafficVehicle, Obstacle[]>();
    for (const vehicle of drawnVehicles) {
      const isMoving = vehicle.speed > noAccidents.standingStillBelowMetresPerSecond;
      const facing = directionOfHeading(vehicle.headingDegrees);
      const metresPerSecond = vehicle.isReversing ? -vehicle.speed : vehicle.speed;
      const velocity = { x: facing.x * metresPerSecond, z: facing.z * metresPerSecond };
      obstaclesOf.set(vehicle, asObstacles(circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres), false).map((obstacle) => ({ ...obstacle, isMoving, velocity, placeAtSignal: vehicle.placeAtSignal })));
    }

    for (const vehicle of drawnVehicles) {
      // Only what is on its own level: a vehicle on a flyover and one passing below never meet.
      const otherTraffic = drawnVehicles.filter((other) => other !== vehicle && isSameLevel(other.heightMetres, vehicle.heightMetres)).flatMap((other) => obstaclesOf.get(other)!);
      const isBesideIt = (thing: Obstacle) => (thing.heightMetres === undefined ? !vehicle.isOverhead : isSameLevel(thing.heightMetres, vehicle.heightMetres));
      const nearbyThings = [...otherTraffic, ...[...player, ...standingThings].filter(isBesideIt), ...(vehicle.isOverhead || this.isTurningRoundAtTheEdge(vehicle) ? [] : vehicle.parkedThingsNearby)];
      this.drive(vehicle, secondsPassed, nearbyThings, surroundings);
    }
  }

  private parkedThingsIn(chunk: ChunkData): Obstacle[] {
    let things = this.parkedThingsOfChunk.get(chunk);
    if (!things) {
      things = [];
      for (const parked of chunk.parkedVehicles) {
        if (this.takenVehicleIds.has(parked.id)) continue;
        const model = streetStyles.vehicles[parked.type];
        for (const circle of circlesCovering(parked, parked.headingDegrees, model.lengthMetres, model.widthMetres)) things.push({ ...circle, getsHonkedAt: false, isMoving: false });
      }
      for (let index = 0; index < chunk.poles.length; index += 3) {
        things.push({ x: chunk.poles[index], z: chunk.poles[index + 1], radius: streetStyles.poles.radiusMetres.bottom, getsHonkedAt: false, isMoving: false });
      }
      things.push(...heapsAmong(chunk.streetMess).filter(stopsFeet).map(asStandingThing));
      this.parkedThingsOfChunk.set(chunk, things);
    }
    return things;
  }

  private buildingWallsIn(chunk: ChunkData): BuildingWalls[] {
    let walls = this.buildingWallsOfChunk.get(chunk);
    if (!walls) {
      walls = chunk.buildings.map((building) => {
        const outline = pointsFromFlat(building.footprint);
        const xs = outline.map((corner) => corner.x);
        const zs = outline.map((corner) => corner.z);
        return { outline, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
      });
      this.buildingWallsOfChunk.set(chunk, walls);
    }
    return walls;
  }

  /** True when either corner of the end it is travelling towards is about to be inside a building. */
  private isAboutToHitWall(vehicle: TrafficVehicle, travel: WorldPoint): boolean {
    const noseMetres = vehicle.lengthMetres / 2 + reversing.wallWithinMetres;
    return [1, -1].some((side) => {
      const x = vehicle.position.x + travel.x * noseMetres - (travel.z * side * vehicle.widthMetres) / 2;
      const z = vehicle.position.z + travel.z * noseMetres + (travel.x * side * vehicle.widthMetres) / 2;
      return vehicle.buildingsNearby.some(
        (building) => x > building.minX && x < building.maxX && z > building.minZ && z < building.maxZ && isInsidePolygon(x, z, building.outline),
      );
    });
  }

  /** Call when the player takes a parked vehicle from this chunk: its old spot is free road now. */
  forgetChunk(chunk: ChunkData): void {
    this.parkedThingsOfChunk.delete(chunk);
  }

  /** One frame of one vehicle: taxi work, road, lane, steering, speed, then the move itself. */
  private drive(vehicle: TrafficVehicle, secondsPassed: number, nearbyThings: Obstacle[], surroundings: TrafficSurroundings): void {
    this.doRoadsideRound(vehicle, secondsPassed);

    let road = this.roadAheadOf(vehicle);
    let alongMetres = (vehicle.position.x - road.start.x) * road.direction.x + (vehicle.position.z - road.start.z) * road.direction.z;
    // In a narrow gali the turn starts later, or it would cut the corner through a house.
    if (alongMetres >= road.lengthMetres - Math.min(steering.arriveWithinMetres, road.halfWidth * steering.arriveWithinHalfWidths)) {
      this.takeNextRoad(vehicle);
      road = this.roadAheadOf(vehicle);
      alongMetres = (vehicle.position.x - road.start.x) * road.direction.x + (vehicle.position.z - road.start.z) * road.direction.z;
    }

    // Lane: think again now and then, and drift towards the lane wanted.
    vehicle.secondsUntilLaneRethink -= secondsPassed;
    // Looking for a gap to pull into, it looks all the time.
    if (vehicle.roadsideRound?.state === 'pullingOver' && vehicle.wantedLaneShare !== taxi.waitAtLaneShare) vehicle.secondsUntilLaneRethink = Math.min(vehicle.secondsUntilLaneRethink, lanes.rethinkWhenBlockedSeconds);
    // Backing out, it keeps to the line it came in on.
    vehicle.secondsMakingWayLeft = Math.max(0, vehicle.secondsMakingWayLeft - secondsPassed);
    if (vehicle.secondsUntilLaneRethink <= 0 && !vehicle.isReversing) {
      vehicle.secondsUntilLaneRethink = lanes.holdSeconds;
      if (!this.shouldWaitBehind(vehicle, road, alongMetres, nearbyThings)) vehicle.wantedLaneShare = this.bestLane(vehicle, road, alongMetres, nearbyThings);
    }
    // Moving over is a gentle slant, not a turn: only so far sideways for every metre driven.
    const isPullingIn = vehicle.roadsideRound?.state === 'pullingOver' && vehicle.wantedLaneShare === taxi.waitAtLaneShare;
    // Pulling in it swings over more sharply, or it would be past the gap between the parked ones.
    const sidewaysMetresPerSecond = isPullingIn ? haltPlaces.sidewaysMetresPerSecond : THREE.MathUtils.clamp(vehicle.speed * lanes.sidewaysShareOfSpeed, lanes.sidewaysMetresPerSecond.min, lanes.sidewaysMetresPerSecond.max);
    const metresPerLaneShare = Math.abs(this.laneOffset(vehicle, road, 1) - this.laneOffset(vehicle, road, 0));
    const laneStep = (sidewaysMetresPerSecond / Math.max(metresPerLaneShare, 0.5)) * secondsPassed;
    vehicle.laneShare += THREE.MathUtils.clamp(vehicle.wantedLaneShare - vehicle.laneShare, -laneStep, laneStep);

    // Steering: turn towards a spot further along the lane; the faster, the further. Past the end of this road it lies on the next one.
    const nextRoad = this.roadAfterNext(vehicle);
    const metresToCorner = road.lengthMetres - alongMetres;
    const aimAheadMetres = THREE.MathUtils.clamp(vehicle.speed * steering.aimAheadSeconds, steering.aimAheadMetres, steering.aimAheadAtMostMetres);
    const roundCornerMetres = nextRoad ? Math.min(aimAheadMetres - metresToCorner, nextRoad.lengthMetres, Math.max(0, Math.min(road.halfWidth, nextRoad.halfWidth) - vehicle.widthMetres) * steering.roundCornerTimesRoom) : 0;
    const [aimRoad, aimAlongMetres] = nextRoad && roundCornerMetres > 0 ? [nextRoad, roundCornerMetres] : [road, Math.min(road.lengthMetres, alongMetres + aimAheadMetres)];
    const leftMetres = this.laneOffset(vehicle, aimRoad, vehicle.laneShare);
    const aimX = aimRoad.start.x + aimRoad.direction.x * aimAlongMetres + aimRoad.left.x * leftMetres - vehicle.position.x;
    const aimZ = aimRoad.start.z + aimRoad.direction.z * aimAlongMetres + aimRoad.left.z * leftMetres - vehicle.position.z;
    // Right on top of the spot, its direction means nothing; keep going straight.
    // Reversing, the spot is behind it, so it keeps its tail (not its nose) pointed at the spot.
    const headingWanted = THREE.MathUtils.radToDeg(Math.atan2(aimX, -aimZ)) + (vehicle.isReversing ? 180 : 0);
    const turnWanted = Math.hypot(aimX, aimZ) > 0.5 ? turnBetween(vehicle.headingDegrees, headingWanted) : 0;
    // A real vehicle turns by rolling, so a slow one turns slowly (but a stopped one still can, a little, or it could never unstick itself).
    const turnShare = THREE.MathUtils.clamp(vehicle.speed / steering.fullTurnAtMetresPerSecond, steering.turnShareWhenStopped, 1);
    // The front wheels only turn so far, so the longer it is, the wider its curve. Standing at a wall it still shuffles round, or it would never get away.
    const degreesPerMetre = THREE.MathUtils.radToDeg(Math.tan(THREE.MathUtils.degToRad(steering.mostWheelTurnDegrees)) / (vehicle.lengthMetres * steering.wheelbaseShare));
    const turnByWheels = degreesPerMetre * Math.max(vehicle.speed, steering.shuffleMetresPerSecond) * secondsPassed;
    const turnAllowed = Math.min(steering.turnDegreesPerSecond * turnShare * secondsPassed, turnByWheels);
    const headingAfterTurn = (vehicle.headingDegrees + THREE.MathUtils.clamp(turnWanted, -turnAllowed, turnAllowed) + 360) % 360;
    // Braking can't help against what stands beside it: turning, its corners would swing into that.
    // Out of patience it squeezes round all the same, or a knot of vehicles would never come undone.
    const isPatient = vehicle.secondsStuck < vehicle.giveUpAfterSeconds / 2;
    if (!isPatient || !this.wouldSwingIntoTraffic(vehicle, headingAfterTurn)) vehicle.headingDegrees = headingAfterTurn;
    const forward = directionOfHeading(vehicle.headingDegrees);
    // The way it is moving: backwards while reversing.
    const travelSign = vehicle.isReversing ? -1 : 1;
    const travel = { x: forward.x * travelSign, z: forward.z * travelSign };

    // Speed wanted: its usual speed, slower through corners, over bumps and when pulling over.
    let wantedSpeed = Math.min(speedRoundBend(vehicle.cruiseSpeed, Math.abs(turnWanted)), this.speedForWayAhead(vehicle, road, metresToCorner));
    if (vehicle.secondsMakingWayLeft > 0) wantedSpeed *= playersHorn.paceShare;
    if (vehicle.isReversing || vehicle.secondsSinceWall < 0) wantedSpeed = Math.min(wantedSpeed, reversing.metresPerSecond);
    if (vehicle.secondsSqueezingLeft > 0) wantedSpeed = Math.min(wantedSpeed, noAccidents.squeezeMetresPerSecond);
    const rearEnd = { x: vehicle.position.x - (travel.x * vehicle.lengthMetres) / 2, z: vehicle.position.z - (travel.z * vehicle.lengthMetres) / 2 };
    const bumpCheckMetres = vehicle.lengthMetres / 2 + speedRules.slowForBumpWithinMetres;
    const pastNextBump = { x: vehicle.position.x + travel.x * bumpCheckMetres, z: vehicle.position.z + travel.z * bumpCheckMetres };
    // The breakers and potholes on the map are all in roads on the ground.
    const chunksWithBumps = this.isOnFlyover(vehicle) ? [] : surroundings.chunks;
    const seesBumpMetres = bumpCheckMetres + vehicle.speed * speedRules.seesBumpWithinSeconds;
    const furtherOn = { x: vehicle.position.x + travel.x * seesBumpMetres, z: vehicle.position.z + travel.z * seesBumpMetres };
    const nextBumpHeight = roadHeightBetween(rearEnd, pastNextBump, chunksWithBumps);
    // On a big road nobody comes nearly to a stop for a pothole.
    if (nextBumpHeight > 0 || (nextBumpHeight < 0 && road.laneMiddles.length === 0)) wantedSpeed = Math.min(wantedSpeed, speedRules.overBumpMetresPerSecond);
    else if (wantedSpeed > speedRules.bumpAheadMetresPerSecond && roadHeightBetween(rearEnd, furtherOn, chunksWithBumps) !== 0) wantedSpeed = speedRules.bumpAheadMetresPerSecond;
    // Until it has found a gap at the edge it drives on at its usual pace.
    if (isPullingIn && this.isPlaceToHalt(vehicle, road, alongMetres)) wantedSpeed = Math.min(wantedSpeed, taxi.pullOverMetresPerSecond);
    const speedForHand = this.speedForShownHand(vehicle, travel, secondsPassed, surroundings);
    wantedSpeed = Math.min(wantedSpeed, speedForHand);
    // Stopped for a hand is waiting too: it mustn't count as stuck and turn round.
    const isWaitingOnPurpose = vehicle.roadsideRound?.state === 'waiting' || speedForHand === 0;
    if (isWaitingOnPurpose) wantedSpeed = 0;

    const speedForSignal = this.speedForSignals(vehicle, metresToCorner);
    wantedSpeed = Math.min(wantedSpeed, speedForSignal);

    // The no-accidents rule: never faster than it can stop for the nearest thing in its way.
    const inTheWay = this.nearestThingInTheWay(vehicle, road, alongMetres, travel, nearbyThings);
    let safeSpeed = Infinity;
    if (inTheWay) {
      const roomMetres = inTheWay.gapMetres - noAccidents.stopGapMetres;
      // The second limit stops a slow frame from carrying it through the last bit of room in one step.
      // What drives on ahead needs its own way to stop as well.
      const { velocity } = inTheWay.thing;
      const theirSpeed = inTheWay.thing.isMoving && velocity ? Math.max(0, velocity.x * travel.x + velocity.z * travel.z) : 0;
      safeSpeed = roomMetres <= 0 ? 0 : Math.min(Math.sqrt(theirSpeed ** 2 + 2 * speedRules.brakingMetresPerSecondSquared * roomMetres), roomMetres / secondsPassed);
      // Held up by something standing, or (for those who may pass it) by slower traffic: look for a way past soon.
      if (!inTheWay.thing.isMoving || this.mayOvertake(vehicle, road, alongMetres)) vehicle.secondsUntilLaneRethink = Math.min(vehicle.secondsUntilLaneRethink, lanes.rethinkWhenBlockedSeconds);
      // It lifts its foot early; the hard brakes above are for what steps out right in front.
      const followMetres = theirSpeed * noAccidents.followSeconds;
      wantedSpeed = Math.min(wantedSpeed, Math.sqrt(theirSpeed ** 2 + 2 * speedRules.gentleBrakingMetresPerSecondSquared * Math.max(0, roomMetres - followMetres)) * (theirSpeed > 0 ? Math.min(1, roomMetres / Math.max(followMetres, 0.1)) : 1));
      this.maybeHonk(vehicle, inTheWay, secondsPassed, surroundings);
    }
    vehicle.secondsUntilNextHonk -= secondsPassed;
    wantedSpeed = Math.min(wantedSpeed, safeSpeed, this.speedForCrossingTraffic(vehicle, travel));
    vehicle.speed =
      wantedSpeed > vehicle.speed
        ? Math.min(wantedSpeed, vehicle.speed + this.pullOf(vehicle) * secondsPassed)
        : Math.max(wantedSpeed, vehicle.speed - speedRules.brakingMetresPerSecondSquared * secondsPassed);
    // Brakes or no brakes: something that stepped out right in front must not be hit.
    vehicle.speed = Math.min(vehicle.speed, safeSpeed);

    vehicle.secondsSqueezingLeft = Math.max(0, vehicle.secondsSqueezingLeft - secondsPassed);
    if (vehicle.secondsStuck > noAccidents.squeezeAfterSeconds && inTheWay && !inTheWay.thing.getsHonkedAt && !inTheWay.thing.velocity) vehicle.secondsSqueezingLeft = noAccidents.squeezeAfterSeconds * 2;

    // Stuck (say, nose to nose in a gali) for too long: go back the way it came.
    const isStandingStill = vehicle.speed < noAccidents.standingStillBelowMetresPerSecond;
    const placeAhead = speedForSignal < noAccidents.standingStillBelowMetresPerSecond ? 0 : (inTheWay?.thing.placeAtSignal || Infinity);
    // Two who wait for each other in a circle would count on for ever: too long a queue is none.
    vehicle.placeAtSignal = isStandingStill && placeAhead < signalRules.longestQueue ? placeAhead + 1 : 0;
    vehicle.secondsStuck = isStandingStill && !isWaitingOnPurpose && vehicle.placeAtSignal === 0 ? vehicle.secondsStuck + secondsPassed : 0;
    // For a person it has more patience. Not for traffic: two vehicles nose to nose would wait for each other.
    const patienceTimes = inTheWay?.thing.getsHonkedAt ? noAccidents.patienceTimesForPeople : 1;
    if (vehicle.secondsStuck > vehicle.giveUpAfterSeconds * patienceTimes) {
      if (inTheWay && !inTheWay.thing.isMoving && !inTheWay.thing.getsHonkedAt) this.rememberBlockedRoad(vehicle);
      this.goBack(vehicle);
    }

    // A wall right in front (a corner cut too close, a gali tighter than the map says): stop dead and back out, never drive into the house.
    vehicle.secondsSinceWall += secondsPassed;
    if (vehicle.secondsSinceWall > 0 && this.isAboutToHitWall(vehicle, travel)) {
      vehicle.speed = 0;
      // Walls before and behind it: it would turn back and forth for ever. It scrapes along them for a moment instead.
      vehicle.secondsSinceWall = vehicle.secondsSinceWall < reversing.wedgedWithinSeconds ? -reversing.scrapesForSeconds : 0;
      this.goBack(vehicle, true);
    }

    if (vehicle.isReversing && vehicle.backOffMetresLeft > 0) {
      vehicle.backOffMetresLeft -= vehicle.speed * secondsPassed;
      // Far enough back: on the way it was going.
      if (vehicle.backOffMetresLeft <= 0) this.goBack(vehicle);
    }

    // Scraping along a wall is one thing, driving into the house another.
    if (vehicle.secondsSinceWall < 0) {
      const nextSpot = { x: vehicle.position.x + travel.x * vehicle.widthMetres, z: vehicle.position.z + travel.z * vehicle.widthMetres };
      if (vehicle.buildingsNearby.some((building) => isInsidePolygon(nextSpot.x, nextSpot.z, building.outline))) vehicle.speed = 0;
    }

    const movedMetres = vehicle.speed * secondsPassed * travelSign;
    vehicle.position.x += forward.x * movedMetres;
    vehicle.position.z += forward.z * movedMetres;
    this.placeBody(vehicle);
    vehicle.body!.roll(movedMetres);
    vehicle.body!.leanWithDriving(secondsPassed, vehicle.speed * travelSign, vehicle.headingDegrees);
    // Bricks and slabs lie about on the road and its wheels go over them. It drives around the taller heaps.
    const steps = this.isOnFlyover(vehicle) ? [] : surroundings.stepsNear(vehicle.position, vehicle.lengthMetres / 2).filter((step) => step.jumpedOverAtMetres === null);
    vehicle.body!.rideOver(
      secondsPassed,
      (alongVehicle, acrossVehicle, wheelRadius) => {
        const spot = { x: vehicle.position.x + forward.x * alongVehicle - forward.z * acrossVehicle, z: vehicle.position.z + forward.z * alongVehicle + forward.x * acrossVehicle };
        return stepUnderWheel(spot, vehicle.headingDegrees, wheelRadius, steps) || roadHeightAt(spot, chunksWithBumps);
      },
      steps.length > 0,
    );
  }

  /** The fastest it may go now to take every bend and slower road on its way in time. */
  private speedForWayAhead(vehicle: TrafficVehicle, road: RoadAhead, metresToCorner: number): number {
    if (vehicle.isReversing) return Infinity;
    const { easeOffMetresPerSecondSquared, arriveWithinMetres } = steering;
    const seesMetres = vehicle.speed ** 2 / (2 * easeOffMetresPerSecondSquared) + noAccidents.lookAheadMetres;
    let fastest = Infinity;
    let metres = metresToCorner;
    let [before, at] = [road, vehicle.toPoint];
    for (const next of vehicle.route) {
      if (metres > seesMetres) break;
      const after = this.roadBetween(at, next, vehicle);
      const speedThere = speedRoundBend(this.speedLikedOn(vehicle, at, next), degreesBetween(before.direction, after.direction));
      fastest = Math.min(fastest, Math.sqrt(speedThere ** 2 + 2 * easeOffMetresPerSecondSquared * Math.max(0, metres - arriveWithinMetres)));
      metres += after.lengthMetres;
      [before, at] = [after, next];
    }
    return fastest;
  }

  /** The fastest it may go because of a signal on its way: 0 at the stop line of a red one, Infinity if all is green. */
  private speedForSignals(vehicle: TrafficVehicle, metresToCorner: number): number {
    if (vehicle.isReversing) return Infinity;
    const brakesWithinMetres = vehicle.speed ** 2 / (2 * speedRules.brakingMetresPerSecondSquared);
    const seesMetres = vehicle.speed ** 2 / (2 * speedRules.gentleBrakingMetresPerSecondSquared) + noAccidents.lookAheadMetres;
    let noseToEndMetres = metresToCorner - vehicle.lengthMetres / 2;
    let [from, to] = [vehicle.fromPoint, vehicle.toPoint];
    for (const next of [...vehicle.route, null]) {
      const signal = this.signalClock.at(from, to);
      if (signal && signal.light !== 'green') {
        const toLineMetres = noseToEndMetres - signal.stopShortMetres;
        const roomMetres = toLineMetres - signalRules.stopBeforeLineMetres;
        // Over the line already, or too close to stop before it: it clears the junction.
        const drivesOn = toLineMetres < -signalRules.passedLineMetres || toLineMetres < brakesWithinMetres - signalRules.passedLineMetres;
        if (!drivesOn) return roomMetres <= 0 ? 0 : Math.sqrt(2 * speedRules.gentleBrakingMetresPerSecondSquared * roomMetres);
      }
      if (next === null || noseToEndMetres > seesMetres) break;
      const [start, end] = [this.network.points[to], this.network.points[next]];
      noseToEndMetres += Math.hypot(end.x - start.x, end.z - start.z);
      [from, to] = [to, next];
    }
    return Infinity;
  }

  /** The player honks from their vehicle: those ahead who go the same way make room, if they care. */
  hearHorn({ x, z, headingDegrees }: HornBlown): void {
    const ahead = directionOfHeading(headingDegrees);
    for (const vehicle of this.nearestVehicles) {
      const [offsetX, offsetZ] = [vehicle.position.x - x, vehicle.position.z - z];
      const aheadMetres = offsetX * ahead.x + offsetZ * ahead.z;
      const besideMetres = Math.abs(offsetX * ahead.z - offsetZ * ahead.x);
      if (!vehicle.body || aheadMetres <= 0 || aheadMetres > playersHorn.heardWithinMetres || besideMetres > playersHorn.besideMetres) continue;
      if (Math.abs(turnBetween(vehicle.headingDegrees, headingDegrees)) > playersHorn.sameWayWithinDegrees || vehicle.secondsMakingWayLeft > 0 || vehicle.random.next() >= playersHorn.chance) continue;
      vehicle.secondsMakingWayLeft = vehicle.random.between(playersHorn.makesWaySeconds.min, playersHorn.makesWaySeconds.max);
      vehicle.honkedAtFrom = { x, z };
      vehicle.secondsUntilLaneRethink = 0;
    }
  }

  /** Where the map ends it turns round on a road that is not really there, whatever pole stands in it. */
  private isTurningRoundAtTheEdge(vehicle: TrafficVehicle): boolean {
    return this.linkBetween(vehicle.fromPoint, vehicle.toPoint)?.isTurnRound ?? false;
  }

  private isOnFlyover(vehicle: TrafficVehicle): boolean {
    return this.linkBetween(vehicle.fromPoint, vehicle.toPoint)?.isFlyover ?? false;
  }

  /** How high the flyover is that it drives on, this share of the way along its stretch: another one may pass over it. Infinity = the topmost one there. */
  private deckLevelAt({ fromPoint, toPoint }: TrafficVehicle, shareAlong: number): number {
    const [from, to] = [fromPoint, toPoint].map((point) => this.network.deckLevels?.get(point) ?? Infinity);
    return Number.isFinite(from) && Number.isFinite(to) ? from + (to - from) * shareAlong : Infinity;
  }

  private placeBody(vehicle: TrafficVehicle): void {
    const [from, to] = [this.network.points[vehicle.fromPoint], this.network.points[vehicle.toPoint]];
    // On a flyover it takes the height of the road's middle beside it: turning round, it may swing out past the edge.
    const roadUnder: GroundHeight = this.isOnFlyover(vehicle)
      ? (x, z) => {
          const along = { x: to.x - from.x, z: to.z - from.z };
          const lengthMetres = Math.hypot(along.x, along.z) || 1;
          const share = ((x - from.x) * along.x + (z - from.z) * along.z) / lengthMetres ** 2;
          // A little before the start is fine: it turns onto a stretch of road just before reaching it.
          const onRoad = Math.max(-vehicle.lengthMetres / lengthMetres, Math.min(1, share));
          return this.groundHeightAt(from.x + along.x * onRoad, from.z + along.z * onRoad, this.deckLevelAt(vehicle, onRoad));
        }
      : (x, z) => this.groundHeightAt(x, z);
    const heightMetres = roadUnder(vehicle.position.x, vehicle.position.z);
    vehicle.heightMetres = heightMetres;
    vehicle.isOverhead = isOverhead(heightMetres, this.groundHeightAt(vehicle.position.x, vehicle.position.z));
    vehicle.body!.group.position.set(vehicle.position.x, heightMetres, vehicle.position.z);
    const tilt = groundTiltUnder(roadUnder, vehicle.position.x, vehicle.position.z, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres);
    vehicle.body!.group.rotation.copy(vehicleTurnOnGround(vehicle.headingDegrees, tilt));
  }

  /** The roads it could take at the end of this one, other than back. */
  private roadsOnwardFor(vehicle: TrafficVehicle): RoadLink[] {
    return this.network.neighbours[vehicle.toPoint].filter((link) => link.point !== vehicle.fromPoint && fitsOn(link, vehicle.minRoadHalfWidth) && vehicle.roadKinds.includes(link.kind));
  }

  /** At the end of a stretch of road: carry on down any road it fits on; at a dead end, go back. */
  private takeNextRoad(vehicle: TrafficVehicle): void {
    const onward = this.roadsOnwardFor(vehicle);
    if (onward.length === 0) {
      this.goBack(vehicle);
      return;
    }
    let nextPoint: number | undefined;
    if (vehicle.isReversing) {
      // Backed up to a junction: drive off forwards down a road it can swing into, or keep reversing if every road is behind it.
      const junction = this.network.points[vehicle.toPoint];
      const roadsToDriveOffDown = onward.filter((link) => {
        const roadEnd = this.network.points[link.point];
        const roadHeading = THREE.MathUtils.radToDeg(Math.atan2(roadEnd.x - junction.x, -(roadEnd.z - junction.z)));
        return Math.abs(turnBetween(vehicle.headingDegrees, roadHeading)) <= reversing.driveOffIfTurnUnderDegrees;
      });
      // With a wall at its nose it would be sent back into reverse the next moment, and so on for ever.
      if (roadsToDriveOffDown.length > 0 && !this.isAboutToHitWall(vehicle, directionOfHeading(vehicle.headingDegrees))) vehicle.isReversing = false;
      // Still reversing, it can only go down a road that lies behind it.
      const roadsBehind = onward.filter((link) => !roadsToDriveOffDown.includes(link));
      const wanted = vehicle.isReversing ? roadsBehind : roadsToDriveOffDown;
      const choices = wanted.length > 0 ? wanted : onward;
      nextPoint = choices[Math.floor(vehicle.random.next() * choices.length)].point;
      // From there it needs a new way to wherever it is going.
      vehicle.route = [];
    } else {
      if (vehicle.route.length === 0) this.planTrip(vehicle);
      nextPoint = vehicle.route.shift();
      if (!onward.some((link) => link.point === nextPoint)) nextPoint = onward[Math.floor(vehicle.random.next() * onward.length)].point;
    }
    const roadBefore = this.roadAheadOf(vehicle);
    vehicle.fromPoint = vehicle.toPoint;
    vehicle.toPoint = nextPoint!;
    vehicle.cruiseSpeed = this.speedLikedOn(vehicle, vehicle.fromPoint, vehicle.toPoint);
    // It knows where it goes next before it gets there, so that it slows for the turn and picks the lane for it.
    if (vehicle.route.length === 0 && !vehicle.isReversing) this.planTrip(vehicle);
    const road = this.roadAheadOf(vehicle);
    const turnDegrees = degreesBetween(roadBefore.direction, road.direction);
    if (road.laneMiddles.length > 0 && turnDegrees > lanes.painted.turnFromDegrees) {
      // Out of a turn into the lane on that side: heading for another one it would cut across those who turn beside it.
      // Where all turn right round, each keeps to its own side of the road.
      const isLeftTurn = road.direction.x * roadBefore.left.x + road.direction.z * roadBefore.left.z > 0;
      vehicle.wantedLaneShare = turnDegrees > lanes.painted.turnRoundFromDegrees ? vehicle.laneShare : this.laneShareAt(vehicle, road, isLeftTurn ? road.laneMiddles[0] : road.laneMiddles.at(-1)!);
      vehicle.secondsUntilLaneRethink = lanes.holdSeconds;
    } else if (road.laneMiddles.length !== roadBefore.laneMiddles.length) {
      // Other lanes, so it picks one of them at once.
      vehicle.secondsUntilLaneRethink = 0;
    }
  }

  /** Picks a place some way off and the cheapest way there: along the roads this kind of vehicle favours, round the ones where something is stuck. */
  private planTrip(vehicle: TrafficVehicle): void {
    const at = vehicle.toPoint;
    const { points, neighbours } = this.network;
    const canUse = (link: RoadLink) => fitsOn(link, vehicle.minRoadHalfWidth) && vehicle.roadKinds.includes(link.kind);
    const favours = (link: RoadLink) => vehicle.mostlyOn?.roadKinds.includes(link.kind) ?? true;
    const costOf = (fromPoint: number, link: RoadLink, lengthMetres: number) => {
      if (!canUse(link)) return Infinity;
      let cost = lengthMetres * (favours(link) ? 1 : trips.otherRoadsCostTimes);
      if (fromPoint === at && link.point === vehicle.fromPoint) cost += trips.turnBackCostMetres;
      if ((this.blockedRoads.get(roadKey(fromPoint, link.point)) ?? 0) > this.secondsOnTheClock) cost += trips.blockedRoadCostMetres;
      return cost;
    };
    // Most trips end on a road it favours; the others are the ones that bring it into the colony.
    const endsOnFavourite = vehicle.random.next() < (vehicle.mostlyOn?.stayShare ?? 0);
    const goals = (this.pointsRoundPlayer.length > 0 ? this.pointsRoundPlayer : [...points.keys()]).flatMap((index) => {
      const point = points[index];
      const metres = Math.hypot(point.x - points[at].x, point.z - points[at].z);
      return metres >= trips.metres.min && metres <= trips.metres.max && neighbours[index].some((link) => canUse(link) && (!endsOnFavourite || favours(link))) ? [index] : [];
    });
    vehicle.route = [];
    // The network is in a few pieces for some kinds of vehicle: a place that can't be reached means another try.
    for (let attempt = 0; attempt < trips.tries && goals.length > 0 && vehicle.route.length === 0; attempt++) {
      vehicle.route = this.routeFinder.find(at, goals[Math.floor(vehicle.random.next() * goals.length)], costOf, trips.wayAtMostMetres) ?? [];
    }
    if (vehicle.route.length === 0) vehicle.route = this.wayByChance(vehicle, canUse);
  }

  /** Turnings taken by chance. For who found no place to go: without a way it would look for one again at every bend. */
  private wayByChance(vehicle: TrafficVehicle, canUse: (link: RoadLink) => boolean): number[] {
    const way: number[] = [];
    let [before, here] = [vehicle.fromPoint, vehicle.toPoint];
    while (way.length < trips.wanderRoads) {
      const onward = this.network.neighbours[here].filter((link) => link.point !== before && canUse(link));
      if (onward.length === 0) break;
      const next = onward[Math.floor(vehicle.random.next() * onward.length)].point;
      way.push(next);
      [before, here] = [here, next];
    }
    return way;
  }

  /** Others keep off this stretch for a while, so a scooter parked across a gali doesn't trap one vehicle after another. */
  private rememberBlockedRoad(vehicle: TrafficVehicle): void {
    this.blockedRoads.set(roadKey(vehicle.fromPoint, vehicle.toPoint), this.secondsOnTheClock + trips.blockedRoadSeconds);
  }

  /**
   * Sends it back along the stretch of road it is on. Where the road has room it turns round;
   * where it hasn't (or `mustReverse`: there's a wall at its nose) it reverses out instead. On a one-way road it only ever backs off a little.
   */
  private goBack(vehicle: TrafficVehicle, mustReverse = false): void {
    const isOnOneWayRoad = this.linkBetween(vehicle.fromPoint, vehicle.toPoint)?.isOneWay ?? false;
    vehicle.secondsStuck = 0;
    // Nobody turns round on a one-way road: it backs off a little and tries again.
    if (isOnOneWayRoad && this.roadsOnwardFor(vehicle).length > 0) mustReverse = true;
    vehicle.backOffMetresLeft = isOnOneWayRoad && !vehicle.isReversing ? vehicle.lengthMetres * oneWay.backOffLengths : 0;
    vehicle.route = [];
    [vehicle.fromPoint, vehicle.toPoint] = [vehicle.toPoint, vehicle.fromPoint];
    // Left and right have swapped, so the same spot on the road is now the opposite lane share.
    vehicle.laneShare = -vehicle.laneShare;
    vehicle.wantedLaneShare = -vehicle.wantedLaneShare;
    vehicle.secondsUntilLaneRethink = 0;
    vehicle.giveUpAfterSeconds = vehicle.random.between(noAccidents.giveUpAfterSeconds.min, noAccidents.giveUpAfterSeconds.max);

    if (vehicle.isReversing) {
      // Blocked while backing out: it already faces the other way, so it just drives forwards again.
      vehicle.isReversing = false;
      return;
    }
    const roadWidthMetres = this.roadAheadOf(vehicle).halfWidth * 2;
    const hasRoomToTurnRound = roadWidthMetres >= vehicle.lengthMetres * (reversing.longVehiclesTurnRoundIfRoadIsLengthTimes[streetStyles.vehicles[vehicle.type].kind] ?? reversing.turnsRoundIfRoadIsLengthTimes);
    vehicle.isReversing = mustReverse || !hasRoomToTurnRound;
  }

  /** Whether turning to this heading would push it into other traffic, or further into it. Poles and parked vehicles don't count: in a narrow gali it would never get round a corner. */
  private wouldSwingIntoTraffic(vehicle: TrafficVehicle, headingAfterTurn: number): boolean {
    const outlineAt = (headingDegrees: number) => rectangle(vehicle.position, headingDegrees, vehicle.lengthMetres, vehicle.widthMetres);
    return this.nearestVehicles.some((other) => {
      if (other === vehicle || !other.body || !isSameLevel(other.heightMetres, vehicle.heightMetres)) return false;
      const metresApart = Math.hypot(other.position.x - vehicle.position.x, other.position.z - vehicle.position.z);
      if (metresApart > (other.lengthMetres + other.widthMetres + vehicle.lengthMetres + vehicle.widthMetres) / 2) return false;
      const othersOutline = rectangle(other.position, other.headingDegrees, other.lengthMetres, other.widthMetres);
      const areaAfter = overlapArea(outlineAt(headingAfterTurn), othersOutline);
      return areaAfter > 0 && areaAfter > overlapArea(outlineAt(vehicle.headingDegrees), othersOutline);
    });
  }

  /** The room it leaves beside something: hardly any while it edges past a parked vehicle, the usual for everyone who can move. */
  private sideGapTo(thing: Obstacle, vehicle: TrafficVehicle, usualMetres: number): number {
    return !movesOnByItself(thing) && vehicle.secondsSqueezingLeft > 0 ? noAccidents.squeezeSideGapMetres : usualMetres;
  }

  /**
   * Whether what is ahead in its lane will clear by itself (a person, the player, other traffic), so that it brakes and
   * waits instead of swerving. Only after standing there for a while does it look for a way round.
   */
  private shouldWaitBehind(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number, nearbyThings: Obstacle[]): boolean {
    const isInTurnLane = road.laneMiddles.length > 1 && this.sideOfNextTurn(vehicle, road, alongMetres) !== null;
    if (vehicle.secondsStuck >= lanes.waitBeforeGoingRoundSeconds && !isInTurnLane) return false;
    const leftMetres = this.laneOffset(vehicle, road, vehicle.wantedLaneShare);
    let nearest: Obstacle | null = null;
    let nearestAheadMetres = Math.max(lanes.lookAheadMetres, vehicle.speed * lanes.painted.lookAheadSeconds);
    for (const thing of nearbyThings) {
      const { aheadMetres, leftMetres: thingLeft } = this.placeOnRoad(thing, road, alongMetres);
      const isInLane = Math.abs(thingLeft - leftMetres) < vehicle.widthMetres / 2 + thing.radius + this.sideGapTo(thing, vehicle, lanes.sideGapMetres);
      if (!isInLane || aheadMetres <= 0 || aheadMetres >= nearestAheadMetres) continue;
      nearest = thing;
      nearestAheadMetres = aheadMetres;
    }
    if (vehicle.secondsMakingWayLeft > 0 || !nearest || !movesOnByItself(nearest)) return false;
    // At a red signal two-wheelers and autos wind their way to the front.
    if (nearest.placeAtSignal) return !vehicle.filtersPastSlowerTraffic;
    // Who may overtake does slip past what only drives slower the same way.
    const speedAlongRoad = (nearest.velocity?.x ?? 0) * road.direction.x + (nearest.velocity?.z ?? 0) * road.direction.z;
    return !(this.mayOvertake(vehicle, road, alongMetres) && speedAlongRoad > noAccidents.standingStillBelowMetresPerSecond);
  }

  /** How far ahead of the vehicle something is along its road, and how far to the left of the road's middle. */
  private placeOnRoad(thing: WorldPoint, road: RoadAhead, alongMetres: number): { aheadMetres: number; leftMetres: number } {
    const [offsetX, offsetZ] = [thing.x - road.start.x, thing.z - road.start.z];
    return { aheadMetres: offsetX * road.direction.x + offsetZ * road.direction.z - alongMetres, leftMetres: offsetX * road.left.x + offsetZ * road.left.z };
  }

  /** The first lane, in order of preference, with nothing standing in it; else the one that's clear the furthest. */
  private bestLane(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number, nearbyThings: Obstacle[]): number {
    if (vehicle.roadsideRound?.state === 'waiting') return taxi.waitAtLaneShare;
    // Looking for a place to halt, it takes the first gap at the edge it fits into.
    const isPullingOver = vehicle.roadsideRound?.state === 'pullingOver';
    const usualLanes = this.lanesToTry(vehicle, road, alongMetres);
    const lanesToTry = isPullingOver ? [taxi.waitAtLaneShare, ...usualLanes] : usualLanes;
    const mayOvertake = this.mayOvertake(vehicle, road, alongMetres);
    const leftNow = this.placeOnRoad(vehicle.position, road, alongMetres).leftMetres;

    // Only as far as its way goes straight on: beyond that "ahead" is some other road, or a building.
    const wouldLookMetres = Math.max(lanes.lookAheadMetres, vehicle.speed * lanes.painted.lookAheadSeconds);
    const lookAheadMetres = Math.min(wouldLookMetres, this.straightMetresAhead(vehicle, road, alongMetres, wouldLookMetres) + steering.arriveWithinMetres);
    let bestLaneShare = lanesToTry[0];
    let bestClearMetres = -1;
    for (const laneShare of lanesToTry) {
      const leftMetres = this.laneOffset(vehicle, road, laneShare);
      let clearMetres = lookAheadMetres;
      for (const thing of nearbyThings) {
        const { aheadMetres: thingAhead, leftMetres: thingLeft } = this.placeOnRoad(thing, road, alongMetres);
        const isInLane = Math.abs(thingLeft - leftMetres) < vehicle.widthMetres / 2 + thing.radius + this.sideGapTo(thing, vehicle, lanes.sideGapMetres);
        if (!isInLane) continue;
        if (thing.isMoving) {
          const speedAlongRoad = (thing.velocity?.x ?? 0) * road.direction.x + (thing.velocity?.z ?? 0) * road.direction.z;
          // Never into the side of somebody, or right in front of somebody faster.
          const isMovingOver = Math.abs(leftMetres - leftNow) > vehicle.widthMetres / 2;
          const bodiesMetres = vehicle.lengthMetres / 2 + thing.radius + lanes.painted.clearMetres;
          const comesUpMetres = Math.max(0, speedAlongRoad - vehicle.speed) * lanes.painted.moveOverSeconds;
          if (isMovingOver && road.laneMiddles.length > 0 && thingAhead < bodiesMetres && thingAhead > -bodiesMetres - comesUpMetres) {
            clearMetres = 0;
            break;
          }
          // Traffic on the move clears by itself. Only those who may pass it change lane for it, and only for
          // what is slower than they'd like to go (something coming the other way counts: it's far slower).
          if (!mayOvertake || speedAlongRoad > vehicle.cruiseSpeed - lanes.passWhenSlowerByMetresPerSecond) continue;
        }
        // Things beside the vehicle count too, so it doesn't move over into one.
        const isAlongside = thingAhead > -vehicle.lengthMetres / 2 - thing.radius && thingAhead < lookAheadMetres;
        if (isAlongside) clearMetres = Math.min(clearMetres, Math.max(0, thingAhead - vehicle.lengthMetres / 2 - thing.radius));
      }
      const neededMetres = isPullingOver && laneShare === taxi.waitAtLaneShare ? Math.min(lookAheadMetres, haltPlaces.gapAheadMetres) : lookAheadMetres;
      if (clearMetres >= neededMetres) return laneShare;
      if (clearMetres > bestClearMetres) {
        bestClearMetres = clearMetres;
        bestLaneShare = laneShare;
      }
    }
    return bestLaneShare;
  }

  /** The nearest thing in the strip of road the vehicle is about to drive over, and the gap to it. */
  private nearestThingInTheWay(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number, forward: WorldPoint, nearbyThings: Obstacle[]): { thing: Obstacle; gapMetres: number } | null {
    let nearest: { thing: Obstacle; gapMetres: number } | null = null;
    const wouldLookMetres = Math.max(noAccidents.lookAheadMetres, vehicle.speed * noAccidents.lookAheadSeconds);
    const lookAheadMetres = wouldLookMetres > noAccidents.lookAheadMetres ? Math.max(noAccidents.lookAheadMetres, Math.min(wouldLookMetres, this.straightMetresAhead(vehicle, road, alongMetres, wouldLookMetres))) : wouldLookMetres;
    const laneMetres = this.laneOffset(vehicle, road, vehicle.wantedLaneShare);
    for (const thing of nearbyThings) {
      const offsetX = thing.x - vehicle.position.x;
      const offsetZ = thing.z - vehicle.position.z;
      const aheadMetres = offsetX * forward.x + offsetZ * forward.z;
      // Far ahead it goes by the lane it is in: its nose never points quite straight along the road.
      const sideMetres = aheadMetres > noAccidents.lookAheadMetres ? this.placeOnRoad(thing, road, alongMetres).leftMetres - laneMetres : -offsetX * forward.z + offsetZ * forward.x;
      // Things beside or behind the vehicle can't be helped by braking.
      if (aheadMetres <= vehicle.lengthMetres / 2 - thing.radius || aheadMetres > lookAheadMetres) continue;
      if (Math.abs(sideMetres) >= vehicle.widthMetres / 2 + thing.radius + this.sideGapTo(thing, vehicle, noAccidents.sideGapMetres)) continue;
      const gapMetres = aheadMetres - vehicle.lengthMetres / 2 - thing.radius;
      if (!nearest || gapMetres < nearest.gapMetres) nearest = { thing, gapMetres };
    }
    return nearest;
  }

  /**
   * The fastest it may go because of a vehicle whose way crosses its own, at a junction: whoever
   * would reach the crossing point first goes first, the other one slows down short of it.
   */
  private speedForCrossingTraffic(vehicle: TrafficVehicle, travel: WorldPoint): number {
    const { lookAheadMetres, reachedWithinSeconds, stopShortMetres, slowestMetresPerSecond } = traffic.crossingTraffic;
    let fastest = Infinity;
    for (const other of this.nearestVehicles) {
      if (other === vehicle || !other.body || other.speed < slowestMetresPerSecond || !isSameLevel(other.heightMetres, vehicle.heightMetres)) continue;
      const facing = directionOfHeading(other.headingDegrees);
      const otherSign = other.isReversing ? -1 : 1;
      const otherTravel = { x: facing.x * otherSign, z: facing.z * otherSign };
      // How square the two ways are: 0 = along each other (following, or oncoming), 1 = straight across.
      const across = travel.x * otherTravel.z - travel.z * otherTravel.x;
      if (Math.abs(across) < 0.4) continue;
      const gapX = other.position.x - vehicle.position.x;
      const gapZ = other.position.z - vehicle.position.z;
      const metresToCrossing = (gapX * otherTravel.z - gapZ * otherTravel.x) / across;
      const otherMetres = (gapX * travel.z - gapZ * travel.x) / across;
      if (metresToCrossing <= 0 || metresToCrossing > Math.max(lookAheadMetres, vehicle.speed * reachedWithinSeconds) || otherMetres <= 0) continue;
      const seconds = metresToCrossing / Math.max(vehicle.speed, slowestMetresPerSecond);
      const otherSeconds = otherMetres / other.speed;
      if (Math.abs(seconds - otherSeconds) > reachedWithinSeconds) continue;
      const goesFirst = Math.abs(seconds - otherSeconds) < 0.1 ? vehicle.number < other.number : seconds < otherSeconds;
      if (goesFirst) continue;
      const roomMetres = metresToCrossing - vehicle.lengthMetres / 2 - other.widthMetres / 2 - stopShortMetres;
      // Already in the crossing: standing still there would only block it.
      if (roomMetres > 0) fastest = Math.min(fastest, Math.sqrt(2 * speedRules.brakingMetresPerSecondSquared * roomMetres));
    }
    return fastest;
  }

  /**
   * The fastest it may go because of someone ahead holding a hand out to cross: Infinity if nobody
   * is, or if this driver isn't giving way. The driver decides once per person (traffic.json → givingWay).
   */
  private speedForShownHand(vehicle: TrafficVehicle, travel: WorldPoint, secondsPassed: number, surroundings: TrafficSurroundings): number {
    let nearestHand: ShownHand | null = null;
    let nearestAheadMetres: number = givingWay.seeHandWithinMetres;
    // Backing out of a gali, the driver is looking over a shoulder, not at the roadside.
    for (const hand of vehicle.isReversing || vehicle.isOverhead ? [] : surroundings.shownHands) {
      const aheadMetres = (hand.x - vehicle.position.x) * travel.x + (hand.z - vehicle.position.z) * travel.z;
      const besideMetres = Math.abs(-(hand.x - vehicle.position.x) * travel.z + (hand.z - vehicle.position.z) * travel.x);
      if (aheadMetres <= vehicle.lengthMetres / 2 || aheadMetres >= nearestAheadMetres || besideMetres > givingWay.seeHandBesideMetres) continue;
      nearestHand = hand;
      nearestAheadMetres = aheadMetres;
    }
    if (!nearestHand) {
      vehicle.answeredHandOf = null;
      vehicle.secondsGivingWayLeft = 0;
      return Infinity;
    }

    const roomMetres = nearestAheadMetres - vehicle.lengthMetres / 2 - givingWay.stopShortMetres;
    if (vehicle.answeredHandOf !== nearestHand.personNumber) {
      vehicle.answeredHandOf = nearestHand.personNumber;
      const kind = streetStyles.vehicles[vehicle.type].kind;
      const isWilling = nearestHand.secondsShown >= givingWay.everyoneGivesWayAfterSeconds || vehicle.random.next() < (givingWay.chanceByKind[kind] ?? givingWay.chanceForOtherKinds);
      // Too close to stop gently: it carries on, as a real driver would, rather than slam the brakes.
      const canStopInTime = roomMetres >= vehicle.speed ** 2 / (2 * speedRules.brakingMetresPerSecondSquared);
      vehicle.secondsGivingWayLeft = isWilling && canStopInTime ? givingWay.waitAtMostSeconds : 0;
      // Not stopping: a honk to say so.
      if (vehicle.secondsGivingWayLeft === 0) this.maybeHonk(vehicle, { thing: { ...nearestHand, radius: 0, getsHonkedAt: true, isMoving: false }, gapMetres: 0 }, secondsPassed, surroundings);
    }
    if (vehicle.secondsGivingWayLeft <= 0) return Infinity;
    vehicle.secondsGivingWayLeft -= secondsPassed;
    return roomMetres <= 0 ? 0 : Math.sqrt(2 * speedRules.brakingMetresPerSecondSquared * roomMetres);
  }

  /** Honks at the player or a person in the way; quieter the further the vehicle is from the player. */
  private maybeHonk(vehicle: TrafficVehicle, inTheWay: { thing: Obstacle; gapMetres: number }, secondsPassed: number, surroundings: TrafficSurroundings): void {
    if (!surroundings.canHonk || !inTheWay.thing.getsHonkedAt || inTheWay.gapMetres > honking.honkWithinMetres || vehicle.secondsUntilNextHonk > 0) return;
    vehicle.secondsUntilNextHonk = vehicle.random.between(honking.againAfterSeconds.min, honking.againAfterSeconds.max) + secondsPassed;
    const metresFromPlayer = Math.hypot(vehicle.position.x - surroundings.player.x, vehicle.position.z - surroundings.player.z);
    const loudnessShare = 1 - metresFromPlayer / honking.heardWithinMetres;
    if (loudnessShare > 0) soundHorn(vehicle.profile.horn, loudnessShare);
    // On the road below nobody minds a horn up on the flyover.
    if (!vehicle.isOverhead) surroundings.onHonk({ x: vehicle.position.x, z: vehicle.position.z, headingDegrees: vehicle.headingDegrees });
  }

  /** One step of a round: drive, pull over where there is a place for it, stand there while people get on and off, set off again. */
  private doRoadsideRound(vehicle: TrafficVehicle, secondsPassed: number): void {
    const job = vehicle.roadsideRound;
    if (!job) return;
    job.secondsLeft -= secondsPassed;
    if (job.state === 'running' && job.secondsLeft <= 0) {
      job.state = 'pullingOver';
      vehicle.secondsUntilLaneRethink = 0;
    } else if (job.state === 'pullingOver' && this.hasReachedPlaceToHalt(vehicle)) {
      job.state = 'waiting';
      job.secondsLeft = vehicle.random.between(job.waitSeconds.min, job.waitSeconds.max);
      vehicle.riders?.startHalt(this.newPassengerCount(vehicle));
    } else if (job.state === 'waiting') {
      // Nobody gets on or off while it still rolls.
      if (vehicle.speed > 0) return;
      const isEveryoneSettled = vehicle.riders?.update(secondsPassed, job.secondsLeft, (spot) => this.isRoomToStand(vehicle, spot)) ?? true;
      if (job.secondsLeft > 0 || !isEveryoneSettled) return;
      job.state = 'running';
      job.secondsLeft = vehicle.random.between(job.runSeconds.min, job.runSeconds.max);
      if (!vehicle.riders) vehicle.passengerCount = this.newPassengerCount(vehicle);
      vehicle.secondsUntilLaneRethink = 0;
    }
  }

  /** Whether this bit of road is one to halt on (traffic.json → haltPlaces): never in a junction, on a flyover or where it would block the way. */
  private isPlaceToHalt(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number): boolean {
    if (vehicle.isReversing || this.isOnFlyover(vehicle) || this.isTurningRoundAtTheEdge(vehicle)) return false;
    if (road.halfWidth * 2 - vehicle.widthMetres - lanes.edgeGapMetres < haltPlaces.leavesRoomMetres) return false;
    const clearMetres = vehicle.lengthMetres / 2 + haltPlaces.clearOfJunctionMetres;
    const isJunction = (point: number) => this.network.neighbours[point].length > 2;
    if (alongMetres < clearMetres && isJunction(vehicle.fromPoint)) return false;
    if (road.lengthMetres - alongMetres < clearMetres && isJunction(vehicle.toPoint)) return false;
    return this.crowd.isNearAStreet(vehicle.position, haltPlaces.walkableStreetMetres);
  }

  /** Whether it stands at the edge of the road, straight along it, at a place to halt. */
  private hasReachedPlaceToHalt(vehicle: TrafficVehicle): boolean {
    if (vehicle.laneShare !== taxi.waitAtLaneShare) return false;
    const road = this.roadAheadOf(vehicle);
    const { aheadMetres: alongMetres, leftMetres } = this.placeOnRoad(vehicle.position, road, 0);
    if (Math.abs(leftMetres - this.laneOffset(vehicle, road, taxi.waitAtLaneShare)) > haltPlaces.alongsideMetres) return false;
    const roadHeading = THREE.MathUtils.radToDeg(Math.atan2(road.direction.x, -road.direction.z));
    if (Math.abs(turnBetween(vehicle.headingDegrees, roadHeading)) > haltPlaces.alongsideDegrees) return false;
    return this.isPlaceToHalt(vehicle, road, alongMetres);
  }

  /** Whether somebody could stand here beside the vehicle: clear of walls, poles, heaps and what is parked. */
  private isRoomToStand(vehicle: TrafficVehicle, spot: WorldPoint): boolean {
    const { standingRoomMetres } = gettingOnAndOff;
    if (vehicle.parkedThingsNearby.some((thing) => Math.hypot(thing.x - spot.x, thing.z - spot.z) < thing.radius + standingRoomMetres)) return false;
    const around = [spot, ...[1, -1].flatMap((side) => [{ x: spot.x + side * standingRoomMetres, z: spot.z }, { x: spot.x, z: spot.z + side * standingRoomMetres }])];
    return !vehicle.buildingsNearby.some((building) => around.some((corner) => isInsidePolygon(corner.x, corner.z, building.outline)));
  }

  // -------------------------------------------------------------------------
  // What the rest of the game asks
  // -------------------------------------------------------------------------

  /** Outlines of the vehicles on the road right now, on the player's own level, for them to bump into. */
  outlines(playerHeightMetres: number): WorldPoint[][] {
    return this.nearestVehicles.filter((vehicle) => vehicle.body && isSameLevel(vehicle.heightMetres, playerHeightMetres)).map((vehicle) => rectangle(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres));
  }

  /**
   * The vehicles trying to get somewhere, for people to step aside from. One stopped for a person
   * still counts, or the person would stay in the road and the two would wait for each other forever.
   */
  drivingVehicleCircles(): Circle[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body && !vehicle.isOverhead && vehicle.roadsideRound?.state !== 'waiting')
      .map((vehicle) => ({ x: vehicle.position.x, z: vehicle.position.z, radius: vehicle.widthMetres / 2 }));
  }

  /** The traffic with its direction and speed, for people to look at before they cross. */
  vehiclesOnTheMove(): VehicleOnTheMove[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body && !vehicle.isOverhead)
      .map((vehicle) => {
        const facing = directionOfHeading(vehicle.headingDegrees);
        const travelSign = vehicle.isReversing ? -1 : 1;
        return { id: `traffic-${vehicle.number}`, x: vehicle.position.x, z: vehicle.position.z, travelX: facing.x * travelSign, travelZ: facing.z * travelSign, metresPerSecond: vehicle.speed, lengthMetres: vehicle.lengthMetres, widthMetres: vehicle.widthMetres };
      });
  }

  /** The traffic on the road, the nearest first, for the camera to blur what goes fast. */
  vehiclesToBlur(): FastVehicle[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body && !vehicle.isReversing)
      .map((vehicle) => {
        const facing = directionOfHeading(vehicle.headingDegrees);
        const { lengthMetres, widthMetres } = vehicle;
        return { x: vehicle.position.x, y: vehicle.heightMetres, z: vehicle.position.z, speedX: facing.x * vehicle.speed, speedZ: facing.z * vehicle.speed, lengthMetres, widthMetres, heightMetres: vehicleHeightMetres(vehicle.type) };
      });
  }

  /** The parked vehicles, poles and heaps of these chunks no further than this from a spot, for people not to walk through. */
  parkedCircles(chunks: ChunkData[], spot: WorldPoint, withinMetres: number): Circle[] {
    return this.parkedThingsNear(chunks, spot, withinMetres);
  }

  /** There are tens of thousands of them, and everybody nearby looks through the whole list. */
  private parkedThingsNear(chunks: ChunkData[], spot: WorldPoint, withinMetres: number): Obstacle[] {
    const near: Obstacle[] = [];
    for (const things of [this.dumpHeaps, ...chunks.map((chunk) => this.parkedThingsIn(chunk))]) for (const thing of things) if (Math.abs(thing.x - spot.x) < withinMetres + thing.radius && Math.abs(thing.z - spot.z) < withinMetres + thing.radius) near.push(thing);
    return near;
  }

  /** The traffic that is standing still, for people to walk round. */
  standingVehicleCircles(): Circle[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body && !vehicle.isOverhead && vehicle.speed < noAccidents.standingStillBelowMetresPerSecond)
      .flatMap((vehicle) => circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres));
  }

  /** The traffic on the road right now, for people not to walk through. */
  vehicleCircles(): Circle[] {
    return this.nearestVehicles.filter((vehicle) => vehicle.body && !vehicle.isOverhead).flatMap((vehicle) => circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres));
  }
}
