// The third-person chase camera: close behind the player, turned by dragging, zoomed by
// scrolling, and swinging back behind the player while they walk. When a building stands
// between it and the player, it moves in close enough to see past it.
// Settings come from data/config/character.json → camera.

import * as THREE from 'three';
import { buildingStyles, character, driving, scene } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { buildingHeight } from '../world/buildingMeshes';
import type { HighWall } from '../world/famousBuilder';
import { headingAndTiltBetween, headingDifference, offsetForHeadingAndTilt } from '../world/viewAngles';
import type { CameraChanges } from './playerInput';

const settings = character.camera;

/** What changes between following on foot and following a vehicle. */
interface CameraProfile {
  distanceMetres: number;
  tiltDegrees: number;
  lookAtHeightMetres: number;
  swingBehindDegreesPerSecond: number;
  /** The size of the vehicle it follows; left out on foot. */
  vehicle?: { lengthMetres: number; heightMetres: number; eyesTiltDegrees: number };
}
const ON_FOOT: CameraProfile = character.camera;
const IN_VEHICLE: CameraProfile = driving.camera;

const { topView } = driving.camera;
const { firstPerson } = settings;
type View = 'behind' | 'eyes' | 'top';
// In the order the player steps through them.
const VIEWS_ON_FOOT: View[] = ['behind', 'eyes'];
const VIEWS_IN_VEHICLE: View[] = ['behind', 'eyes', 'top'];

/** How high the roof over the head of somebody standing at a spot is; Infinity under the open sky. */
type CeilingAbove = (spot: { x: number; y: number; z: number }) => number;

/** What the camera stays out of. */
export type CameraWall = Pick<HighWall, 'outline' | 'bottomMetres' | 'topMetres'>;
/** How far the camera gets from the player towards a spot before it would leave the room they are in: 1 = all the way. */
type ShareInside = (from: THREE.Vector3, to: THREE.Vector3) => number;

/** Where the player's head is this frame, for seeing through their eyes. */
export interface Head {
  eyes: THREE.Vector3;
  /** The way the vehicle they sit in points; null on foot, where they turn by themselves. */
  vehicleHeadingDegrees: number | null;
  leanRadians: number;
  /** Looking up along with a vehicle whose nose is up, on a ramp or a breaker. */
  noseUpRadians: number;
  fieldOfViewDegrees: number;
}

/**
 * How far along a sight line the first building wall is, or null if nothing is in the way.
 * Worked out from the buildings' ground outlines and heights, not from their drawn shapes:
 * testing every drawn triangle each frame was the slowest thing the game did on a phone.
 * Balconies and stair rooms are ignored, so the camera can pass through those.
 */
function metresToFirstWall(from: THREE.Vector3, direction: THREE.Vector3, reachMetres: number, buildingsByChunk: Building[][], groundMetres: number, walls: CameraWall[]): number | null {
  let nearestMetres: number | null = null;
  const lookAtWall = (startX: number, startZ: number, endX: number, endZ: number, topMetres: number, bottomMetres: number) => {
    const [wallX, wallZ] = [endX - startX, endZ - startZ];
    // Seen from above, the sight line and the wall are two lines on the ground: find where they cross.
    const facing = direction.x * wallZ - direction.z * wallX;
    if (facing === 0) return;
    const alongSight = ((startX - from.x) * wallZ - (startZ - from.z) * wallX) / facing;
    const alongWall = ((startX - from.x) * direction.z - (startZ - from.z) * direction.x) / facing;
    if (alongSight <= 0 || alongSight > reachMetres || alongWall < 0 || alongWall > 1) return;
    // Over the top of the wall, or under it, is not blocked.
    const heightThere = from.y + direction.y * alongSight;
    if (heightThere > topMetres || heightThere < bottomMetres) return;
    if (nearestMetres === null || alongSight < nearestMetres) nearestMetres = alongSight;
  };
  for (const buildings of buildingsByChunk) {
    for (const building of buildings) {
      // The land is as good as level over the few metres the camera reaches.
      const wallTopMetres = groundMetres + buildingHeight(building) + buildingStyles.rooftop.parapetHeightMetres;
      const { footprint } = building;
      for (let corner = 0; corner < footprint.length; corner += 2) lookAtWall(footprint[corner], footprint[corner + 1], footprint[(corner + 2) % footprint.length], footprint[(corner + 3) % footprint.length], wallTopMetres, -Infinity);
    }
  }
  for (const { outline, bottomMetres, topMetres } of walls) {
    outline.forEach((start, corner) => {
      const end = outline[(corner + 1) % outline.length];
      lookAtWall(start.x, start.z, end.x, end.z, topMetres, bottomMetres);
    });
  }
  return nearestMetres;
}

export class FollowCamera {
  headingDegrees: number;
  private profile: CameraProfile = ON_FOOT;
  private tiltDegrees = settings.tiltDegrees;
  private distanceMetres = settings.distanceMetres;
  private secondsSinceDragged = Infinity;
  // Kept between walking and driving: whoever likes seeing through their own eyes wants it everywhere.
  private chosenView: View = 'behind';
  private vehicleHeadingBefore: number | null = null;
  private readonly lookAtPoint = new THREE.Vector3();

  private hasJustStarted = false;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    startHeadingDegrees: number,
  ) {
    this.headingDegrees = startHeadingDegrees;
  }

  applyChanges(changes: CameraChanges): void {
    if (changes.turnDegrees !== 0 || changes.tiltDegrees !== 0) this.secondsSinceDragged = 0;
    this.headingDegrees = (this.headingDegrees + changes.turnDegrees + 360) % 360;
    // Behind the player, dragging down lowers the camera, which then looks up; through the eyes it simply looks down.
    const isThroughEyes = this.view === 'eyes';
    const { min: lowest, max } = isThroughEyes ? firstPerson.tiltRangeDegrees : settings.tiltRangeDegrees;
    const min = isThroughEyes && this.profile.vehicle ? firstPerson.lowestTiltWhileDrivingDegrees : lowest;
    this.tiltDegrees = THREE.MathUtils.clamp(this.tiltDegrees + (isThroughEyes ? -changes.tiltDegrees : changes.tiltDegrees), min, max);
    this.distanceMetres = THREE.MathUtils.clamp(this.distanceMetres * changes.zoomFactor, settings.minDistanceMetres, settings.maxDistanceMetres);
  }

  private get views(): View[] {
    return this.profile.vehicle ? VIEWS_IN_VEHICLE : VIEWS_ON_FOOT;
  }

  /** The view that is up. Nobody walks seen from above, so on foot that choice waits for the next vehicle. */
  get view(): View {
    return this.views.includes(this.chosenView) ? this.chosenView : 'behind';
  }

  nextView(): void {
    this.chosenView = this.views[(this.views.indexOf(this.view) + 1) % this.views.length];
    this.startView();
  }

  /** Turns the eyes towards a spot, a little each frame: to the face of whoever the player talks to. */
  turnEyesTo(spot: THREE.Vector3, eyes: THREE.Vector3, secondsPassed: number): void {
    const wanted = headingAndTiltBetween(eyes, spot);
    const share = 1 - Math.exp(-firstPerson.turnToSpeakerPerSecond * secondsPassed);
    this.headingDegrees = (this.headingDegrees + headingDifference(this.headingDegrees, wanted.headingDegrees) * share + 360) % 360;
    this.tiltDegrees += (wanted.tiltDegrees - this.tiltDegrees) * share;
  }

  /** The new view starts looking ahead, without gliding there from the old one. */
  private startView(): void {
    const eyesTiltDegrees = this.profile.vehicle?.eyesTiltDegrees ?? firstPerson.tiltDegrees;
    this.tiltDegrees = this.view === 'eyes' ? eyesTiltDegrees : this.profile.tiltDegrees;
    this.secondsSinceDragged = Infinity;
    this.vehicleHeadingBefore = null;
    this.hasJustStarted = true;
  }

  /** Turns round to face the player close up, for the character creator. */
  faceThePlayer(playerHeadingDegrees: number): void {
    this.headingDegrees = (playerHeadingDegrees + 180) % 360;
    this.tiltDegrees = settings.portrait.tiltDegrees;
    this.distanceMetres = settings.portrait.distanceMetres;
  }

  /** Back to the usual spot behind the player, on foot. */
  goBehindThePlayer(playerHeadingDegrees: number): void {
    this.useProfile(ON_FOOT, playerHeadingDegrees);
  }

  /** Further back and higher, behind a vehicle the player is driving. */
  goBehindTheVehicle(vehicleHeadingDegrees: number, vehicle: { lengthMetres: number; heightMetres: number; eyesTiltDegrees: number }): void {
    // At the usual distance the camera would be inside a bus.
    this.useProfile({ ...IN_VEHICLE, distanceMetres: Math.max(IN_VEHICLE.distanceMetres, vehicle.lengthMetres * driving.camera.timesItsLength), vehicle }, vehicleHeadingDegrees);
  }

  private useProfile(profile: CameraProfile, headingDegrees: number): void {
    this.profile = profile;
    this.headingDegrees = headingDegrees;
    this.distanceMetres = profile.distanceMetres;
    this.startView();
  }

  /** Jumps straight to the player, e.g. when walking starts, instead of gliding there. */
  snapTo(playerFeet: THREE.Vector3, blockers: Building[][], ceilingAbove: CeilingAbove): void {
    this.update(Infinity, playerFeet, null, blockers, ceilingAbove);
  }

  /** Goes along with what the player stands in, a train: it and what it looks at move as that does. */
  carryAlong(moved: THREE.Matrix4, turnedDegrees: number): void {
    this.camera.position.applyMatrix4(moved);
    this.lookAtPoint.applyMatrix4(moved);
    this.headingDegrees = (this.headingDegrees + turnedDegrees + 360) % 360;
  }

  /** `walkingHeadingDegrees` is the way the player is walking, or null when standing still. Without a `head` they are seen from behind (menus). */
  update(secondsPassed: number, playerFeet: THREE.Vector3, walkingHeadingDegrees: number | null, blockers: Building[][], ceilingAbove: CeilingAbove, head?: Head, walls: CameraWall[] = [], shareInside: ShareInside = () => 1): void {
    this.secondsSinceDragged += secondsPassed;
    // From above and from the seat the view is fixed to the vehicle; a glance aside turns along with it.
    const vehicleHeading = head?.vehicleHeadingDegrees ?? null;
    if (vehicleHeading !== null && this.view !== 'behind') {
      this.headingDegrees = this.vehicleHeadingBefore === null ? vehicleHeading : (this.headingDegrees + headingDifference(this.vehicleHeadingBefore, vehicleHeading) + 360) % 360;
      this.vehicleHeadingBefore = vehicleHeading;
    }
    const isThroughEyes = head !== undefined && this.view === 'eyes';
    const turnsByItself = !isThroughEyes || vehicleHeading !== null;
    // Like a chase camera: while walking, drift back behind the player, unless they just looked around.
    if (turnsByItself && walkingHeadingDegrees !== null && this.secondsSinceDragged > settings.swingBehindAfterSeconds && Number.isFinite(secondsPassed)) {
      const turnNeeded = headingDifference(this.headingDegrees, walkingHeadingDegrees);
      // On foot "sideways" is measured from the camera, so it never gets there: swinging at full speed led the player in circles,
      // even with the thumb only a little off straight ahead. It turns gently for small angles and not at all when walking towards it.
      const awayFromStraight = THREE.MathUtils.degToRad(turnNeeded);
      const followShare = this.profile.vehicle ? 1 : Math.abs(Math.sin(awayFromStraight)) * ((1 + Math.cos(awayFromStraight)) / 2) ** settings.sidewaysFollowPower;
      const turnAllowed = this.profile.swingBehindDegreesPerSecond * followShare * secondsPassed;
      this.headingDegrees = (this.headingDegrees + THREE.MathUtils.clamp(turnNeeded, -turnAllowed, turnAllowed) + 360) % 360;
    }

    this.useLens(isThroughEyes ? head.fieldOfViewDegrees : scene.camera.fieldOfViewDegrees);
    if (isThroughEyes) {
      this.camera.position.copy(head.eyes);
      this.lookAtPoint.copy(head.eyes).sub(offsetForHeadingAndTilt(this.headingDegrees, this.tiltDegrees + THREE.MathUtils.radToDeg(head.noseUpRadians)));
      this.camera.lookAt(this.lookAtPoint);
      // On a two-wheeler the head leans into the turn with the rest.
      this.camera.rotateZ(-head.leanRadians);
      return;
    }

    const isFromAbove = head !== undefined && this.view === 'top';
    const target = playerFeet.clone().setY(playerFeet.y + this.profile.lookAtHeightMetres);
    const awayFromPlayer = offsetForHeadingAndTilt(this.headingDegrees, isFromAbove ? topView.tiltDegrees : Math.min(this.tiltDegrees, settings.tiltRangeDegrees.max));

    // Anything solid between the player and where the camera wants to be? Then come closer.
    let distance = isFromAbove ? topView.heightMetres : this.distanceMetres;
    const wallMetres = isFromAbove ? null : metresToFirstWall(target, awayFromPlayer, distance, blockers, playerFeet.y, walls);
    if (wallMetres !== null) distance = Math.max(settings.minDistanceMetres * 0.5, wallMetres - settings.closestToWallMetres);

    const wantedPosition = target.clone().addScaledVector(awayFromPlayer, distance);
    // With a wall close behind, the camera would end up inside a truck: then it looks over the roof.
    const { vehicle } = this.profile;
    if (vehicle && distance < vehicle.lengthMetres / 2 + settings.closestToWallMetres) wantedPosition.y = Math.max(wantedPosition.y, playerFeet.y + vehicle.heightMetres + settings.closestToWallMetres);
    // Under a roof it stays under it, over the player and where it hangs itself, or they would see nothing but tin.
    if (!isFromAbove) {
      const ceilingMetres = Math.min(ceilingAbove(playerFeet), ceilingAbove({ x: wantedPosition.x, y: playerFeet.y, z: wantedPosition.z }));
      wantedPosition.y = Math.min(wantedPosition.y, ceilingMetres - settings.belowRoofMetres);
    }
    wantedPosition.lerpVectors(target, wantedPosition, shareInside(target, wantedPosition));
    // Ease towards the wanted spot; the same feel at any frame rate.
    const catchUp = this.hasJustStarted ? 1 : 1 - Math.exp(-settings.followSharpness * secondsPassed);
    this.hasJustStarted = false;
    this.camera.position.lerp(wantedPosition, catchUp);
    this.lookAtPoint.lerp(target, catchUp);
    this.camera.position.lerpVectors(target, this.camera.position, shareInside(target, this.camera.position));
    this.camera.lookAt(this.lookAtPoint);
  }

  private useLens(fieldOfViewDegrees: number): void {
    if (this.camera.fov === fieldOfViewDegrees) return;
    this.camera.fov = fieldOfViewDegrees;
    this.camera.updateProjectionMatrix();
  }
}
