// The third-person chase camera: close behind the player, turned by dragging, zoomed by
// scrolling, and swinging back behind the player while they walk. When a building stands
// between it and the player, it moves in close enough to see past it.
// Settings come from data/config/character.json → camera.

import * as THREE from 'three';
import { buildingStyles, character, driving } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { buildingHeight } from '../world/buildingMeshes';
import { offsetForHeadingAndTilt } from '../world/viewAngles';
import type { CameraChanges } from './playerInput';

const settings = character.camera;

/** What changes between following on foot and following a vehicle. */
interface CameraProfile {
  distanceMetres: number;
  tiltDegrees: number;
  lookAtHeightMetres: number;
  swingBehindDegreesPerSecond: number;
  /** The size of the vehicle it follows; left out on foot. */
  vehicle?: { lengthMetres: number; heightMetres: number };
}
const ON_FOOT: CameraProfile = character.camera;
const IN_VEHICLE: CameraProfile = driving.camera;

/** The shortest turn from one compass heading to another, -180 to 180 degrees. */
function headingDifference(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

/**
 * How far along a sight line the first building wall is, or null if nothing is in the way.
 * Worked out from the buildings' ground outlines and heights, not from their drawn shapes:
 * testing every drawn triangle each frame was the slowest thing the game did on a phone.
 * Balconies and stair rooms are ignored, so the camera can pass through those.
 */
function metresToFirstWall(from: THREE.Vector3, direction: THREE.Vector3, reachMetres: number, buildingsByChunk: Building[][], groundMetres: number): number | null {
  let nearestMetres: number | null = null;
  for (const buildings of buildingsByChunk) {
    for (const building of buildings) {
      // The land is as good as level over the few metres the camera reaches.
      const wallTopMetres = groundMetres + buildingHeight(building) + buildingStyles.rooftop.parapetHeightMetres;
      const footprint = building.footprint;
      for (let corner = 0; corner < footprint.length; corner += 2) {
        const startX = footprint[corner];
        const startZ = footprint[corner + 1];
        const wallX = footprint[(corner + 2) % footprint.length] - startX;
        const wallZ = footprint[(corner + 3) % footprint.length] - startZ;
        // Seen from above, the sight line and the wall are two lines on the ground: find where they cross.
        const facing = direction.x * wallZ - direction.z * wallX;
        if (facing === 0) continue;
        const alongSight = ((startX - from.x) * wallZ - (startZ - from.z) * wallX) / facing;
        const alongWall = ((startX - from.x) * direction.z - (startZ - from.z) * direction.x) / facing;
        if (alongSight <= 0 || alongSight > reachMetres || alongWall < 0 || alongWall > 1) continue;
        // Over the top of the wall is not blocked.
        if (from.y + direction.y * alongSight > wallTopMetres) continue;
        if (nearestMetres === null || alongSight < nearestMetres) nearestMetres = alongSight;
      }
    }
  }
  return nearestMetres;
}

export class FollowCamera {
  headingDegrees: number;
  private profile: CameraProfile = ON_FOOT;
  private tiltDegrees = settings.tiltDegrees;
  private distanceMetres = settings.distanceMetres;
  private secondsSinceDragged = Infinity;
  private readonly lookAtPoint = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    startHeadingDegrees: number,
  ) {
    this.headingDegrees = startHeadingDegrees;
  }

  applyChanges(changes: CameraChanges): void {
    if (changes.turnDegrees !== 0 || changes.tiltDegrees !== 0) this.secondsSinceDragged = 0;
    this.headingDegrees = (this.headingDegrees + changes.turnDegrees + 360) % 360;
    this.tiltDegrees = THREE.MathUtils.clamp(this.tiltDegrees + changes.tiltDegrees, settings.tiltRangeDegrees.min, settings.tiltRangeDegrees.max);
    this.distanceMetres = THREE.MathUtils.clamp(this.distanceMetres * changes.zoomFactor, settings.minDistanceMetres, settings.maxDistanceMetres);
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
  goBehindTheVehicle(vehicleHeadingDegrees: number, vehicleLengthMetres: number, vehicleHeightMetres: number): void {
    // At the usual distance the camera would be inside a bus.
    this.useProfile({ ...IN_VEHICLE, distanceMetres: Math.max(IN_VEHICLE.distanceMetres, vehicleLengthMetres * driving.camera.timesItsLength), vehicle: { lengthMetres: vehicleLengthMetres, heightMetres: vehicleHeightMetres } }, vehicleHeadingDegrees);
  }

  private useProfile(profile: CameraProfile, headingDegrees: number): void {
    this.profile = profile;
    this.headingDegrees = headingDegrees;
    this.tiltDegrees = profile.tiltDegrees;
    this.distanceMetres = profile.distanceMetres;
    this.secondsSinceDragged = Infinity;
  }

  /** Jumps straight to the player, e.g. when walking starts, instead of gliding there. */
  snapTo(playerFeet: THREE.Vector3, blockers: Building[][]): void {
    this.update(Infinity, playerFeet, null, blockers);
  }

  /** `walkingHeadingDegrees` is the way the player is walking, or null when standing still. */
  update(secondsPassed: number, playerFeet: THREE.Vector3, walkingHeadingDegrees: number | null, blockers: Building[][]): void {
    this.secondsSinceDragged += secondsPassed;
    // Like a chase camera: while walking, drift back behind the player, unless they just looked around.
    if (walkingHeadingDegrees !== null && this.secondsSinceDragged > settings.swingBehindAfterSeconds && Number.isFinite(secondsPassed)) {
      const turnNeeded = headingDifference(this.headingDegrees, walkingHeadingDegrees);
      const turnAllowed = this.profile.swingBehindDegreesPerSecond * secondsPassed;
      this.headingDegrees = (this.headingDegrees + THREE.MathUtils.clamp(turnNeeded, -turnAllowed, turnAllowed) + 360) % 360;
    }

    const target = playerFeet.clone().setY(playerFeet.y + this.profile.lookAtHeightMetres);
    const awayFromPlayer = offsetForHeadingAndTilt(this.headingDegrees, this.tiltDegrees);

    // Anything solid between the player and where the camera wants to be? Then come closer.
    let distance = this.distanceMetres;
    const wallMetres = metresToFirstWall(target, awayFromPlayer, distance, blockers, playerFeet.y);
    if (wallMetres !== null) distance = Math.max(settings.minDistanceMetres * 0.5, wallMetres - settings.closestToWallMetres);

    const wantedPosition = target.clone().addScaledVector(awayFromPlayer, distance);
    // With a wall close behind, the camera would end up inside a truck: then it looks over the roof.
    const { vehicle } = this.profile;
    if (vehicle && distance < vehicle.lengthMetres / 2 + settings.closestToWallMetres) wantedPosition.y = Math.max(wantedPosition.y, playerFeet.y + vehicle.heightMetres + settings.closestToWallMetres);
    // Ease towards the wanted spot; the same feel at any frame rate.
    const catchUp = 1 - Math.exp(-settings.followSharpness * secondsPassed);
    this.camera.position.lerp(wantedPosition, catchUp);
    this.lookAtPoint.lerp(target, catchUp);
    this.camera.lookAt(this.lookAtPoint);
  }
}
