// A vehicle the player can drive: any type in street-styles.json → vehicles. How each
// type handles, where the driver sits and how they hold themselves come from
// data/config/driving.json → vehicles; how it looks from street-styles.json.

import * as THREE from 'three';
import { driving, streetStyles, drivingProfileOf } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import type { FootbridgeWalkways } from '../world/footbridges';
import type { WorldPoint } from '../world/projection';
import { cockpitStyleOf } from '../world/cockpit';
import { MovingVehicleBody } from '../world/movingVehicle';
import type { Ground } from '../world/nalaShape';
import { groundTiltUnder, type GroundHeight, type GroundTilt } from '../world/raisedGround';
import { driverSeatOf, vehicleTurnOnGround } from '../world/vehicleModels';
import { pavementHeightAt } from '../world/pavements';
import { roadHeightAt, roadHeightBetween } from '../world/roadBumps';
import { directionOfHeading } from '../world/viewAngles';
import { circlesCovering, rectangle, type Circle, type CollisionWorld } from './collision';
import type { CharacterFigure } from './characterModel';
import type { Movement } from './playerInput';
import { paceShareOnSlope } from './slopePace';
import type { VehicleOnTheMove } from '../npcs/roadCrossing';

/** Moves `value` towards `target` by at most `step`. */
function moveTowards(value: number, target: number, step: number): number {
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

// Higher above the ground than this, a vehicle is on a flyover or its ramp. Not a game decision.
const ON_A_DECK_ABOVE_METRES = 0.3;
// Where along its radius a wheel is checked against a kerb's edge, back and front. Not a game decision.
const WHEEL_TOUCHES_AT = [-0.85, -0.5, 0, 0.5, 0.85];

export class DrivableVehicle {
  readonly group: THREE.Group;
  private readonly body: MovingVehicleBody;
  // Bumps: whether it was on one last frame, and how hard the latest one was hit (0 = none waiting to be heard).
  private wasOnBump = false;
  private joltWaiting = 0;
  // For how many steps in a row it has been against something: a glancing hit costs speed once, not again every frame.
  private stepsTouching = 0;
  /** The highest kerb its wheels get up onto. */
  private readonly climbsKerbsOfMetres: number;
  /** How high the kerb under each axle was one frame ago; null until it is on the ground for the first time. */
  private kerbUnderAxles: number[] | null = null;
  readonly position: THREE.Vector3;
  headingDegrees: number;
  /** Metres per second along the heading; negative when reversing. */
  speed = 0;
  private steerDegrees = 0;
  /** Driven into water too deep for it: the engine is dead for good and nobody can drive it again. */
  isSunk = false;
  // Set the moment it sinks, until the player has been told.
  private sinkingNewsWaiting = false;
  // How far a sunk vehicle has tipped forward so far.
  private noseDownDegrees = 0;
  // How the ramp or bank under it tips it; level on flat ground.
  private tilt: GroundTilt = { noseUpRadians: 0, rightSideUpRadians: 0 };
  readonly profile;
  /** Where the driver's eyes are and how they look out (cockpits.json). */
  readonly eyes;
  private readonly model;
  /** The vehicle's shape for bumping into things: circles along its length, as wide as the vehicle. */
  private readonly collisionCircles: Array<{ alongMetres: number; radiusMetres: number }>;

  constructor(
    readonly id: string,
    readonly type: string,
    readonly colour: string,
    spot: WorldPoint,
    headingDegrees: number,
    /** The height of the dry ground anywhere, for tilting on ramps and banks and feeling their pull. */
    private readonly groundHeightAt: GroundHeight,
  ) {
    const model = streetStyles.vehicles[type];
    this.profile = drivingProfileOf(type);
    this.eyes = cockpitStyleOf(type).eyes;
    this.model = model;
    // The model faces east (its front is +x); it's moved and turned each frame.
    this.body = new MovingVehicleBody(type, colour);
    this.group = this.body.group;
    this.climbsKerbsOfMetres = Math.min(...this.body.axles.map((axle) => axle.radiusMetres)) * driving.bumps.kerbs.climbShareOfWheelRadius;
    this.position = new THREE.Vector3(spot.x, 0, spot.z);
    this.headingDegrees = headingDegrees;

    const radius = model.widthMetres / 2;
    const reach = Math.max(0, model.lengthMetres / 2 - radius);
    const circleCount = Math.max(1, Math.ceil((2 * reach) / radius) + 1);
    this.collisionCircles = Array.from({ length: circleCount }, (_, index) => ({
      alongMetres: circleCount === 1 ? 0 : -reach + (2 * reach * index) / (circleCount - 1),
      radiusMetres: radius,
    }));
    this.syncModel();
  }

  dispose(): void {
    this.body.dispose();
  }

  /** The vehicle's footprint, for others to bump into. */
  get outline(): WorldPoint[] {
    return rectangle(this.position, this.headingDegrees, this.model.lengthMetres, this.model.widthMetres);
  }

  /** The same footprint as circles, for traffic to keep clear of. */
  get circles(): Circle[] {
    return circlesCovering(this.position, this.headingDegrees, this.model.lengthMetres, this.model.widthMetres);
  }

  /** Where it is going and how fast, for people to look at before they cross in front of it. */
  onTheMove(): VehicleOnTheMove {
    const facing = directionOfHeading(this.headingDegrees);
    const travelSign = this.speed < 0 ? -1 : 1;
    return { id: this.id, x: this.position.x, z: this.position.z, travelX: facing.x * travelSign, travelZ: facing.z * travelSign, metresPerSecond: Math.abs(this.speed), lengthMetres: this.model.lengthMetres, widthMetres: this.model.widthMetres };
  }

  /** The slope it is travelling over, as rise over distance: positive going uphill, whether forwards or in reverse. 0 on the flat. */
  get slopeAhead(): number {
    return Math.tan(this.tilt.noseUpRadians) * (this.speed < 0 ? -1 : 1);
  }

  /** How high the body rides above the ground, bounce included: the driver and the camera go with it. */
  get rideHeightMetres(): number {
    return this.body.rideHeightMetres;
  }

  /** Where the driver's eyes are, and which way their head is turned: it goes along with every bounce and lean of the seat. */
  get driversEyes(): { spot: THREE.Vector3; turn: THREE.Quaternion } {
    const { aboveSeatMetres, aheadOfSeatMetres } = this.eyes;
    const [along, up, across] = driverSeatOf(this.type, this.profile.seat);
    return this.body.placeOnSprings([along + aheadOfSeatMetres, up + aboveSeatMetres, across]);
  }

  /** Whether the player sees it from the driver's seat; then the cockpit is drawn, not the outside. */
  showToDriver(isSeenByDriver: boolean): void {
    this.body.showToDriver(isSeenByDriver);
  }

  /** The cockpit's dials follow the driving. */
  showNumbers(secondsPassed: number, mirrorsReflect: boolean): void {
    const metresPerSecond = Math.abs(this.speed);
    this.body.showNumbers({ kilometresPerHour: metresPerSecond * 3.6, shareOfTopSpeed: Math.min(1, metresPerSecond / this.profile.handling.topSpeedMetresPerSecond) }, secondsPassed, mirrorsReflect);
  }

  /** Whether there are mirrors in sight that need the street behind drawn for them. */
  get showsMirrors(): boolean {
    return this.body.showsMirrors;
  }

  /** How hard a bump was just hit, 0 to 1, or 0 if none was; asking clears it, so each hit is heard once. */
  takeJolt(): number {
    const jolt = this.joltWaiting;
    this.joltWaiting = 0;
    return jolt;
  }

  /** Whether it sank just now; asking clears it, so the player is told once. */
  takeSinkingNews(): boolean {
    const hasNews = this.sinkingNewsWaiting;
    this.sinkingNewsWaiting = false;
    return hasNews;
  }

  /** Puts the player on the driver's seat, holding on; from then on they move with the vehicle's body. */
  seatDriver(figure: CharacterFigure): void {
    this.body.removeRiders();
    this.body.seatDriver(figure);
  }

  /** The driver has got out. */
  emptySeat(): void {
    this.body.showToDriver(false);
    this.body.removeRiders();
  }

  /** A point given as [along, up, across] the vehicle, in world space. */
  pointOnVehicle([along, up, across]: [number, number, number]): THREE.Vector3 {
    const forward = directionOfHeading(this.headingDegrees);
    // "Across" is to the vehicle's right.
    const right = { x: -forward.z, z: forward.x };
    return new THREE.Vector3(this.position.x + forward.x * along + right.x * across, this.position.y + up, this.position.z + forward.z * along + right.z * across);
  }

  get driverSeat(): THREE.Vector3 {
    return this.pointOnVehicle(driverSeatOf(this.type, this.profile.seat));
  }

  /** Where to step out: beside the driver's seat on either side, else behind; the first that's clear. */
  findExitSpot(collisionWorld: CollisionWorld, playerRadius: number, chunks: ChunkData[], otherVehicles: WorldPoint[][], footbridges: FootbridgeWalkways): WorldPoint & { y?: number } {
    const sideways = this.model.widthMetres / 2 + driving.exitGapMetres;
    const [seatAlong] = this.profile.seat;
    const candidates: Array<[number, number, number]> = [
      [seatAlong, 0, sideways],
      [seatAlong, 0, -sideways],
      [-(this.model.lengthMetres / 2 + driving.exitGapMetres), 0, 0],
    ];
    // On a footbridge there may be a railing right beside the seat; then they get off where the vehicle stands.
    if (footbridges.isOn(this.position)) return candidates.map((offset) => this.pointOnVehicle(offset)).find((spot) => footbridges.hasFloorAt(spot, playerRadius)) ?? this.position;
    let lastTried: WorldPoint = this.position;
    for (const offset of candidates) {
      const spot = this.pointOnVehicle(offset);
      const settled = collisionWorld.resolve(spot, playerRadius, chunks, [this.outline, ...otherVehicles]);
      lastTried = settled;
      // Clear means the collision moved the player less than their own radius: a spot really in the way pushes them further.
      if (Math.hypot(settled.x - spot.x, settled.z - spot.z) < playerRadius) return settled;
    }
    return lastTried;
  }

  /**
   * One frame of driving: `wish.forward` is throttle (or brake/reverse), `wish.right` is steering.
   * Returns how far it moved, so a pushing figure can step in time.
   */
  drive(secondsPassed: number, wish: Movement, collisionWorld: CollisionWorld, chunks: ChunkData[], otherVehicles: WorldPoint[][], ground: Ground, footbridges: FootbridgeWalkways): number {
    const handling = this.profile.handling;
    // A sunk vehicle answers nothing: it only rolls to a stop.
    const throttle = this.isSunk ? 0 : wish.forward;
    // A slope pulls the vehicle downhill by gravity × how steep it is: against the engine going up, with it going down.
    this.speed -= driving.slopes.pullMetresPerSecondSquared * Math.sin(this.tilt.noseUpRadians) * secondsPassed;
    if (throttle > 0.05) {
      // Pressing forward while rolling backwards brakes first.
      // The nearer to top speed, the less the engine has left to give.
      const shareOfTopSpeed = Math.min(1, Math.max(0, this.speed) / handling.topSpeedMetresPerSecond);
      const pullShare = 1 - (1 - driving.grip.pullAtTopSpeedShare) * shareOfTopSpeed ** 2;
      this.speed += (this.speed < 0 ? handling.brakingMetresPerSecondSquared : handling.accelerationMetresPerSecondSquared * throttle * pullShare) * secondsPassed;
    } else if (throttle < -0.05) {
      this.speed -= (this.speed > 0 ? handling.brakingMetresPerSecondSquared : handling.accelerationMetresPerSecondSquared * -throttle) * secondsPassed;
    } else {
      // Coasting only ever slows the vehicle; it cannot push it backwards. So on a gentle slope this
      // cancels the pull above and a standing vehicle stays put, and on a steep one it rolls away.
      this.speed = moveTowards(this.speed, 0, handling.coastingSlowdownMetresPerSecondSquared * secondsPassed);
    }
    // A cart pushed by hand goes at the pace of whoever pushes it, and they slow on a slope like anyone on foot.
    const noseUpSlope = Math.tan(this.tilt.noseUpRadians);
    const paceForwards = this.profile.pose === 'pushing' ? paceShareOnSlope(noseUpSlope) : 1;
    const paceBackwards = this.profile.pose === 'pushing' ? paceShareOnSlope(-noseUpSlope) : 1;
    this.speed = THREE.MathUtils.clamp(this.speed, -handling.topReverseSpeedMetresPerSecond * paceBackwards, handling.topSpeedMetresPerSecond * paceForwards);
    // Water drags at the wheels.
    if (ground.waterDepthMetres > 0) this.speed *= Math.max(0, 1 - driving.water.speedLostSharePerSecond * secondsPassed);

    // Capped by the vehicle's own limit and by what its tyres can hold: the faster it goes, the wider it has to turn.
    const movingAt = Math.max(0.1, Math.abs(this.speed));
    const mostTurn = Math.min(handling.maxTurnDegreesPerSecond, THREE.MathUtils.radToDeg(driving.grip.sidewaysMetresPerSecondSquared / movingAt));
    // The wheels never turn further than that takes. Any further, and after letting go it would keep turning until they had come all the way back.
    const mostSteer = Math.min(handling.maxSteerDegrees, THREE.MathUtils.radToDeg(Math.atan((THREE.MathUtils.degToRad(mostTurn) * handling.wheelbaseMetres) / movingAt)));
    const isStraightening = Math.abs(wish.right) < 0.05 || wish.right * this.steerDegrees < 0;
    const steerPerSecond = handling.steerDegreesPerSecond * (mostSteer / handling.maxSteerDegrees) * (isStraightening ? driving.steering.straightensTimesFaster : 1);
    this.steerDegrees = THREE.MathUtils.clamp(moveTowards(this.steerDegrees, wish.right * mostSteer, steerPerSecond * secondsPassed), -mostSteer, mostSteer);
    // Bicycle model: how fast it turns depends on speed and steering angle; in reverse it turns the other way, as real ones do.
    const turnRadiansPerSecond = (this.speed * Math.tan(THREE.MathUtils.degToRad(this.steerDegrees))) / handling.wheelbaseMetres;
    const turnDegreesPerSecond = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(turnRadiansPerSecond), -mostTurn, mostTurn);
    this.headingDegrees = (this.headingDegrees + turnDegreesPerSecond * secondsPassed + 360) % 360;

    const before = this.position.clone();
    const forward = directionOfHeading(this.headingDegrees);
    const metresThisFrame = this.speed * secondsPassed;
    // In steps no longer than its own half-width: one long jump at speed would land past a thin wall or fence without ever touching it.
    const stepCount = Math.max(1, Math.ceil(Math.abs(metresThisFrame) / this.collisionCircles[0].radiusMetres));
    for (let stepNumber = 0; stepNumber < stepCount; stepNumber++) {
      const speedBeforeStep = this.speed;
      const beforeStep = this.position.clone();
      const wasOnFootbridge = footbridges.isOn(this.position);
      this.position.x += (forward.x * metresThisFrame) / stepCount;
      this.position.z += (forward.z * metresThisFrame) / stepCount;
      this.pushOutOfObstacles(collisionWorld, chunks, otherVehicles, footbridges, Math.abs(metresThisFrame) / stepCount, secondsPassed / stepCount);
      // Wedged into a corner of the railings it could be squeezed out past them; nobody rides off a footbridge.
      if (wasOnFootbridge && !footbridges.hasFloorAt(this.position)) {
        this.position.copy(beforeStep);
        this.speed = 0;
      }
      // A crash turned it round: the rest of this frame's move would push it back into what it hit.
      if (this.speed * speedBeforeStep <= 0) break;
    }
    this.settleOnGround(secondsPassed, ground);
    this.syncModel();

    const movedMetres = Math.hypot(this.position.x - before.x, this.position.z - before.z);
    this.body.roll(movedMetres * Math.sign(this.speed));
    const chunksWithBumps = this.chunksWithBumpsUnderIt(chunks);
    this.feelBumps(before, chunksWithBumps);
    this.feelKerbs(secondsPassed, chunksWithBumps);
    this.body.leanWithDriving(secondsPassed, this.speed, this.headingDegrees);
    this.rideOver(secondsPassed, chunksWithBumps);
    this.body.steerTo(this.steerDegrees);
    return movedMetres;
  }

  /** The breakers and potholes on the map are all in roads on the ground, so up on a deck there are none. */
  private chunksWithBumpsUnderIt(chunks: ChunkData[]): ChunkData[] {
    return this.position.y - this.groundHeightAt(this.position.x, this.position.z) > ON_A_DECK_ABOVE_METRES ? [] : chunks;
  }

  /** Each wheel at the height of what it stands on: a breaker, a pothole or a kerb. */
  private rideOver(secondsPassed: number, chunks: ChunkData[]): void {
    const isByAKerb = this.body.axles.some(({ alongMetres }) => [-1, 0, 1].some((side) => this.kerbHeightAt([alongMetres, 0, (side * this.model.widthMetres) / 2], chunks) > 0));
    this.body.rideOver(
      secondsPassed,
      (alongMetres, acrossMetres, wheelRadius) => {
        // A round wheel meets the edge of a kerb before its middle is over it, and rolls up it.
        const kerbMetres = Math.max(
          ...WHEEL_TOUCHES_AT.map((share) => this.kerbHeightAt([alongMetres + share * wheelRadius, 0, acrossMetres], chunks) - wheelRadius * (1 - Math.sqrt(1 - share * share))),
        );
        return kerbMetres > 0 ? kerbMetres : roadHeightAt(this.pointOnVehicle([alongMetres, 0, acrossMetres]), chunks);
      },
      isByAKerb,
    );
  }

  /** How high the top of a kerb or pavement is above the road at a spot [along, up, across] of the vehicle; 0 where there is none. */
  private kerbHeightAt(spot: [number, number, number], chunks: ChunkData[]): number {
    return Math.max(0, pavementHeightAt(this.pointOnVehicle(spot), chunks) - streetStyles.surfaceHeightsMetres.road);
  }

  /** Bumping up or down a kerb: each axle throws the body and costs speed, even at a crawl. On top it is slow going. */
  private feelKerbs(secondsPassed: number, chunks: ChunkData[]): void {
    const kerbs = driving.bumps.kerbs;
    const kerbNow = this.body.axles.map(({ alongMetres }) => this.kerbHeightAt([alongMetres, 0, 0], chunks));
    const kerbBefore = this.kerbUnderAxles ?? kerbNow;
    this.kerbUnderAxles = kerbNow;
    kerbNow.forEach((heightMetres, axle) => {
      const stepMetres = heightMetres - kerbBefore[axle];
      if (Math.abs(stepMetres) < 0.01) return;
      const speed = Math.abs(this.speed);
      this.body.kick(Math.sign(stepMetres) * Math.min(kerbs.maxKickMetresPerSecond, speed * kerbs.kickMetresPerSecondPerSpeed));
      const lostShare = (stepMetres > 0 ? kerbs.speedLostShareUp : kerbs.speedLostShareDown) + speed * kerbs.speedLostSharePerSpeed;
      this.speed *= 1 - Math.min(kerbs.maxSpeedLostShare, lostShare);
      this.joltWaiting = THREE.MathUtils.clamp(speed / driving.bumps.thud.fullVolumeAtSpeedMetresPerSecond, kerbs.quietestThud, 1);
    });
    if (kerbNow.some((heightMetres) => heightMetres > 0) && Math.abs(this.speed) > kerbs.slowOnTopMetresPerSecond) {
      this.speed = moveTowards(this.speed, Math.sign(this.speed) * kerbs.slowOnTopMetresPerSecond, kerbs.slowOnTopByMetresPerSecondSquared * secondsPassed);
    }
  }

  /** Driving onto a breaker or into a pothole too fast: the body is thrown, and some speed is lost. */
  private feelBumps(before: WorldPoint, chunks: ChunkData[]): void {
    const jolt = driving.bumps.jolt;
    const bumpHeight = roadHeightBetween(before, this.position, chunks);
    const isOnBump = bumpHeight !== 0;
    const speedOverComfortable = Math.abs(this.speed) - jolt.comfortableSpeedMetresPerSecond;
    // Only on the way in: one bump is one jolt, however long the vehicle sits on it.
    if (isOnBump && !this.wasOnBump && speedOverComfortable > 0) {
      const kick = Math.min(jolt.maxKickMetresPerSecond, speedOverComfortable * jolt.kickMetresPerSecondPerSpeed);
      // Up over a breaker, down into a pothole.
      this.body.kick(kick * Math.sign(bumpHeight));
      this.joltWaiting = Math.min(1, Math.abs(this.speed) / driving.bumps.thud.fullVolumeAtSpeedMetresPerSecond);
      this.speed *= 1 - Math.min(jolt.maxSpeedLostShare, speedOverComfortable * jolt.speedLostSharePerSpeed);
    }
    this.wasOnBump = isOnBump;
  }

  /**
   * Keeps the vehicle out of buildings and other vehicles. `stepMetres` is how far it just moved, over `stepSeconds`:
   * how much of that was pushed straight back tells a head-on crash from a scrape along a wall.
   */
  pushOutOfObstacles(collisionWorld: CollisionWorld, chunks: ChunkData[], otherVehicles: WorldPoint[][], footbridges: FootbridgeWalkways, stepMetres = 0, stepSeconds = 0): void {
    const forward = directionOfHeading(this.headingDegrees);
    const totalPush = { x: 0, z: 0 };
    // Up on a flyover there are no kerbs, whatever runs underneath. A vehicle that already stands on a pavement may drive off it.
    const isOnADeck = this.position.y - this.groundHeightAt(this.position.x, this.position.z) > ON_A_DECK_ABOVE_METRES;
    const climbsKerbsOfMetres = isOnADeck ? Infinity : Math.max(this.climbsKerbsOfMetres, this.kerbHeightAt([0, 0, 0], chunks) + 0.001);
    // On a footbridge only the bridge itself is in the way, not the cars and railings of the road under it.
    const isOnFootbridge = footbridges.isOn(this.position);
    const inTheWay = [...otherVehicles, ...footbridges.inTheWayOfWheels(this.position)];
    for (const circle of this.collisionCircles) {
      const centre = { x: this.position.x + forward.x * circle.alongMetres, z: this.position.z + forward.z * circle.alongMetres };
      const settled = collisionWorld.resolve(centre, circle.radiusMetres, isOnFootbridge ? [] : chunks, inTheWay, climbsKerbsOfMetres);
      const pushX = settled.x - centre.x;
      const pushZ = settled.z - centre.z;
      this.position.x += pushX;
      this.position.z += pushZ;
      totalPush.x += pushX;
      totalPush.z += pushZ;
    }
    // Pushed back against the way it was going: that was a crash, not a scrape.
    const movingDirection = Math.sign(this.speed);
    const pushAgainstMotion = -(totalPush.x * forward.x + totalPush.z * forward.z) * movingDirection;
    if (stepMetres <= 0) return;
    if (pushAgainstMotion <= 0) {
      this.stepsTouching = 0;
      return;
    }
    // 1 = straight into it, 0 = along it. As a share of the step, so it is the same on a fast and a slow computer.
    const headOnShare = Math.min(1, pushAgainstMotion / stepMetres);
    this.stepsTouching++;
    const { headOnFromShare, scrapeSlowdownShare, deflectDegreesPerSecond } = driving.crash;
    if (headOnShare >= headOnFromShare) {
      this.speed = -this.speed * this.profile.handling.bounceOnCrash;
      return;
    }
    // The step that first touches is only partly in the wall, so it can't tell yet how squarely it hit; the next one can.
    if (this.stepsTouching === 1) return;
    // A glancing hit: the wall turns the vehicle along itself. The right of the heading is (-forward.z, forward.x).
    const pushedToTheRight = (totalPush.x * -forward.z + totalPush.z * forward.x) * movingDirection;
    this.headingDegrees = (this.headingDegrees + Math.sign(pushedToTheRight) * deflectDegreesPerSecond * stepSeconds + 360) % 360;
    this.speed *= this.stepsTouching === 2 ? 1 - headOnShare : Math.max(0, 1 - scrapeSlowdownShare * (1 + headOnShare * 5) * stepSeconds);
  }

  /**
   * One frame of the vehicle finding its height: `ground` is the ground under its middle.
   * Going up it follows the ground at once; going down it drops, slowly if that is through
   * water. Water deeper than driving.json → water → stallsDeeperThanMetres sinks it for good.
   */
  settleOnGround(secondsPassed: number, ground: Ground): void {
    const water = driving.water;
    if (!this.isSunk && ground.waterDepthMetres > water.stallsDeeperThanMetres) {
      this.isSunk = true;
      this.sinkingNewsWaiting = true;
    }
    const dropMetresPerSecond = ground.waterDepthMetres > 0 ? water.sinkMetresPerSecond : water.fallMetresPerSecond;
    this.position.y = Math.max(ground.heightMetres, this.position.y - dropMetresPerSecond * secondsPassed);
    if (this.isSunk) this.noseDownDegrees = Math.min(water.sunkNoseDownDegrees, this.noseDownDegrees + water.noseDownDegreesPerSecond * secondsPassed);
  }

  /** How high its roof is above the road. */
  get heightMetres(): number {
    return new THREE.Box3().setFromObject(this.group).max.y - this.position.y;
  }

  /** Nobody drives it any more: its body comes back up from the last braking or turn. */
  straightenUp(secondsPassed: number, chunks: ChunkData[]): void {
    this.body.leanWithDriving(secondsPassed, 0, this.headingDegrees);
    this.rideOver(secondsPassed, this.chunksWithBumpsUnderIt(chunks));
  }

  /** Puts the vehicle straight onto the ground, already settled: for one just loaded from a save, which must not sink all over again. */
  restOnGround(ground: Ground): void {
    this.position.y = ground.heightMetres;
    this.noseDownDegrees = this.isSunk ? driving.water.sunkNoseDownDegrees : 0;
    this.syncModel();
  }

  syncModel(): void {
    this.group.position.copy(this.position);
    // Asked from the vehicle's own height, so on a flyover it lies along the deck and under one along the ground.
    this.tilt = groundTiltUnder((x, z) => this.groundHeightAt(x, z, this.position.y), this.position.x, this.position.z, this.headingDegrees, this.model.lengthMetres, this.model.widthMetres);
    // A sunk vehicle's nose dips further, on top of whatever the ground does.
    this.group.rotation.copy(vehicleTurnOnGround(this.headingDegrees, this.tilt, THREE.MathUtils.degToRad(this.noseDownDegrees)));
  }
}
