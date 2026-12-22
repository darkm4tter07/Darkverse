// The NPC vehicles: scooters, bikes, cars, autos and e-rickshaws driving the colony's roads.
// Who drives what, how many, and every rule below come from data/config/traffic.json.
//
// How one vehicle drives, each frame:
//   1. it follows the road network link by link, like the people do (roadNetwork.ts);
//   2. it picks a lane: left of the middle (India drives on the left), moving over to get round things;
//   3. it steers at a spot a little further along that lane;
//   4. it looks down the strip of road ahead and never goes faster than it can stop for
//      the nearest thing in it. That one rule is what keeps traffic from hitting anything.
// E-rickshaws are also taxis: they carry passengers for a while, then pull over and wait.
// Only the nearest few vehicles are drawn and driven; the rest wait, unseen, where they are.

import * as THREE from 'three';
import { drivingProfileOf, generationRules, npcTypes, streetStyles, traffic, vehicleModelsOfKind } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import { buildCharacterFigure } from '../player/characterModel';
import { circlesCovering, rectangle, type Circle } from '../player/collision';
import { isInsidePolygon, pointsFromFlat } from '../world/geometry';
import { soundHorn } from '../player/vehicleSounds';
import { MovingVehicleBody } from '../world/movingVehicle';
import type { WorldPoint } from '../world/projection';
import { roadHeightAt, roadHeightBetween } from '../world/roadBumps';
import { SeededRandom } from '../world/seededRandom';
import { directionOfHeading } from '../world/viewAngles';
import { randomLooksOf } from './crowd';
import type { ShownHand, VehicleOnTheMove } from './roadCrossing';
import type { RoadKind } from '../schema/common';
import { placeInQueue, shareOutAt } from './dayRhythm';
import type { RoadNetwork } from './roadNetwork';
import { groundTiltUnder, type GroundHeight } from '../world/raisedGround';
import { vehicleTurnOnGround } from '../world/vehicleModels';

type TrafficFleetEntry = (typeof traffic.fleet)[number];

const { drawing, lanes, steering, speed: speedRules, noAccidents, reversing, givingWay, honking, roadsideHalts, taxi } = traffic;

/** Something a vehicle must not hit. */
interface Obstacle extends Circle {
  /** The player or a person: worth a honk. */
  getsHonkedAt: boolean;
  /** Another vehicle on the move: it will clear by itself, so only vehicles that filter change lane for it. */
  isMoving: boolean;
  /** Which way a vehicle on the move is going and how fast, in metres a second; left out for everything else. */
  velocity?: WorldPoint;
}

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
 * An e-rickshaw taxi drops its passengers and waits for new ones (traffic.json → taxi); a scooter
 * or an auto just halts for a bit (traffic.json → roadsideHalts).
 */
interface RoadsideRound {
  state: 'running' | 'pullingOver' | 'waiting';
  secondsLeft: number;
  /** How long it drives between halts, and how long a halt lasts. */
  runSeconds: { min: number; max: number };
  waitSeconds: { min: number; max: number };
  /** True for the taxis; the others ride with only their driver. */
  carriesPassengers: boolean;
  passengerCount: number;
  /** Goes up each time it sets off, so each trip's passengers look different. */
  tripNumber: number;
}

interface TrafficVehicle {
  number: number;
  /** Its place in the day's rhythm (see dayRhythm.ts): it is on the road while the hour's share is above it. */
  queuePlace: number;
  /** Whether it is on the road at this hour; null until first looked at. */
  isOut: boolean | null;
  /** The model's id in street-styles.json → vehicles. */
  type: string;
  colour: string;
  lengthMetres: number;
  widthMetres: number;
  profile: ReturnType<typeof drivingProfileOf>;
  driverTypeId: string;
  position: WorldPoint;
  headingDegrees: number;
  /** Metres per second right now, and the speed it likes to do on a clear road. */
  speed: number;
  cruiseSpeed: number;
  /** The stretch of road it is on: driving from one network point to the next. */
  fromPoint: number;
  toPoint: number;
  minRoadHalfWidth: number;
  /** The kinds of road it keeps to, e.g. cars stay out of the galis. */
  roadKinds: readonly RoadKind[];
  /** The roads it favours (traffic.json → fleet → mostlyOn), if it has any. */
  mostlyOn?: TrafficFleetEntry['mostlyOn'];
  /** Where across the road it is driving and where it wants to be (see traffic.json → lanes). */
  laneShare: number;
  wantedLaneShare: number;
  /** The lanes it tries, best first: its own favourite spot across the road, then traffic.json → lanes → tryInOrder. */
  lanesToTry: number[];
  /** Whether it changes lane to slip past slower traffic (traffic.json → fleet → filtersPastSlowerTraffic). */
  filtersPastSlowerTraffic: boolean;
  secondsUntilLaneRethink: number;
  secondsStuck: number;
  giveUpAfterSeconds: number;
  /** Backing out of somewhere too narrow to turn round in: it faces one way and travels the other. */
  isReversing: boolean;
  secondsUntilNextHonk: number;
  /** The person whose held-out hand it has already made its mind up about, so it decides once and not every frame. */
  answeredHandOf: number | null;
  /** More than 0 while it is stopping (or stopped) to let that person cross. */
  secondsGivingWayLeft: number;
  roadsideRound: RoadsideRound | null;
  random: SeededRandom;
  /** The parked vehicles and poles it could reach before they're looked up again (when the nearest vehicles are picked). */
  parkedThingsNearby: Obstacle[];
  /** The buildings close enough to drive into before they're looked up again. */
  buildingsNearby: BuildingWalls[];
  /** Only while it's one of the nearest vehicles. */
  body: MovingVehicleBody | null;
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
}

/** What the rest of the game tells traffic each frame. */
export interface TrafficSurroundings {
  player: WorldPoint;
  /** The game clock, which decides how much of the fleet is out (see dayRhythm.ts). */
  hourOfDay: number;
  /** The player on foot, or the vehicle they're driving. */
  playerCircles: Circle[];
  peopleCircles: Circle[];
  /** People at the roadside holding a hand out to cross. */
  shownHands: ShownHand[];
  /** Things standing in the road that aren't in the map files: free vehicles, quest characters and their props. */
  standingCircles: Circle[];
  chunks: ChunkData[];
  /** False while a menu is up, so horns don't sound over it. */
  canHonk: boolean;
}

/** The shortest turn from one compass heading to another, -180 to 180 degrees. */
function turnBetween(fromDegrees: number, toDegrees: number): number {
  return ((toDegrees - fromDegrees + 540) % 360) - 180;
}

export class Traffic {
  private readonly vehicles: TrafficVehicle[] = [];
  // The vehicles being drawn and driven right now: the nearest ones, picked again every so often.
  private nearestVehicles: TrafficVehicle[] = [];
  private secondsUntilRecheck = 0;
  // A chunk's parked vehicles and poles never move, so they're worked out once per chunk.
  private readonly parkedThingsOfChunk = new WeakMap<ChunkData, Obstacle[]>();
  private readonly buildingWallsOfChunk = new WeakMap<ChunkData, BuildingWalls[]>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly network: RoadNetwork,
    private readonly takenVehicleIds: ReadonlySet<string>,
    private readonly groundHeightAt: GroundHeight,
  ) {
    this.populate();
  }

  /** Creates every vehicle in traffic.json → fleet, each from its own seeded random numbers. */
  private populate(): void {
    for (const fleetEntry of traffic.fleet) {
      const models = vehicleModelsOfKind(fleetEntry.kind);
      // Every stretch of road this kind of vehicle uses, in both directions.
      const wideEnoughRoads = this.network.neighbours.flatMap((links, fromPoint) =>
        links.filter((link) => link.clearHalfWidth >= fleetEntry.minRoadHalfWidthMetres && fleetEntry.roadKinds.includes(link.kind)).map((link) => ({ fromPoint, toPoint: link.point, kind: link.kind })),
      );
      const favourite = fleetEntry.mostlyOn;
      const favouriteRoads = wideEnoughRoads.filter((road) => favourite?.roadKinds.includes(road.kind));
      if (models.length === 0 || wideEnoughRoads.length === 0) continue;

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
          type,
          colour: random.pickWeighted(
            colours.map((option) => option.value),
            colours.map((option) => option.weight),
          ),
          lengthMetres: model.lengthMetres,
          widthMetres: model.widthMetres,
          profile: drivingProfileOf(type),
          driverTypeId: pick(fleetEntry.driverTypes),
          position: { x: 0, z: 0 },
          headingDegrees: 0,
          speed: 0,
          cruiseSpeed: random.between(fleetEntry.cruiseMetresPerSecond.min, fleetEntry.cruiseMetresPerSecond.max),
          fromPoint: 0,
          toPoint: 0,
          minRoadHalfWidth: fleetEntry.minRoadHalfWidthMetres,
          roadKinds: fleetEntry.roadKinds,
          mostlyOn: favourite,
          laneShare: ownLaneShare,
          wantedLaneShare: ownLaneShare,
          lanesToTry: [ownLaneShare, ...lanes.tryInOrder],
          filtersPastSlowerTraffic: fleetEntry.filtersPastSlowerTraffic,
          secondsUntilLaneRethink: 0,
          secondsStuck: 0,
          giveUpAfterSeconds: random.between(noAccidents.giveUpAfterSeconds.min, noAccidents.giveUpAfterSeconds.max),
          isReversing: false,
          secondsUntilNextHonk: 0,
          answeredHandOf: null,
          secondsGivingWayLeft: 0,
          roadsideRound: null,
          random,
          parkedThingsNearby: [],
          buildingsNearby: [],
          body: null,
        };
        if (fleetEntry.kind === taxi.kind) {
          const startsWaiting = random.next() < taxi.startWaitingShare;
          const taxiRound = { runSeconds: taxi.runSeconds, waitSeconds: taxi.waitSeconds, carriesPassengers: true, tripNumber: 0 };
          vehicle.roadsideRound = startsWaiting
            ? { ...taxiRound, state: 'waiting', secondsLeft: random.between(0, taxi.waitSeconds.max), passengerCount: 0 }
            : { ...taxiRound, state: 'running', secondsLeft: random.between(0, taxi.runSeconds.max), passengerCount: this.newPassengerCount(vehicle) };
          if (startsWaiting) vehicle.laneShare = vehicle.wantedLaneShare = taxi.waitAtLaneShare;
        } else if (roadsideHalts.kinds.includes(fleetEntry.kind)) {
          // Part-way through a drive, so they don't all pull over at the same moment.
          const secondsLeft = random.between(0, roadsideHalts.runSeconds.max);
          vehicle.roadsideRound = { state: 'running', secondsLeft, runSeconds: roadsideHalts.runSeconds, waitSeconds: roadsideHalts.waitSeconds, carriesPassengers: false, passengerCount: 0, tripNumber: 0 };
        }

        // Most cars start out on a main road; only a few are found inside the colony.
        const startsOnFavourite = favourite !== undefined && favouriteRoads.length > 0 && random.next() < favourite.startShare;
        const firstRoad = pick(startsOnFavourite ? favouriteRoads : wideEnoughRoads);
        vehicle.fromPoint = firstRoad.fromPoint;
        vehicle.toPoint = firstRoad.toPoint;

        // Somewhere along its first stretch of road, in its lane, facing the way it's going.
        const road = this.roadAheadOf(vehicle);
        const alongMetres = road.lengthMetres * random.next();
        const leftMetres = this.laneOffset(vehicle, road, vehicle.laneShare);
        vehicle.position = { x: road.start.x + road.direction.x * alongMetres + road.left.x * leftMetres, z: road.start.z + road.direction.z * alongMetres + road.left.z * leftMetres };
        vehicle.headingDegrees = THREE.MathUtils.radToDeg(Math.atan2(road.direction.x, -road.direction.z));
        this.vehicles.push(vehicle);
      }
    }
  }

  private newPassengerCount(vehicle: TrafficVehicle): number {
    return taxi.passengers.min + Math.floor(vehicle.random.next() * (taxi.passengers.max - taxi.passengers.min + 1));
  }

  private roadAheadOf(vehicle: TrafficVehicle): RoadAhead {
    const start = this.network.points[vehicle.fromPoint];
    const end = this.network.points[vehicle.toPoint];
    // Never quite zero, so the division below is safe on two points at the same spot.
    const lengthMetres = Math.max(0.01, Math.hypot(end.x - start.x, end.z - start.z));
    const direction = { x: (end.x - start.x) / lengthMetres, z: (end.z - start.z) / lengthMetres };
    const link = this.network.neighbours[vehicle.fromPoint].find((each) => each.point === vehicle.toPoint);
    return { start, direction, left: { x: direction.z, z: -direction.x }, lengthMetres, halfWidth: link?.clearHalfWidth ?? vehicle.minRoadHalfWidth };
  }

  /** How far left of the middle of the road a lane is, for this vehicle on this road. */
  private laneOffset(vehicle: TrafficVehicle, road: RoadAhead, laneShare: number): number {
    return laneShare * Math.max(0, road.halfWidth - vehicle.widthMetres / 2 - lanes.edgeGapMetres);
  }

  // -------------------------------------------------------------------------
  // Which vehicles are drawn
  // -------------------------------------------------------------------------

  /** Works out which vehicles are nearest, and takes the others off the road. */
  private pickNearestVehicles(player: WorldPoint, hourOfDay: number, chunks: ChunkData[]): void {
    const distanceOf = (vehicle: TrafficVehicle) => Math.hypot(vehicle.position.x - player.x, vehicle.position.z - player.z);
    const vehiclesInRange = this.vehicles.filter((vehicle) => distanceOf(vehicle) <= drawing.activeWithinMetres);
    const shareOutNow = shareOutAt(traffic.dayRhythm.shareOutByHour, hourOfDay);
    for (const vehicle of vehiclesInRange) {
      // Leaving and joining the traffic happens away from the player, so nothing appears or vanishes in front of them.
      if (vehicle.isOut !== null && distanceOf(vehicle) < traffic.dayRhythm.changeOnlyBeyondMetres) continue;
      vehicle.isOut = vehicle.queuePlace < shareOutNow;
    }
    const nearest = vehiclesInRange
      .filter((vehicle) => vehicle.isOut)
      .sort((one, other) => distanceOf(one) - distanceOf(other))
      .slice(0, drawing.drawnAtMostVehicles);
    const stillDrawn = new Set(nearest);
    for (const vehicle of this.nearestVehicles) {
      if (stillDrawn.has(vehicle) || !vehicle.body) continue;
      this.scene.remove(vehicle.body.group);
      vehicle.body.dispose();
      vehicle.body = null;
      vehicle.speed = 0;
    }
    this.nearestVehicles = nearest;

    // There are thousands of parked vehicles and poles; sorting out each vehicle's few here keeps that work out of every frame.
    const parkedThings = chunks.flatMap((chunk) => this.parkedThingsIn(chunk));
    const lookAheadMetres = Math.max(noAccidents.lookAheadMetres, lanes.lookAheadMetres);
    for (const vehicle of nearest) {
      const reachMetres = lookAheadMetres + vehicle.lengthMetres + vehicle.cruiseSpeed * drawing.recheckEverySeconds;
      vehicle.parkedThingsNearby = parkedThings.filter((thing) => Math.hypot(thing.x - vehicle.position.x, thing.z - vehicle.position.z) <= reachMetres + thing.radius);
      vehicle.buildingsNearby = chunks
        .flatMap((chunk) => this.buildingWallsIn(chunk))
        .filter(
          (building) =>
            vehicle.position.x > building.minX - reachMetres &&
            vehicle.position.x < building.maxX + reachMetres &&
            vehicle.position.z > building.minZ - reachMetres &&
            vehicle.position.z < building.maxZ + reachMetres,
        );
    }
  }

  /** Puts the driver, and a taxi's passengers, on their seats. */
  private seatRiders(vehicle: TrafficVehicle): void {
    const body = vehicle.body;
    if (!body) return;
    body.removeRiders();
    const seated = (typeId: string, seedText: string) => buildCharacterFigure(randomLooksOf(typeId, npcTypes.types[typeId].names[0], seedText), npcTypes.types[typeId].heightShare);
    const driver = seated(vehicle.driverTypeId, `${traffic.seed}:driver:${vehicle.number}`);
    driver.setPose(vehicle.profile.pose);
    driver.animate(0, 0);
    body.addRider(driver, vehicle.profile.seat);

    const job = vehicle.roadsideRound;
    const passengerSeats = vehicle.profile.passengerSeats ?? [];
    for (let seatNumber = 0; job && seatNumber < Math.min(job.passengerCount, passengerSeats.length); seatNumber++) {
      const passengerRandom = new SeededRandom(`${traffic.seed}:passenger:${vehicle.number}:${job.tripNumber}:${seatNumber}`);
      const typeId = taxi.passengerTypes[Math.floor(passengerRandom.next() * taxi.passengerTypes.length)];
      const passenger = seated(typeId, `${traffic.seed}:passenger-looks:${vehicle.number}:${job.tripNumber}:${seatNumber}`);
      passenger.setPose('sitting');
      passenger.animate(0, 0);
      body.addRider(passenger, passengerSeats[seatNumber].seat, passengerSeats[seatNumber].facing);
    }
  }

  // -------------------------------------------------------------------------
  // Every frame
  // -------------------------------------------------------------------------

  update(secondsPassed: number, surroundings: TrafficSurroundings): void {
    this.secondsUntilRecheck -= secondsPassed;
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
      this.seatRiders(vehicle);
      this.placeBody(vehicle);
      this.scene.add(vehicle.body.group);
    }

    const asObstacles = (circles: Circle[], getsHonkedAt: boolean): Obstacle[] => circles.map((circle) => ({ ...circle, getsHonkedAt, isMoving: false }));
    const thingsThatCanMove = [...asObstacles(surroundings.playerCircles, true), ...asObstacles(surroundings.peopleCircles, true), ...asObstacles(surroundings.standingCircles, false)];

    // Worked out once a frame for everyone, not once per pair of vehicles.
    const drawnVehicles = this.nearestVehicles.filter((vehicle) => vehicle.body);
    const obstaclesOf = new Map<TrafficVehicle, Obstacle[]>();
    for (const vehicle of drawnVehicles) {
      const isMoving = vehicle.speed > noAccidents.standingStillBelowMetresPerSecond;
      const facing = directionOfHeading(vehicle.headingDegrees);
      const metresPerSecond = vehicle.isReversing ? -vehicle.speed : vehicle.speed;
      const velocity = { x: facing.x * metresPerSecond, z: facing.z * metresPerSecond };
      obstaclesOf.set(vehicle, asObstacles(circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres), false).map((obstacle) => ({ ...obstacle, isMoving, velocity })));
    }

    for (const vehicle of drawnVehicles) {
      const otherTraffic = drawnVehicles.filter((other) => other !== vehicle).flatMap((other) => obstaclesOf.get(other)!);
      const nearbyThings = [...vehicle.parkedThingsNearby, ...thingsThatCanMove, ...otherTraffic];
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
    if (alongMetres >= road.lengthMetres - steering.arriveWithinMetres) {
      this.takeNextRoad(vehicle);
      road = this.roadAheadOf(vehicle);
      alongMetres = (vehicle.position.x - road.start.x) * road.direction.x + (vehicle.position.z - road.start.z) * road.direction.z;
    }

    // Lane: think again now and then, and drift towards the lane wanted.
    vehicle.secondsUntilLaneRethink -= secondsPassed;
    // Backing out, it keeps to the line it came in on.
    if (vehicle.secondsUntilLaneRethink <= 0 && !vehicle.isReversing) {
      vehicle.secondsUntilLaneRethink = lanes.holdSeconds;
      vehicle.wantedLaneShare = this.bestLane(vehicle, road, alongMetres, nearbyThings);
    }
    const laneStep = lanes.changeSharePerSecond * secondsPassed;
    vehicle.laneShare += THREE.MathUtils.clamp(vehicle.wantedLaneShare - vehicle.laneShare, -laneStep, laneStep);

    // Steering: turn towards a spot a little further along the lane.
    const aimAlongMetres = Math.min(road.lengthMetres, alongMetres + steering.aimAheadMetres);
    const leftMetres = this.laneOffset(vehicle, road, vehicle.laneShare);
    const aimX = road.start.x + road.direction.x * aimAlongMetres + road.left.x * leftMetres - vehicle.position.x;
    const aimZ = road.start.z + road.direction.z * aimAlongMetres + road.left.z * leftMetres - vehicle.position.z;
    // Right on top of the spot, its direction means nothing; keep going straight.
    // Reversing, the spot is behind it, so it keeps its tail (not its nose) pointed at the spot.
    const headingWanted = THREE.MathUtils.radToDeg(Math.atan2(aimX, -aimZ)) + (vehicle.isReversing ? 180 : 0);
    const turnWanted = Math.hypot(aimX, aimZ) > 0.5 ? turnBetween(vehicle.headingDegrees, headingWanted) : 0;
    // A real vehicle turns by rolling, so a slow one turns slowly (but a stopped one still can, a little, or it could never unstick itself).
    const turnShare = THREE.MathUtils.clamp(vehicle.speed / steering.fullTurnAtMetresPerSecond, steering.turnShareWhenStopped, 1);
    const turnAllowed = steering.turnDegreesPerSecond * turnShare * secondsPassed;
    vehicle.headingDegrees = (vehicle.headingDegrees + THREE.MathUtils.clamp(turnWanted, -turnAllowed, turnAllowed) + 360) % 360;
    const forward = directionOfHeading(vehicle.headingDegrees);
    // The way it is moving: backwards while reversing.
    const travelSign = vehicle.isReversing ? -1 : 1;
    const travel = { x: forward.x * travelSign, z: forward.z * travelSign };

    // Speed wanted: its usual speed, slower through corners, over bumps and when pulling over.
    let wantedSpeed = vehicle.cruiseSpeed * THREE.MathUtils.clamp(1 - Math.abs(turnWanted) / steering.slowestAtDegrees, steering.crawlShare, 1);
    if (vehicle.isReversing) wantedSpeed = Math.min(wantedSpeed, reversing.metresPerSecond);
    const rearEnd = { x: vehicle.position.x - (travel.x * vehicle.lengthMetres) / 2, z: vehicle.position.z - (travel.z * vehicle.lengthMetres) / 2 };
    const bumpCheckMetres = vehicle.lengthMetres / 2 + speedRules.slowForBumpWithinMetres;
    const pastNextBump = { x: vehicle.position.x + travel.x * bumpCheckMetres, z: vehicle.position.z + travel.z * bumpCheckMetres };
    if (roadHeightBetween(rearEnd, pastNextBump, surroundings.chunks) !== 0) wantedSpeed = Math.min(wantedSpeed, speedRules.overBumpMetresPerSecond);
    if (vehicle.roadsideRound?.state === 'pullingOver') wantedSpeed = Math.min(wantedSpeed, taxi.pullOverMetresPerSecond);
    const speedForHand = this.speedForShownHand(vehicle, travel, secondsPassed, surroundings);
    wantedSpeed = Math.min(wantedSpeed, speedForHand);
    // Stopped for a hand is waiting too: it mustn't count as stuck and turn round.
    const isWaitingOnPurpose = vehicle.roadsideRound?.state === 'waiting' || speedForHand === 0;
    if (isWaitingOnPurpose) wantedSpeed = 0;

    // The no-accidents rule: never faster than it can stop for the nearest thing in its way.
    const inTheWay = this.nearestThingInTheWay(vehicle, travel, nearbyThings);
    let safeSpeed = Infinity;
    if (inTheWay) {
      const roomMetres = inTheWay.gapMetres - noAccidents.stopGapMetres;
      // The second limit stops a slow frame from carrying it through the last bit of room in one step.
      safeSpeed = roomMetres <= 0 ? 0 : Math.min(Math.sqrt(2 * speedRules.brakingMetresPerSecondSquared * roomMetres), roomMetres / secondsPassed);
      // Held up by something standing, or (for those who filter) by slower traffic: look for a way past soon.
      if (!inTheWay.thing.isMoving || vehicle.filtersPastSlowerTraffic) vehicle.secondsUntilLaneRethink = Math.min(vehicle.secondsUntilLaneRethink, lanes.rethinkWhenBlockedSeconds);
      this.maybeHonk(vehicle, inTheWay, secondsPassed, surroundings);
    }
    vehicle.secondsUntilNextHonk -= secondsPassed;
    wantedSpeed = Math.min(wantedSpeed, safeSpeed);
    vehicle.speed =
      wantedSpeed > vehicle.speed
        ? Math.min(wantedSpeed, vehicle.speed + speedRules.accelerationMetresPerSecondSquared * secondsPassed)
        : Math.max(wantedSpeed, vehicle.speed - speedRules.brakingMetresPerSecondSquared * secondsPassed);
    // Brakes or no brakes: something that stepped out right in front must not be hit.
    vehicle.speed = Math.min(vehicle.speed, safeSpeed);

    // Stuck (say, nose to nose in a gali) for too long: go back the way it came.
    const isStandingStill = vehicle.speed < noAccidents.standingStillBelowMetresPerSecond;
    vehicle.secondsStuck = isStandingStill && !isWaitingOnPurpose ? vehicle.secondsStuck + secondsPassed : 0;
    if (vehicle.secondsStuck > vehicle.giveUpAfterSeconds) this.goBack(vehicle);

    // A wall right in front (a corner cut too close, a gali tighter than the map says): stop dead and back out, never drive into the house.
    if (this.isAboutToHitWall(vehicle, travel)) {
      vehicle.speed = 0;
      this.goBack(vehicle, true);
    }

    const movedMetres = vehicle.speed * secondsPassed * travelSign;
    vehicle.position.x += forward.x * movedMetres;
    vehicle.position.z += forward.z * movedMetres;
    this.placeBody(vehicle);
    vehicle.body!.roll(movedMetres);
    vehicle.body!.rideOver(secondsPassed, (alongVehicle) =>
      roadHeightAt({ x: vehicle.position.x + forward.x * alongVehicle, z: vehicle.position.z + forward.z * alongVehicle }, surroundings.chunks),
    );
  }

  private placeBody(vehicle: TrafficVehicle): void {
    vehicle.body!.group.position.set(vehicle.position.x, this.groundHeightAt(vehicle.position.x, vehicle.position.z), vehicle.position.z);
    const tilt = groundTiltUnder(this.groundHeightAt, vehicle.position.x, vehicle.position.z, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres);
    vehicle.body!.group.rotation.copy(vehicleTurnOnGround(vehicle.headingDegrees, tilt));
  }

  /** At the end of a stretch of road: carry on down any road it fits on; at a dead end, go back. */
  private takeNextRoad(vehicle: TrafficVehicle): void {
    const onward = this.network.neighbours[vehicle.toPoint].filter(
      (link) => link.point !== vehicle.fromPoint && link.clearHalfWidth >= vehicle.minRoadHalfWidth && vehicle.roadKinds.includes(link.kind),
    );
    if (onward.length === 0) {
      this.goBack(vehicle);
      return;
    }
    let choices = onward;
    if (vehicle.isReversing) {
      // Backed up to a junction: drive off forwards down a road it can swing into, or keep reversing if every road is behind it.
      const junction = this.network.points[vehicle.toPoint];
      const roadsToDriveOffDown = onward.filter((link) => {
        const roadEnd = this.network.points[link.point];
        const roadHeading = THREE.MathUtils.radToDeg(Math.atan2(roadEnd.x - junction.x, -(roadEnd.z - junction.z)));
        return Math.abs(turnBetween(vehicle.headingDegrees, roadHeading)) <= reversing.driveOffIfTurnUnderDegrees;
      });
      if (roadsToDriveOffDown.length > 0) {
        choices = roadsToDriveOffDown;
        vehicle.isReversing = false;
      }
    } else {
      // A car on the main road mostly stays on it and doesn't turn into the colony at every junction.
      const favourite = vehicle.mostlyOn;
      const favouriteChoices = onward.filter((link) => favourite?.roadKinds.includes(link.kind));
      if (favourite && favouriteChoices.length > 0 && vehicle.random.next() < favourite.stayShare) choices = favouriteChoices;
    }
    const nextPoint = choices[Math.floor(vehicle.random.next() * choices.length)].point;
    vehicle.fromPoint = vehicle.toPoint;
    vehicle.toPoint = nextPoint;
  }

  /**
   * Sends it back along the stretch of road it is on. Where the road has room it turns round;
   * where it hasn't (or `mustReverse`: there's a wall at its nose) it reverses out instead.
   */
  private goBack(vehicle: TrafficVehicle, mustReverse = false): void {
    [vehicle.fromPoint, vehicle.toPoint] = [vehicle.toPoint, vehicle.fromPoint];
    // Left and right have swapped, so the same spot on the road is now the opposite lane share.
    vehicle.laneShare = -vehicle.laneShare;
    vehicle.wantedLaneShare = -vehicle.wantedLaneShare;
    vehicle.secondsUntilLaneRethink = 0;
    vehicle.secondsStuck = 0;
    vehicle.giveUpAfterSeconds = vehicle.random.between(noAccidents.giveUpAfterSeconds.min, noAccidents.giveUpAfterSeconds.max);

    if (vehicle.isReversing) {
      // Blocked while backing out: it already faces the other way, so it just drives forwards again.
      vehicle.isReversing = false;
      return;
    }
    const roadWidthMetres = this.roadAheadOf(vehicle).halfWidth * 2;
    const hasRoomToTurnRound = roadWidthMetres >= vehicle.lengthMetres * reversing.turnsRoundIfRoadIsLengthTimes;
    vehicle.isReversing = mustReverse || !hasRoomToTurnRound;
  }

  /** The first lane, in order of preference, with nothing standing in it; else the one that's clear the furthest. */
  private bestLane(vehicle: TrafficVehicle, road: RoadAhead, alongMetres: number, nearbyThings: Obstacle[]): number {
    // A taxi pulling over or waiting wants the edge of the road, whatever is there.
    if (vehicle.roadsideRound && vehicle.roadsideRound.state !== 'running') return taxi.waitAtLaneShare;

    // Only as far as this stretch of road goes: beyond it "ahead" is some other road, or a building.
    const lookAheadMetres = Math.min(lanes.lookAheadMetres, road.lengthMetres - alongMetres + steering.arriveWithinMetres);
    let bestLaneShare = vehicle.lanesToTry[0];
    let bestClearMetres = -1;
    for (const laneShare of vehicle.lanesToTry) {
      const leftMetres = this.laneOffset(vehicle, road, laneShare);
      let clearMetres = lookAheadMetres;
      for (const thing of nearbyThings) {
        if (thing.isMoving) {
          // Traffic on the move clears by itself. Only those who filter change lane for it, and only for
          // what is slower than they'd like to go (something coming the other way counts: it's far slower).
          const speedAlongRoad = (thing.velocity?.x ?? 0) * road.direction.x + (thing.velocity?.z ?? 0) * road.direction.z;
          if (!vehicle.filtersPastSlowerTraffic || speedAlongRoad > vehicle.cruiseSpeed - lanes.passWhenSlowerByMetresPerSecond) continue;
        }
        const thingAhead = (thing.x - road.start.x) * road.direction.x + (thing.z - road.start.z) * road.direction.z - alongMetres;
        const thingLeft = (thing.x - road.start.x) * road.left.x + (thing.z - road.start.z) * road.left.z;
        // Things beside the vehicle count too, so it doesn't move over into one.
        const isAlongside = thingAhead > -vehicle.lengthMetres / 2 - thing.radius && thingAhead < lookAheadMetres;
        const isInLane = Math.abs(thingLeft - leftMetres) < vehicle.widthMetres / 2 + thing.radius + lanes.sideGapMetres;
        if (isAlongside && isInLane) clearMetres = Math.min(clearMetres, Math.max(0, thingAhead - vehicle.lengthMetres / 2 - thing.radius));
      }
      if (clearMetres >= lookAheadMetres) return laneShare;
      if (clearMetres > bestClearMetres) {
        bestClearMetres = clearMetres;
        bestLaneShare = laneShare;
      }
    }
    return bestLaneShare;
  }

  /** The nearest thing in the strip of road the vehicle is about to drive over, and the gap to it. */
  private nearestThingInTheWay(vehicle: TrafficVehicle, forward: WorldPoint, nearbyThings: Obstacle[]): { thing: Obstacle; gapMetres: number } | null {
    let nearest: { thing: Obstacle; gapMetres: number } | null = null;
    for (const thing of nearbyThings) {
      const offsetX = thing.x - vehicle.position.x;
      const offsetZ = thing.z - vehicle.position.z;
      const aheadMetres = offsetX * forward.x + offsetZ * forward.z;
      const sideMetres = -offsetX * forward.z + offsetZ * forward.x;
      // Things beside or behind the vehicle can't be helped by braking.
      if (aheadMetres <= vehicle.lengthMetres / 2 - thing.radius || aheadMetres > noAccidents.lookAheadMetres) continue;
      if (Math.abs(sideMetres) >= vehicle.widthMetres / 2 + thing.radius + noAccidents.sideGapMetres) continue;
      const gapMetres = aheadMetres - vehicle.lengthMetres / 2 - thing.radius;
      if (!nearest || gapMetres < nearest.gapMetres) nearest = { thing, gapMetres };
    }
    return nearest;
  }

  /**
   * The fastest it may go because of someone ahead holding a hand out to cross: Infinity if nobody
   * is, or if this driver isn't giving way. The driver decides once per person (traffic.json → givingWay).
   */
  private speedForShownHand(vehicle: TrafficVehicle, travel: WorldPoint, secondsPassed: number, surroundings: TrafficSurroundings): number {
    let nearestHand: ShownHand | null = null;
    let nearestAheadMetres: number = givingWay.seeHandWithinMetres;
    // Backing out of a gali, the driver is looking over a shoulder, not at the roadside.
    for (const hand of vehicle.isReversing ? [] : surroundings.shownHands) {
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
  }

  /** One step of a round: drive (a taxi with its passengers), pull over, wait at the edge (a taxi empty), set off again. */
  private doRoadsideRound(vehicle: TrafficVehicle, secondsPassed: number): void {
    const job = vehicle.roadsideRound;
    if (!job) return;
    job.secondsLeft -= secondsPassed;
    if (job.state === 'running' && job.secondsLeft <= 0) {
      job.state = 'pullingOver';
      vehicle.secondsUntilLaneRethink = 0;
    } else if (job.state === 'pullingOver' && vehicle.laneShare === taxi.waitAtLaneShare) {
      job.state = 'waiting';
      job.secondsLeft = vehicle.random.between(job.waitSeconds.min, job.waitSeconds.max);
      job.passengerCount = 0;
      this.seatRiders(vehicle);
    } else if (job.state === 'waiting' && job.secondsLeft <= 0) {
      job.state = 'running';
      job.secondsLeft = vehicle.random.between(job.runSeconds.min, job.runSeconds.max);
      job.passengerCount = job.carriesPassengers ? this.newPassengerCount(vehicle) : 0;
      job.tripNumber++;
      vehicle.secondsUntilLaneRethink = 0;
      this.seatRiders(vehicle);
    }
  }

  // -------------------------------------------------------------------------
  // What the rest of the game asks
  // -------------------------------------------------------------------------

  /** Outlines of the vehicles on the road right now, for the player to bump into. */
  outlines(): WorldPoint[][] {
    return this.nearestVehicles.filter((vehicle) => vehicle.body).map((vehicle) => rectangle(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres));
  }

  /**
   * The vehicles trying to get somewhere, for people to step aside from. One stopped for a person
   * still counts, or the person would stay in the road and the two would wait for each other forever.
   */
  drivingVehicleCircles(): Circle[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body && vehicle.roadsideRound?.state !== 'waiting')
      .map((vehicle) => ({ x: vehicle.position.x, z: vehicle.position.z, radius: vehicle.widthMetres / 2 }));
  }

  /** The traffic with its direction and speed, for people to look at before they cross. */
  vehiclesOnTheMove(): VehicleOnTheMove[] {
    return this.nearestVehicles
      .filter((vehicle) => vehicle.body)
      .map((vehicle) => {
        const facing = directionOfHeading(vehicle.headingDegrees);
        const travelSign = vehicle.isReversing ? -1 : 1;
        return { x: vehicle.position.x, z: vehicle.position.z, travelX: facing.x * travelSign, travelZ: facing.z * travelSign, metresPerSecond: vehicle.speed, widthMetres: vehicle.widthMetres };
      });
  }

  /** The parked vehicles and poles of these chunks, for people not to walk through. */
  parkedCircles(chunks: ChunkData[]): Circle[] {
    return chunks.flatMap((chunk) => this.parkedThingsIn(chunk));
  }

  /** The traffic on the road right now, for people not to walk through. */
  vehicleCircles(): Circle[] {
    return this.nearestVehicles.filter((vehicle) => vehicle.body).flatMap((vehicle) => circlesCovering(vehicle.position, vehicle.headingDegrees, vehicle.lengthMetres, vehicle.widthMetres));
  }

  /** How many vehicles there are in all, drawn or not. */
  get vehicleCount(): number {
    return this.vehicles.length;
  }
}
