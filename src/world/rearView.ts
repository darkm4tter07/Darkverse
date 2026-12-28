// What the mirrors of the player's vehicle show: the street behind it, drawn small and only every few frames.
// All its mirrors share the one picture, each showing its own part of it. Numbers: data/config/cockpits.json → mirrors.

import * as THREE from 'three';
import { cockpits, colourHex } from '../config/worldConfig';
import { seesBehindHouses } from './behindHouses';

const { mirrors } = cockpits;
const [pixelsWide, pixelsHigh] = mirrors.pixels;
const seen = new THREE.WebGLRenderTarget(pixelsWide, pixelsHigh, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
const camera = new THREE.PerspectiveCamera(mirrors.fieldOfViewDegrees, pixelsWide / pixelsHigh, 0.1, mirrors.seesMetres);
seesBehindHouses(camera);

/** A mirror that shows the street behind. */
export const reflectingMaterial = new THREE.MeshBasicMaterial({ map: seen.texture, color: new THREE.Color().setScalar(mirrors.tintShare), fog: false });
/** A mirror where the Graphics level has no reflections. */
export const plainMirrorMaterial = new THREE.MeshLambertMaterial({ color: new THREE.Color(colourHex(mirrors.plainColour)) });

let framesUntilDrawn = 0;

/** Draws the street behind `vehicle`. Call after the frame itself: the shadows must be drawn with the vehicle in its place first. */
export function drawRearView(renderer: THREE.WebGLRenderer, scene: THREE.Scene, vehicle: THREE.Object3D, vehicleLengthMetres: number): void {
  if (framesUntilDrawn-- > 0) return;
  framesUntilDrawn = mirrors.everyFrames - 1;
  camera.position.set(-vehicleLengthMetres / 2 - mirrors.behindVehicleMetres, mirrors.upMetres, 0).applyMatrix4(vehicle.matrixWorld);
  // Cameras look along -z and the vehicle's front is +x, so looking back is a quarter turn to the left.
  camera.quaternion.setFromRotationMatrix(vehicle.matrixWorld).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(mirrors.tiltDegrees - 90), Math.PI / 2, 0, 'YXZ')));
  camera.updateMatrixWorld();
  vehicle.visible = false;
  renderer.setRenderTarget(seen);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  vehicle.visible = true;
}
