// Puts a drawn figure where its person or animal is, gliding up and down steps and kerbs instead of jumping.

import * as THREE from 'three';
import { character } from '../config/worldConfig';

// Further than anyone walks in one frame: then it has only just come into view, and stands at its height at once.
const JUST_APPEARED_METRES = 2;

export function placeFigure(group: THREE.Object3D, spot: { x: number; z: number }, footingMetres: number, secondsPassed: number): void {
  const hasJustAppeared = Math.hypot(spot.x - group.position.x, spot.z - group.position.z) > JUST_APPEARED_METRES;
  const mostMetres = hasJustAppeared ? Infinity : character.movement.water.settleMetresPerSecond * secondsPassed;
  group.position.set(spot.x, group.position.y + THREE.MathUtils.clamp(footingMetres - group.position.y, -mostMetres, mostMetres), spot.z);
}
