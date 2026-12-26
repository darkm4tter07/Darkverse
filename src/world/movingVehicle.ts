// The drawing of one vehicle that moves: the player's, or one in traffic. Parked vehicles
// are drawn in bulk (streetFurniture.ts); a moving one is drawn on its own, so that its
// wheels can spin, each wheel can sit on the road under it (up a breaker, down a pothole),
// and its body can bounce on springs above the wheels. Riders sit in the body and bounce with it.
// The springs' numbers come from data/config/driving.json → bumps → suspension.

import * as THREE from 'three';
import { colourHex, driving, drivingProfileOf, streetStyles, traffic, type PassengerSeat } from '../config/worldConfig';
import type { CharacterFigure } from '../player/characterModel';
import { Cockpit } from './cockpit';
import type { DrivingNumbers } from './dials';
import { addsLight, lightPoolPicture } from './streetFurniture';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';
import { driverHoldsOf, driverSeatOf, passengerSeatUpOf, vehicleGlassMaterial, vehiclePartsMaterial, vehicleShape, vehicleShapeBehind, type DriverHold, type WheelSet } from './vehicleModels';
import { shadowMesh } from './shadowShapes';

const springs = driving.bumps.suspension;
const leanRules = driving.bodyLean;
const climbing = traffic.gettingOnAndOff;
const GRAVITY = 9.81;
// Roads are drawn a few centimetres above the ground, so a vehicle stands that much higher too, or its tyres would sink in.
const roadSurfaceMetres = streetStyles.surfaceHeightsMetres.road;

// One paint material per colour, shared by every moving vehicle of that colour.
const paintMaterials = new Map<string, SurfaceMaterial>();
function paintMaterialOf(colourName: string): SurfaceMaterial {
  let material = paintMaterials.get(colourName);
  if (!material) {
    material = surfaceMaterial('car-paint', { vertexColors: true, color: new THREE.Color(colourHex(colourName)) }, { moves: true });
    paintMaterials.set(colourName, material);
  }
  return material;
}

// ---- Headlights and tail lights: a glow at each lamp, and the headlights' light on the road ahead ----

const lights = streetStyles.headlights;

/** A soft dot of light that always faces the camera, the way a lamp looks from any side. */
function glowMaterial(colourName: string): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ map: lightPoolPicture, color: new THREE.Color(colourHex(colourName)), ...addsLight, depthWrite: false, fog: false, opacity: 0 });
}
const headGlowMaterial = glowMaterial(lights.headColour);
const tailGlowMaterial = glowMaterial(lights.tailColour);

const beamColour = new THREE.Color(colourHex(lights.headColour)).multiplyScalar(lights.beam.brightestShare);
// Painted on the road like a street lamp's light, but stretched forwards from the vehicle's nose.
const beamGeometry = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2).scale(lights.beam.lengthMetres / 2, 1, lights.beam.widthMetres / 2);
const beamMaterial = new THREE.MeshBasicMaterial({ map: lightPoolPicture, color: new THREE.Color(0x000000), ...addsLight, depthWrite: false, fog: false });

/** Turns every vehicle's lights up or down; `litShare` is 0 by day and 1 at night. */
export function lightHeadlights(litShare: number): void {
  beamMaterial.color.copy(beamColour).multiplyScalar(litShare);
  headGlowMaterial.opacity = tailGlowMaterial.opacity = litShare;
  // By day there is nothing to draw, so the graphics card isn't even asked.
  beamMaterial.visible = headGlowMaterial.visible = tailGlowMaterial.visible = litShare > 0;
}

/** The lamps and beam for one vehicle, or nothing for a kind that has no lights (a handcart). */
function buildVehicleLights(type: string): THREE.Group | null {
  const model = streetStyles.vehicles[type];
  if (!lights.onKinds.includes(model.kind)) return null;
  const group = new THREE.Group();
  const noseMetres = model.lengthMetres / 2;
  const lampsAcross = lights.oneLampKinds.includes(model.kind) ? [0] : [-0.5, 0.5].map((side) => side * model.widthMetres * lights.pairApartShareOfWidth);
  for (const across of lampsAcross) {
    const headGlow = new THREE.Sprite(headGlowMaterial);
    headGlow.scale.setScalar(lights.headGlowMetres);
    headGlow.position.set(noseMetres, lights.lampHeightMetres, across);
    const tailGlow = new THREE.Sprite(tailGlowMaterial);
    tailGlow.scale.setScalar(lights.tailGlowMetres);
    tailGlow.position.set(-noseMetres, lights.lampHeightMetres, across);
    group.add(headGlow, tailGlow);
  }
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.position.set(noseMetres + lights.beam.lengthMetres / 2, roadSurfaceMetres + lights.beam.heightMetres, 0);
  group.add(beam);
  return group;
}

/** Something that chases a target on a spring: the body's height, and how far it nods. */
class Sprung {
  value = 0;
  speed = 0;

  chase(target: number, secondsPassed: number): void {
    // Small fixed steps: one big step on a slow frame would make the spring overshoot wildly.
    let secondsLeft = secondsPassed;
    while (secondsLeft > 0) {
      const step = Math.min(secondsLeft, springs.stepSeconds);
      this.speed += (springs.stiffness * (target - this.value) - springs.damping * this.speed) * step;
      this.value += this.speed * step;
      secondsLeft -= step;
    }
  }
}

/** Where a figure is within the vehicle, and which way it is turned. */
interface SeatPlace {
  position: THREE.Vector3;
  turnRadians: number;
}

/** A spot on the road beside a vehicle, as the vehicle sees it: how far along, how far to its right, and how much higher the ground is there. */
export interface SpotBesideVehicle {
  alongMetres: number;
  acrossMetres: number;
  upMetres: number;
  /** Which way someone there faces, compared with the vehicle: 0 = the way it is going, 90 = to its right. */
  facingDegrees: number;
}

/** What the driver sees looking through their eyes. */
interface DriversView {
  cockpit: Cockpit;
  /** What stays in sight of the vehicle's own shape. */
  ownParts: THREE.Object3D[];
}

export class MovingVehicleBody {
  /** The whole vehicle. Whoever owns it puts it in place and turns it; the model's front is +x. */
  readonly group = new THREE.Group();
  // Everything that rides on the springs: bodywork and riders, but not the wheels.
  private readonly sprungParts = new THREE.Group();
  // The body and the wheels together: a two-wheeler leans with its wheels, about the line where they touch the road.
  private readonly leaningParts = new THREE.Group();
  private readonly isTwoWheeler: boolean;
  private rollRadians = 0;
  private pitchRadians = 0;
  private speedBefore: number | null = null;
  private headingBefore = 0;
  private readonly wheels: Array<{ mesh: THREE.Mesh; wheelSet: WheelSet }> = [];
  private readonly riders = new Map<CharacterFigure, SeatPlace>();
  private readonly lift = new Sprung();
  private readonly nod = new Sprung();
  // Leaning over because the wheels on one side stand higher, on a kerb.
  private readonly sideTilt = new Sprung();
  /** The bodywork as others see it. */
  private readonly outsideParts: THREE.Mesh[] = [];
  /** Built the first time someone looks through the driver's eyes. */
  private driversView: DriversView | null = null;
  private isSeenByDriver = false;
  private steerDegrees = 0;
  /** What the driver's hands hold: where that is with the wheels straight, and the same places as given to the figure, which move when it is turned. */
  private driverGrips: Array<{ atRest: DriverHold; held: DriverHold; seat: THREE.Object3D }> = [];
  /** From the middle of an axle out to its wheels; 0 for a two-wheeler. */
  private readonly halfTrackMetres: number;

  constructor(
    private readonly type: string,
    private readonly colourName: string,
  ) {
    const shape = vehicleShape(type);
    if (shape.paintedParts) this.outsideParts.push(new THREE.Mesh(shape.paintedParts, paintMaterialOf(colourName)));
    if (shape.bodyParts) this.outsideParts.push(new THREE.Mesh(shape.bodyParts, vehiclePartsMaterial));
    if (this.outsideParts.length > 0) this.sprungParts.add(...this.outsideParts);
    this.sprungParts.position.y = roadSurfaceMetres;
    this.isTwoWheeler = leanRules.twoWheelers.includes(streetStyles.vehicles[type].kind);
    this.halfTrackMetres = this.isTwoWheeler ? 0 : (streetStyles.vehicles[type].widthMetres * streetStyles.vehicleDrawing.trackShareOfWidth) / 2;
    this.leaningParts.add(this.sprungParts);
    this.group.add(this.leaningParts);
    for (const wheelSet of shape.wheelSets) {
      const mesh = new THREE.Mesh(wheelSet.geometry, vehiclePartsMaterial);
      mesh.position.set(wheelSet.alongMetres, roadSurfaceMetres + wheelSet.upMetres, 0);
      this.wheels.push({ mesh, wheelSet });
      this.leaningParts.add(mesh);
    }
    this.group.traverse((part) => {
      part.receiveShadow = true;
    });
    const shadow = shadowMesh(shape.shadowParts);
    // With the body, not the wheels: when it dips in braking it must not sink into its own shadow.
    this.sprungParts.add(shadow);
    // Glass lets the light through.
    if (shape.glassParts) {
      const glass = new THREE.Mesh(shape.glassParts, vehicleGlassMaterial);
      this.sprungParts.add(glass);
      this.outsideParts.push(glass);
    }
    // Added after the line above: light casts no shadow.
    const vehicleLights = buildVehicleLights(type);
    if (vehicleLights) this.group.add(vehicleLights);
  }

  /** How high the body rides above the ground: the road's surface, plus its bounce at this moment. */
  get rideHeightMetres(): number {
    return roadSurfaceMetres + this.lift.value;
  }

  /** Turns the wheels for `metres` of road covered; negative when reversing. */
  roll(metres: number): void {
    // Rolling forward (+x), the top of a wheel moves forward: a negative turn about the across axis.
    for (const { mesh, wheelSet } of this.wheels) mesh.rotation.z -= metres / wheelSet.radiusMetres;
  }

  /** The wheels' axles: how far along the vehicle each is, and the radius of its wheels. */
  get axles(): Array<{ alongMetres: number; radiusMetres: number }> {
    return this.wheels.map(({ wheelSet }) => wheelSet);
  }

  /** How far to the right of the middle its wheels are: one line of them, or a left and a right one. */
  get wheelsAcross(): number[] {
    return this.halfTrackMetres === 0 ? [0] : [-this.halfTrackMetres, this.halfTrackMetres];
  }

  /**
   * One frame of riding the road. `roadHeightUnder(alongMetres, acrossMetres, wheelRadius)` is the road's height under a
   * wheel there. `isUnevenAcross`: its left and right wheels are asked about one by one, which matters on kerbs.
   * Each wheel sits exactly on its bit of road; the body
   * follows on springs, so it lags, overshoots and settles, which is the bounce.
   */
  rideOver(secondsPassed: number, roadHeightUnder: (alongMetres: number, acrossMetres: number, wheelRadiusMetres: number) => number, isUnevenAcross = false): void {
    if (this.wheels.length === 0) return;
    let frontMost = this.wheels[0].wheelSet;
    let rearMost = frontMost;
    const heightUnder = new Map<WheelSet, number>();
    let leftHigherMetres = 0;
    for (const { mesh, wheelSet } of this.wheels) {
      let height: number;
      if (isUnevenAcross && this.halfTrackMetres > 0) {
        const left = roadHeightUnder(wheelSet.alongMetres, -this.halfTrackMetres, wheelSet.radiusMetres);
        const right = roadHeightUnder(wheelSet.alongMetres, this.halfTrackMetres, wheelSet.radiusMetres);
        height = (left + right) / 2;
        leftHigherMetres += (left - right) / this.wheels.length;
        mesh.rotation.x = Math.atan2(left - right, this.halfTrackMetres * 2);
      } else {
        height = roadHeightUnder(wheelSet.alongMetres, 0, wheelSet.radiusMetres);
        mesh.rotation.x = 0;
      }
      heightUnder.set(wheelSet, height);
      mesh.position.y = roadSurfaceMetres + wheelSet.upMetres + height;
      if (wheelSet.alongMetres > frontMost.alongMetres) frontMost = wheelSet;
      if (wheelSet.alongMetres < rearMost.alongMetres) rearMost = wheelSet;
    }
    const frontHeight = heightUnder.get(frontMost)!;
    const rearHeight = heightUnder.get(rearMost)!;
    const restingLift = (frontHeight + rearHeight) / 2;
    const axleGap = frontMost.alongMetres - rearMost.alongMetres;
    // Front wheels higher than the rear ones tips the nose up.
    const restingNod = axleGap > 0 ? Math.atan2(frontHeight - rearHeight, axleGap) : 0;

    this.lift.chase(restingLift, secondsPassed);
    this.nod.chase(restingNod, secondsPassed);
    // Back on level road it still has to settle.
    if (this.halfTrackMetres > 0 && (isUnevenAcross || Math.abs(this.sideTilt.value) > 0.0005)) {
      this.sideTilt.chase(Math.atan2(leftHigherMetres, this.halfTrackMetres * 2), secondsPassed);
      this.sprungParts.rotation.x = this.rollRadians + this.sideTilt.value;
    }
    // Springs only stretch so far, however hard the hit.
    this.lift.value = THREE.MathUtils.clamp(this.lift.value, restingLift - springs.maxBodyTravelMetres, restingLift + springs.maxBodyTravelMetres);
    this.sprungParts.position.y = this.rideHeightMetres;
    this.sprungParts.rotation.z = this.nod.value + this.pitchRadians;
  }

  /**
   * How the body answers to the driving, asked once a frame before rideOver: a two-wheeler leans
   * into a turn, anything else rolls out of it; braking dips the nose, pulling away lifts it.
   * `metresPerSecond` is along the heading, negative in reverse.
   */
  leanWithDriving(secondsPassed: number, metresPerSecond: number, headingDegrees: number): void {
    if (this.speedBefore === null) {
      this.speedBefore = metresPerSecond;
      this.headingBefore = headingDegrees;
    }
    if (secondsPassed <= 0) return;
    const turnedDegrees = ((headingDegrees - this.headingBefore + 540) % 360) - 180;
    // In shares of gravity: sideways (positive turning right) and along the road (positive speeding up).
    const sidewaysG = (metresPerSecond * THREE.MathUtils.degToRad(turnedDegrees)) / secondsPassed / GRAVITY;
    const alongG = (metresPerSecond - this.speedBefore) / secondsPassed / GRAVITY;
    this.speedBefore = metresPerSecond;
    this.headingBefore = headingDegrees;
    const mostLean = THREE.MathUtils.degToRad(leanRules.twoWheelerMaxDegrees);
    // Turning right, a rider leans right; a car's body is thrown left.
    const wantedRoll = this.isTwoWheeler ? THREE.MathUtils.clamp(Math.atan(sidewaysG), -mostLean, mostLean) : -THREE.MathUtils.degToRad(THREE.MathUtils.clamp(sidewaysG, -1, 1) * leanRules.rollDegreesPerG);
    const wantedPitch = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(alongG * leanRules.pitchDegreesPerG, -leanRules.pitchMaxDegrees, leanRules.pitchMaxDegrees));
    const follow = 1 - Math.exp(-secondsPassed / leanRules.settleSeconds);
    this.rollRadians += (wantedRoll - this.rollRadians) * follow;
    this.pitchRadians += (wantedPitch - this.pitchRadians) * follow;
    // The front is +x and the right is +z: a positive turn about x tips the top to the right.
    if (this.isTwoWheeler) this.leaningParts.rotation.x = this.rollRadians;
    else this.sprungParts.rotation.x = this.rollRadians;
  }

  /** Throws the body up (or drops it, if negative) at this speed: hitting a bump too fast. */
  kick(metresPerSecond: number): void {
    this.lift.speed += metresPerSecond;
  }

  /** Seats whoever drives it, with their hands on the handlebar, the steering wheel or the cart's handle. */
  seatDriver(figure: CharacterFigure): void {
    const { pose, seat: seatOfItsKind } = drivingProfileOf(this.type);
    this.addRider(figure, driverSeatOf(this.type, seatOfItsKind));
    const { group } = figure;
    const { left, right } = driverHoldsOf(this.type);
    this.driverGrips = [left, right].map((atRest) => ({ atRest, held: { spot: new THREE.Vector3(), thumbTowards: new THREE.Vector3() }, seat: group }));
    this.moveHands();
    const [leftGrip, rightGrip] = this.driverGrips;
    figure.setPose(pose, { left: leftGrip.held, right: rightGrip.held });
    figure.animate(0, 0);
  }

  /** Puts the driver's hands where what they hold is now. From the vehicle's directions to the figure's own: it stands at its seat, turned to face the front. */
  private moveHands(): void {
    for (const { atRest, held, seat } of this.driverGrips) {
      held.spot.copy(atRest.spot);
      held.thumbTowards.copy(atRest.thumbTowards);
      // Others see the handlebar standing still (it is part of the bodywork), so there the hands do too.
      if (this.isSeenByDriver) this.driversView?.cockpit.carryHand(held.spot, held.thumbTowards);
      const intoFigure = seat.quaternion.clone().invert();
      held.spot.sub(seat.position).applyQuaternion(intoFigure);
      held.thumbTowards.applyQuaternion(intoFigure);
    }
  }

  // ---- Through the driver's eyes ----

  private buildDriversView(): DriversView {
    const paint = paintMaterialOf(this.colourName);
    const cockpit = new Cockpit(this.type, paint);
    const { outsideStaysBehindMetres } = cockpit.style;
    if (outsideStaysBehindMetres === undefined) return { cockpit, ownParts: this.outsideParts };
    const { paintedParts, bodyParts } = vehicleShapeBehind(this.type, outsideStaysBehindMetres);
    const ownParts = [
      ...(paintedParts ? [new THREE.Mesh(paintedParts, paint)] : []),
      ...(bodyParts ? [new THREE.Mesh(bodyParts, vehiclePartsMaterial)] : []),
    ];
    for (const part of ownParts) part.receiveShadow = true;
    this.sprungParts.add(...ownParts);
    return { cockpit, ownParts };
  }

  /** Shows the cockpit in place of the outside, or the outside again. Its shadow stays that of the whole vehicle. */
  showToDriver(isSeenByDriver: boolean): void {
    if (this.isSeenByDriver === isSeenByDriver) return;
    this.isSeenByDriver = isSeenByDriver;
    if (!this.driversView) {
      this.driversView = this.buildDriversView();
      this.sprungParts.add(this.driversView.cockpit.group);
    }
    const { cockpit, ownParts } = this.driversView;
    cockpit.group.visible = isSeenByDriver;
    for (const part of ownParts) part.visible = isSeenByDriver;
    for (const part of this.outsideParts) part.visible = !isSeenByDriver || ownParts.includes(part);
    this.steerTo(this.steerDegrees);
  }

  /** Turns the wheel or handlebar in the driver's hands. */
  steerTo(steerDegrees: number): void {
    this.steerDegrees = steerDegrees;
    this.driversView?.cockpit.steerTo(steerDegrees);
    this.moveHands();
  }

  showNumbers(numbers: DrivingNumbers, secondsPassed: number, mirrorsReflect: boolean): void {
    if (this.isSeenByDriver) this.driversView?.cockpit.showNumbers(numbers, secondsPassed, mirrorsReflect);
  }

  get showsMirrors(): boolean {
    return this.isSeenByDriver && this.driversView !== null && this.driversView.cockpit.hasMirrors;
  }

  /** A spot given as [along, up, across] in the seats' own terms, and which way it is turned there, bounce and leaning included. */
  placeOnSprings([along, up, across]: [number, number, number]): { spot: THREE.Vector3; turn: THREE.Quaternion } {
    this.sprungParts.updateWorldMatrix(true, false);
    return { spot: this.sprungParts.localToWorld(new THREE.Vector3(along, up, across)), turn: this.sprungParts.getWorldQuaternion(new THREE.Quaternion()) };
  }

  /** Seats a figure at `seat` = [along, up, across]. `facing` is which way they look. The body owns the figure from here on. */
  private addRider(figure: CharacterFigure, [along, up, across]: [number, number, number], facing: 'forward' | 'backward' = 'forward'): void {
    // On a seat the hips rest on it; a seat at ground level means standing behind it (pushing a cart).
    // The body is lifted onto the road's surface; someone on foot is lifted onto it already (feetAboveGroundMetres).
    figure.group.position.set(along, up > 0 ? up - figure.hipHeightMetres : -roadSurfaceMetres, across);
    // Figures are built facing north (-z); the vehicle's front is +x.
    figure.group.rotation.set(0, facing === 'forward' ? -Math.PI / 2 : Math.PI / 2, 0);
    this.sprungParts.add(figure.group);
    this.riders.set(figure, { position: figure.group.position.clone(), turnRadians: figure.group.rotation.y });
  }

  /** Seats a passenger on one of the seats in driving.json → passengerSeats. */
  seatPassenger(figure: CharacterFigure, { seat, facing, pose }: PassengerSeat): void {
    const [along, , across] = seat;
    this.addRider(figure, [along, passengerSeatUpOf(this.type, seat), across], facing);
    figure.setPose(pose);
    figure.animate(0, 0);
  }

  /** Shows a rider part-way between standing on the road (0) and sitting on their seat (1). */
  climb(figure: CharacterFigure, from: SpotBesideVehicle, share: number): void {
    const seatPlace = this.riders.get(figure);
    if (!seatPlace) return;
    const smoothShare = THREE.MathUtils.smoothstep(share, 0, 1);
    figure.group.position
      .set(from.alongMetres, from.upMetres - roadSurfaceMetres, from.acrossMetres)
      .lerp(seatPlace.position, smoothShare);
    // Up over the step, or the leg over the seat.
    figure.group.position.y += Math.sin(share * Math.PI) * climbing.stepUpMetres;
    const roadTurn = -Math.PI / 2 - THREE.MathUtils.degToRad(from.facingDegrees);
    // The short way round.
    const turn = Math.atan2(Math.sin(seatPlace.turnRadians - roadTurn), Math.cos(seatPlace.turnRadians - roadTurn));
    figure.group.rotation.y = roadTurn + turn * smoothShare;
    figure.setPoseShare(THREE.MathUtils.smoothstep(share, climbing.sitsDownFromShare, 1));
    figure.animate(0, 0);
  }

  removeRider(figure: CharacterFigure): void {
    this.sprungParts.remove(figure.group);
    this.riders.delete(figure);
  }

  removeRiders(): void {
    this.driverGrips = [];
    for (const figure of [...this.riders.keys()]) this.removeRider(figure);
  }

  /** The shapes and materials are shared with other vehicles, so only the riders need clearing up. */
  dispose(): void {
    this.removeRiders();
  }
}
