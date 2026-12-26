// Street View style camera angles, shared by the map view and the walking camera.
// Heading is the compass direction the camera faces (0 = north, 90 = east);
// tilt is 0 looking straight down, 90 looking level. North is -z, east is +x.

import * as THREE from 'three';

/** Where the camera sits relative to what it looks at, for a heading and tilt, one metre away. */
export function offsetForHeadingAndTilt(headingDegrees: number, tiltDegrees: number): THREE.Vector3 {
  const heading = THREE.MathUtils.degToRad(headingDegrees);
  const tilt = THREE.MathUtils.degToRad(tiltDegrees);
  // The camera sits opposite the direction it looks in.
  return new THREE.Vector3(-Math.sin(tilt) * Math.sin(heading), Math.cos(tilt), Math.sin(tilt) * Math.cos(heading));
}

/** The heading and tilt of a camera looking from `from` towards `to`. */
export function headingAndTiltBetween(from: THREE.Vector3, to: THREE.Vector3): { headingDegrees: number; tiltDegrees: number } {
  const lookDirection = to.clone().sub(from).normalize();
  const heading = THREE.MathUtils.radToDeg(Math.atan2(lookDirection.x, -lookDirection.z));
  return { headingDegrees: (heading + 360) % 360, tiltDegrees: THREE.MathUtils.radToDeg(Math.acos(-lookDirection.y)) };
}

/** The flat direction (x, z) a compass heading points in. */
export function directionOfHeading(headingDegrees: number): { x: number; z: number } {
  const heading = THREE.MathUtils.degToRad(headingDegrees);
  return { x: Math.sin(heading), z: -Math.cos(heading) };
}

/** The shortest turn from one compass heading to another, -180 to 180 degrees. */
export function headingDifference(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}
