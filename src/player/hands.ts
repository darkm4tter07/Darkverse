// Hands that can hold something. The people model (public/models/people.glb) ends at the forearm: its
// hands have no joints of their own. When the model is loaded, this gives every hand a wrist to turn at,
// and works out a second shape for it, closed round a bar. A person's `handsClosed` goes from one to the other.
// Where the finger joints are comes from data/config/character.json → figure → hands.

import * as THREE from 'three';
import { character } from '../config/worldConfig';
import { BONES } from './peopleParts';

const { hands } = character.figure;

export type Side = 'left' | 'right';
export const SIDES: Side[] = ['left', 'right'];
/** Which way is away from the body: people face -z, so their left hand is at -x. */
export const outwardOf = (side: Side) => (side === 'left' ? -1 : 1);

function sizeOf(outfit: string) {
  const size = hands.sizes[outfit];
  if (!size) throw new Error(`character.json → figure → hands → sizes has nothing for the outfit "${outfit}"`);
  return size;
}

/** Where the wrist is in the model, measured from the feet like the other joints. */
export function wristSpot(outfit: string, side: Side): THREE.Vector3 {
  const [out, up, back] = sizeOf(outfit).wrist;
  return new THREE.Vector3(out * outwardOf(side), up, back);
}

/** The middle of the bar a closed hand is holding, measured from the wrist. */
export function heldSpot(outfit: string, side: Side): THREE.Vector3 {
  const { scale } = sizeOf(outfit);
  const [out, up, back] = hands.barFromWrist;
  return new THREE.Vector3(out * outwardOf(side), up, back).multiplyScalar(scale);
}

const smooth = (from: number, to: number, value: number) => THREE.MathUtils.smoothstep(value, from, to);

/** One point of a hand, in a man's hand size and measured from the wrist: `out` from the body, `up`, and `back` (the thumb is in front). */
interface HandPoint {
  out: number;
  up: number;
  back: number;
}

/**
 * Bends the fingers towards the palm by `degrees` at the knuckle, the middle joint and the last joint.
 * Returns the turn of the surface there, in radians.
 */
function bendFingers(point: HandPoint, degrees: number[]): number {
  const { up: restUp, back } = point;
  const isThumb = back < hands.thumb.inFrontOf && restUp > hands.thumb.above && point.out < hands.thumb.insideOf;
  if (isThumb) return 0;
  // The little finger is shorter than the others, so its joints are higher up.
  const littleFinger = smooth(hands.littleFinger.from, hands.littleFinger.to, back);
  let turned = 0;
  // From the fingertip inwards: bending the knuckle then carries the bent finger with it.
  for (let joint = hands.fingerJoints.length - 1; joint >= 0; joint--) {
    const { out: jointOut, up, littleFingerRaise } = hands.fingerJoints[joint];
    const jointUp = up + littleFingerRaise * littleFinger;
    const beyond = 1 - smooth(jointUp - hands.jointSoftnessMetres, jointUp + hands.jointSoftnessMetres, restUp);
    const turn = THREE.MathUtils.degToRad(degrees[joint]) * beyond;
    if (turn === 0) continue;
    const [fromOut, fromUp] = [point.out - jointOut, point.up - jointUp];
    // Fingers hang down (-up); bending carries their tips inwards (-out).
    point.out = jointOut + fromOut * Math.cos(turn) + fromUp * Math.sin(turn);
    point.up = jointUp - fromOut * Math.sin(turn) + fromUp * Math.cos(turn);
    turned += turn;
  }
  return turned;
}

/** Turns a direction the way bendFingers turned the surface it stands on. */
function turnNormal(normal: THREE.Vector3, outward: number, radians: number): void {
  const [out, up] = [normal.x * outward, normal.y];
  normal.x = (out * Math.cos(radians) + up * Math.sin(radians)) * outward;
  normal.y = -out * Math.sin(radians) + up * Math.cos(radians);
}

/** Gives the hands of one shape a wrist, puts right the fingers that were modelled bent backwards, and adds the closed shape. */
export function addHands(geometry: THREE.BufferGeometry, outfit: string): void {
  const { scale } = sizeOf(outfit);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  const newList = (size: number) => new THREE.BufferAttribute(new Float32Array(position.count * size), size);
  const [open, openNormal, closed, closedNormal, bones, weights] = [newList(3), newList(3), newList(3), newList(3), newList(4), newList(4)];
  const spot = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const slots = [0, 1, 2, 3];

  for (let corner = 0; corner < position.count; corner++) {
    spot.fromBufferAttribute(position, corner);
    facing.fromBufferAttribute(normal, corner);
    const boneOf = slots.map((slot) => skinIndex.getComponent(corner, slot));
    const weightOf = slots.map((slot) => skinWeight.getComponent(corner, slot));

    const side = SIDES.find((each) => boneOf.some((bone, slot) => bone === BONES.indexOf(each === 'left' ? 'foreLeft' : 'foreRight') && weightOf[slot] > 0));
    const setBoth = (spots: THREE.BufferAttribute, normals: THREE.BufferAttribute) => {
      spots.setXYZ(corner, spot.x, spot.y, spot.z);
      normals.setXYZ(corner, facing.x, facing.y, facing.z);
    };
    if (side) {
      const outward = outwardOf(side);
      const wrist = wristSpot(outfit, side);
      const point: HandPoint = { out: ((spot.x - wrist.x) * outward) / scale, up: (spot.y - wrist.y) / scale, back: (spot.z - wrist.z) / scale };
      const putBack = () => spot.set(wrist.x + point.out * outward * scale, wrist.y + point.up * scale, wrist.z + point.back * scale);

      const foreSlot = boneOf.indexOf(BONES.indexOf(side === 'left' ? 'foreLeft' : 'foreRight'));
      const handShare = 1 - smooth(-hands.wristSoftnessMetres, hands.wristSoftnessMetres, point.up);
      if (handShare > 0) {
        // Corners down here hang on the forearm alone, so there is always a slot left for the hand.
        const freeSlot = slots.find((slot) => slot !== foreSlot && weightOf[slot] === 0);
        if (freeSlot === undefined) throw new Error(`The people model has a corner at the wrist of "${outfit}" that hangs on four bones already`);
        boneOf[freeSlot] = BONES.indexOf(side === 'left' ? 'handLeft' : 'handRight');
        weightOf[freeSlot] = weightOf[foreSlot] * handShare;
        weightOf[foreSlot] *= 1 - handShare;
      }

      if (side === 'right') {
        turnNormal(facing, outward, bendFingers(point, hands.rightHandModelledBack.bendDegrees));
        putBack();
      }
      setBoth(open, openNormal);
      turnNormal(facing, outward, bendFingers(point, hands.closedDegrees));
      putBack();
    } else setBoth(open, openNormal);
    setBoth(closed, closedNormal);
    bones.setXYZW(corner, boneOf[0], boneOf[1], boneOf[2], boneOf[3]);
    weights.setXYZW(corner, weightOf[0], weightOf[1], weightOf[2], weightOf[3]);
  }
  geometry.setAttribute('position', open);
  geometry.setAttribute('normal', openNormal);
  geometry.setAttribute('closedPosition', closed);
  geometry.setAttribute('closedNormal', closedNormal);
  geometry.setAttribute('skinIndex', bones);
  geometry.setAttribute('skinWeight', weights);
}
