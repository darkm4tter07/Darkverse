// What the driver sees of their own vehicle, looking through their eyes: dashboard, wheel or handlebar, dials,
// mirrors, windscreen frame. Only ever built for the vehicle the player drives. How each looks: data/config/cockpits.json.

import * as THREE from 'three';
import { cockpits, streetStyles } from '../config/worldConfig';
import type { CockpitStyle } from '../schema/cockpitSchema';
import { joinedCockpitParts, outlineShape } from './cockpitShapes';
import { buildDial, type Dial, type DrivingNumbers } from './dials';
import { plainMirrorMaterial, reflectingMaterial } from './rearView';
import type { SurfaceMaterial } from './surfaces';
import { stretchOf, steeringPartOf, vehiclePartsMaterial } from './vehicleModels';

const radians = THREE.MathUtils.degToRad;
type Fittings = Pick<CockpitStyle, 'parts' | 'dials' | 'mirrors'>;

export function cockpitStyleOf(type: string): CockpitStyle {
  const style = cockpits.cockpits[type] ?? cockpits.cockpits[streetStyles.vehicles[type].body ?? ''];
  if (!style) throw new Error(`cockpits.json has no cockpit for "${type}" or the body it borrows`);
  return style;
}

/** The turn that makes something drawn flat, facing +z, face the driver. */
const facingDriver = (leanDegrees = 0, turnDegrees = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2 - radians(turnDegrees), radians(leanDegrees), 'ZYX'));

/** The glass of a mirror, with the part of the rear view it shows laid on it. */
function mirrorGeometry([width, height]: [number, number], roundMetres: number, [fromLeft, toRight]: [number, number]): THREE.BufferGeometry {
  const [right, top] = [width / 2, height / 2];
  const geometry = new THREE.ShapeGeometry(outlineShape([[-right, -top], [right, -top], [right, top], [-right, top]], roundMetres), cockpits.drawing.cornerSteps);
  const corners = geometry.getAttribute('position');
  const picture = geometry.getAttribute('uv');
  // The picture is taken looking back, so its right is the driver's left.
  for (let corner = 0; corner < corners.count; corner++) picture.setXY(corner, 1 - THREE.MathUtils.lerp(fromLeft, toRight, corners.getX(corner) / width + 0.5), corners.getY(corner) / height + 0.5);
  return geometry;
}

export class Cockpit {
  readonly group = new THREE.Group();
  readonly style: CockpitStyle;
  private readonly dials: Dial[] = [];
  private readonly mirrors: THREE.Mesh[] = [];
  /** The wheel or handlebar, about whose middle everything on it turns. */
  private readonly steering = new THREE.Group();
  /** From how a wheel leans to the vehicle, and the axis it turns about once leaned. */
  private readonly steeringLean = new THREE.Quaternion();
  private readonly isWheel: boolean = false;
  private steeredRadians = 0;

  constructor(type: string, paint: SurfaceMaterial) {
    this.style = cockpitStyleOf(type);
    const [alongStretch, upStretch, acrossStretch] = stretchOf(type);
    this.addFittings(this.group, this.style, paint, new THREE.Vector3(alongStretch, upStretch, acrossStretch), upStretch);
    const { steering } = this.style;
    if (steering) {
      const heldPart = steeringPartOf(type);
      this.isWheel = heldPart.shape === 'ring';
      this.steeringLean.setFromAxisAngle(new THREE.Vector3(0, 0, 1), radians(this.isWheel ? (heldPart.tiltDegrees ?? 0) : steering.leanDegrees));
      this.steering.position.set(...heldPart.offset);
      // Not stretched: a wheel must stay round when it turns.
      this.addFittings(this.steering, steering, paint, new THREE.Vector3().setScalar(upStretch), upStretch);
      this.group.add(this.steering);
    }
    this.group.traverse((part) => {
      part.receiveShadow = true;
    });
    this.steerTo(0);
  }

  private addFittings(onto: THREE.Object3D, { parts, dials = [], mirrors = [] }: Fittings, paint: SurfaceMaterial, stretch: THREE.Vector3, sizeStretch: number): void {
    const isPainted = (part: Fittings['parts'][number]) => part.colour === 'body';
    for (const [pieces, material] of [[parts.filter(isPainted), paint], [parts.filter((part) => !isPainted(part)), vehiclePartsMaterial]] as const) {
      const geometry = joinedCockpitParts(pieces);
      if (geometry) onto.add(new THREE.Mesh(geometry.scale(stretch.x, stretch.y, stretch.z), material));
    }
    for (const { face, size, middle, leanDegrees } of dials) {
      const dial = buildDial(face, [size[0] * sizeStretch, size[1] * sizeStretch]);
      const holder = new THREE.Group();
      holder.position.set(...middle).multiply(stretch);
      holder.quaternion.copy(facingDriver(leanDegrees));
      holder.add(dial.object);
      onto.add(holder);
      this.dials.push(dial);
    }
    for (const { size, roundMetres, shows, middle, leanDegrees, turnDegrees } of mirrors) {
      const mirror = new THREE.Mesh(mirrorGeometry(size, roundMetres, shows).scale(sizeStretch, sizeStretch, 1), plainMirrorMaterial);
      mirror.position.set(...middle).multiply(stretch);
      mirror.quaternion.copy(facingDriver(leanDegrees, turnDegrees));
      onto.add(mirror);
      this.mirrors.push(mirror);
    }
  }

  get hasMirrors(): boolean {
    return this.mirrors.length > 0;
  }

  /** Turns the wheel or handlebar for front wheels turned this far; positive = to the right. */
  steerTo(steerDegrees: number): void {
    const { steering } = this.style;
    if (!steering) return;
    this.steeredRadians = radians(THREE.MathUtils.clamp(steerDegrees * steering.turnsTimes, -steering.mostTurnDegrees, steering.mostTurnDegrees));
    this.steering.quaternion.copy(this.turnOfSteering());
    // A handlebar stands upright on its leaning column; a steering wheel itself leans.
    if (this.isWheel) this.steering.quaternion.multiply(this.steeringLean);
  }

  /** How far what is held has turned from straight ahead, as the vehicle sees it. */
  private turnOfSteering(): THREE.Quaternion {
    // Turning right, the top of a wheel goes to the right (+z), and so does the front (+x) of a handlebar.
    const turn = this.isWheel ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.steeredRadians) : new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -this.steeredRadians);
    return this.steeringLean.clone().multiply(turn).multiply(this.steeringLean.clone().invert());
  }

  /** Carries a hand's place along with what it holds. */
  carryHand(spot: THREE.Vector3, thumbTowards: THREE.Vector3): void {
    const turn = this.turnOfSteering();
    spot.sub(this.steering.position).applyQuaternion(turn).add(this.steering.position);
    thumbTowards.applyQuaternion(turn);
  }

  showNumbers(numbers: DrivingNumbers, secondsPassed: number, mirrorsReflect: boolean): void {
    for (const dial of this.dials) dial.show(numbers, secondsPassed);
    for (const mirror of this.mirrors) mirror.material = mirrorsReflect ? reflectingMaterial : plainMirrorMaterial;
  }
}
