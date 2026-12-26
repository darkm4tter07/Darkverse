// Arms that reach for something and hold it: a handlebar, a steering wheel, the handle of a thela.
// Worked out backwards from the thing held: the hand is put round it first, then the elbow is bent so
// that the arm gets there from the shoulder. If the arms are too short, the back leans forward.
// The numbers are in data/config/character.json → figure → hands and figure → poses.

import * as THREE from 'three';
import { character } from '../config/worldConfig';
import { heldSpot, outwardOf, SIDES, type Side } from './hands';
import type { PersonBody } from './peopleDrawing';

const { reach } = character.figure.hands;

/** Where one hand holds on, measured from the person's feet; they face -z. */
export interface Hold {
  spot: THREE.Vector3;
  /** Which way along the bar the thumb is. */
  thumbTowards: THREE.Vector3;
}
export type Holds = Record<Side, Hold>;

const ACROSS = new THREE.Vector3(1, 0, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const DOWN = new THREE.Vector3(0, -1, 0);

/** The turn that takes a limb hanging along `restDirection` to `direction`, folding about `hinge` (across the body, for an arm at rest). */
function limbTurn(restDirection: THREE.Vector3, direction: THREE.Vector3, hinge: THREE.Vector3): THREE.Quaternion {
  const standingAlong = (along: THREE.Vector3, across: THREE.Vector3) => {
    const up = along.clone().normalize().negate();
    const side = across.clone().addScaledVector(up, -across.dot(up)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, side.clone().cross(up)));
  };
  return standingAlong(direction, hinge).multiply(standingAlong(restDirection, ACROSS).invert());
}

/** `direction` with whatever of it runs along `axis` taken out. */
const squareTo = (direction: THREE.Vector3, axis: THREE.Vector3) => direction.clone().addScaledVector(axis, -direction.dot(axis)).normalize();

/** One arm, from the shoulder to the bar. Everything is measured in the upper body, which may be leaning. Returns by how much the arm is too short, or 0. */
function reachWith(side: Side, body: PersonBody, hold: Hold, elbowsOut: number): number {
  const { joints } = body;
  const [upper, fore, hand] = side === 'left' ? [joints.armLeft, joints.foreLeft, joints.handLeft] : [joints.armRight, joints.foreRight, joints.handRight];
  const shoulder = upper.position;
  const [upperLength, foreLength] = [fore.position.length(), hand.position.length()];
  const barFromWrist = heldSpot(body.outfit, side);
  const thumbTowards = hold.thumbTowards.clone().normalize();
  const elbowTowards = new THREE.Vector3(outwardOf(side) * elbowsOut, -1, 0).normalize();

  // How the hand lies depends on where the forearm comes from, and that on where the hand is: a few rounds settle it.
  const foreDirection = hold.spot.clone().sub(shoulder).normalize();
  const upperDirection = new THREE.Vector3();
  const handTurn = new THREE.Quaternion();
  let tooShortBy = 0;
  for (let round = 0; round < reach.rounds; round++) {
    // The hand goes on in line with the forearm, but the bar must lie straight across the palm.
    const fingers = squareTo(foreDirection, thumbTowards);
    const atRest = new THREE.Matrix4().makeBasis(FORWARD, DOWN, FORWARD.clone().cross(DOWN));
    const holding = new THREE.Matrix4().makeBasis(thumbTowards, fingers, thumbTowards.clone().cross(fingers));
    handTurn.setFromRotationMatrix(holding.multiply(atRest.invert()));

    const toWrist = hold.spot.clone().sub(barFromWrist.clone().applyQuaternion(handTurn)).sub(shoulder);
    const longest = (upperLength + foreLength) * reach.straightestShare;
    tooShortBy = Math.max(0, toWrist.length() - longest);
    const distance = Math.min(toWrist.length(), longest);
    toWrist.normalize();
    // Shoulder, elbow and wrist make a triangle whose sides are known.
    const elbowAlong = (upperLength ** 2 - foreLength ** 2 + distance ** 2) / (2 * distance);
    const elbowAside = Math.sqrt(Math.max(0, upperLength ** 2 - elbowAlong ** 2));
    const elbow = toWrist.clone().multiplyScalar(elbowAlong).addScaledVector(squareTo(elbowTowards, toWrist), elbowAside);
    upperDirection.copy(elbow).normalize();
    foreDirection.copy(toWrist).multiplyScalar(distance).sub(elbow).normalize();
  }

  const hinge = upperDirection.clone().cross(foreDirection).normalize();
  const upperTurn = limbTurn(fore.position, upperDirection, hinge);
  const foreTurn = limbTurn(hand.position, foreDirection, hinge);
  // Turning the hand over happens along the whole forearm, not at the wrist alone.
  const thumbNow = squareTo(FORWARD.clone().applyQuaternion(foreTurn), foreDirection);
  const thumbWanted = squareTo(thumbTowards, foreDirection);
  const turnOver = Math.atan2(thumbNow.clone().cross(thumbWanted).dot(foreDirection), thumbNow.dot(thumbWanted));
  foreTurn.premultiply(new THREE.Quaternion().setFromAxisAngle(foreDirection, turnOver * reach.forearmShareOfTurn));

  upper.quaternion.copy(upperTurn);
  fore.quaternion.copy(upperTurn.invert().multiply(foreTurn));
  hand.quaternion.copy(foreTurn.invert().multiply(handTurn));
  return tooShortBy;
}

/** Puts both hands round what they hold, and leans the back forward by `leanRadians`, or by more if the arms need it. */
export function holdOn(body: PersonBody, holds: Holds, { leanRadians, elbowsOut }: { leanRadians: number; elbowsOut: number }): void {
  const { spine, head } = body.joints;
  body.updateMatrix();
  const intoBody = body.matrix.clone().invert();
  for (let lean = leanRadians; ; lean += reach.leanStepRadians) {
    spine.rotation.set(-lean, 0, 0);
    // They keep looking ahead, not down.
    head.rotation.set(lean, 0, 0);
    spine.updateMatrix();
    const intoSpine = new THREE.Matrix4().copy(spine.matrix).setPosition(spine.position.clone().add(body.joints.hips.position)).invert().multiply(intoBody);
    const tooShortBy = SIDES.map((side) => {
      const { spot, thumbTowards } = holds[side];
      return reachWith(side, body, { spot: spot.clone().applyMatrix4(intoSpine), thumbTowards: thumbTowards.clone().transformDirection(intoSpine) }, elbowsOut);
    });
    if (Math.max(...tooShortBy) === 0 || lean >= reach.mostLeanRadians) return;
  }
}
