// Draws a chunk's electric poles, overhead cables and parked vehicles.
// Where they stand was decided by the map builder; how they look comes from
// data/config/street-styles.json (vehicles are described there as lists of parts; see vehicleModels.ts).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildingStyles, colourHex, streetStyles } from '../config/worldConfig';
import type { LightSpot } from './buildingMeshes';
import type { ParkedVehicle } from '../schema/mapOutputSchemas';
import { vehiclePartsMaterial, vehicleShape } from './vehicleModels';

const { poles: poleStyle, wires: wireStyle, streetLamps: lampStyle } = streetStyles;

// Shared by every chunk.
const poleGeometry = new THREE.CylinderGeometry(poleStyle.radiusMetres.top, poleStyle.radiusMetres.bottom, 1, poleStyle.sides).translate(0, 0.5, 0);
const poleMaterial = new THREE.MeshLambertMaterial({ color: new THREE.Color(colourHex(poleStyle.colour)) });
const wireMaterial = new THREE.LineBasicMaterial({ color: new THREE.Color(colourHex(wireStyle.colour)) });
export const unitBox = new THREE.BoxGeometry(1, 1, 1);

/** Poles as one instanced mesh; `poles` is the flat [x, z, height, ...] list from the chunk file. */
export function buildPolesMesh(poles: number[]): THREE.InstancedMesh | null {
  const poleCount = poles.length / 3;
  if (poleCount === 0) return null;
  const mesh = new THREE.InstancedMesh(poleGeometry, poleMaterial, poleCount);
  const placement = new THREE.Matrix4();
  for (let pole = 0; pole < poleCount; pole++) {
    placement.makeScale(1, poles[pole * 3 + 2], 1).setPosition(poles[pole * 3], 0, poles[pole * 3 + 1]);
    mesh.setMatrixAt(pole, placement);
  }
  mesh.castShadow = true;
  return mesh;
}

// ---- Street lamps: a head on some of the poles, and the patch of light each throws on the ground ----

const lampHeadGeometry = new THREE.CylinderGeometry(lampStyle.head.widthMetres / 2, lampStyle.head.widthMetres / 2, lampStyle.head.heightMetres, lampStyle.head.sides);
const lampHeadColourOff = new THREE.Color(colourHex(lampStyle.headColour));
const lampHeadColourLit = new THREE.Color(colourHex(lampStyle.lightColour));
// Not lit by the sun or moon: a lamp that is on looks the same at midnight as at dusk.
const lampHeadMaterial = new THREE.MeshBasicMaterial({ color: lampHeadColourOff.clone() });

/** A round picture, bright in the middle and fading to nothing at its edge: the light under a lamp. */
function buildLightPoolPicture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const middle = canvas.width / 2;
  const pen = canvas.getContext('2d')!;
  const fade = pen.createRadialGradient(middle, middle, 0, middle, middle, middle);
  for (const stop of lampStyle.pool.fade) {
    const grey = Math.round(stop.strength * 255);
    fade.addColorStop(stop.at, `rgb(${grey}, ${grey}, ${grey})`);
  }
  pen.fillStyle = fade;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return new THREE.CanvasTexture(canvas);
}
/** Shared by everything that paints light: street lamps, door bulbs, headlights. */
export const lightPoolPicture = buildLightPoolPicture();

// One metre across its radius; each patch of light is stretched to its own reach.
const lightPoolGeometry = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
// Additive: the light is added on top of whatever is on the ground, the way real light brightens a road.
const lightPoolMaterial = new THREE.MeshBasicMaterial({
  map: lightPoolPicture,
  color: new THREE.Color(0x000000),
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  fog: false,
});
const lightPoolColour = new THREE.Color(colourHex(lampStyle.lightColour)).multiplyScalar(lampStyle.pool.brightestShare);

/** Turns every street lamp and door bulb up or down; `litShare` is 0 by day and 1 at night. */
export function lightStreetLamps(litShare: number): void {
  lampHeadMaterial.color.lerpColors(lampHeadColourOff, lampHeadColourLit, litShare);
  lightPoolMaterial.color.copy(lightPoolColour).multiplyScalar(litShare);
  // By day there is nothing to draw, so the graphics card isn't even asked.
  lightPoolMaterial.visible = litShare > 0;
}

/** Lamp heads and their light on the ground, for a chunk's poles (the same flat list as buildPolesMesh). */
export function buildStreetLampsGroup(poles: number[]): THREE.Group | null {
  const lampCount = Math.ceil(poles.length / 3 / lampStyle.onEveryNthPole);
  if (lampCount === 0) return null;
  const heads = new THREE.InstancedMesh(lampHeadGeometry, lampHeadMaterial, lampCount);
  const pools = new THREE.InstancedMesh(lightPoolGeometry, lightPoolMaterial, lampCount);
  const placement = new THREE.Matrix4();
  for (let lamp = 0; lamp < lampCount; lamp++) {
    const pole = lamp * lampStyle.onEveryNthPole * 3;
    heads.setMatrixAt(lamp, placement.makeTranslation(poles[pole], poles[pole + 2] * lampStyle.heightShareOfPole, poles[pole + 1]));
    pools.setMatrixAt(lamp, placement.makeScale(lampStyle.pool.radiusMetres, 1, lampStyle.pool.radiusMetres).setPosition(poles[pole], lampStyle.pool.heightMetres, poles[pole + 1]));
  }
  return new THREE.Group().add(heads, pools);
}

/** The light that bulbs over front doors throw on the ground: weaker and smaller than a street lamp's. */
export function buildDoorBulbLightMesh(spots: LightSpot[]): THREE.InstancedMesh | null {
  if (spots.length === 0) return null;
  const pools = new THREE.InstancedMesh(lightPoolGeometry, lightPoolMaterial, spots.length);
  const placement = new THREE.Matrix4();
  // An instance's colour multiplies the shared material's, which is the street lamp's light.
  const strength = new THREE.Color().setScalar(buildingStyles.nightLights.doorBulbs.strengthShareOfStreetLamp);
  spots.forEach((spot, spotIndex) => {
    pools.setMatrixAt(spotIndex, placement.makeScale(spot.radiusMetres, 1, spot.radiusMetres).setPosition(spot.x, lampStyle.pool.heightMetres, spot.z));
    pools.setColorAt(spotIndex, strength);
  });
  return pools;
}

/**
 * Cables as thin lines that droop in the middle. `wires` is the flat
 * [fromX, fromY, fromZ, toX, toY, toZ, ...] list from the chunk file.
 */
export function buildWiresLines(wires: number[]): THREE.LineSegments | null {
  if (wires.length === 0) return null;
  const positions: number[] = [];
  const steps = wireStyle.pointsPerSpan;
  for (let wire = 0; wire < wires.length; wire += 6) {
    const [fromX, fromY, fromZ, toX, toY, toZ] = wires.slice(wire, wire + 6);
    const droop = wireStyle.sagShareOfSpan * Math.hypot(toX - fromX, toZ - fromZ);
    // A parabola is close enough to how a hanging cable really curves.
    const pointAt = (share: number) => [
      fromX + (toX - fromX) * share,
      fromY + (toY - fromY) * share - 4 * droop * share * (1 - share),
      fromZ + (toZ - fromZ) * share,
    ];
    for (let step = 0; step < steps; step++) positions.push(...pointAt(step / steps), ...pointAt((step + 1) / steps));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return new THREE.LineSegments(geometry, wireMaterial);
}

/**
 * Parked vehicles, all joined into one shape: a chunk's vehicles are then one instruction to the
 * graphics card, not two per model (which was most of what a chunk asked it to draw).
 */
export function buildParkedVehiclesGroup(vehicles: ParkedVehicle[]): THREE.Group | null {
  if (vehicles.length === 0) return null;
  const placement = new THREE.Matrix4();
  const turn = new THREE.Matrix4();
  const paint = new THREE.Color();
  const placedParts: THREE.BufferGeometry[] = [];

  for (const vehicle of vehicles) {
    const shape = vehicleShape(vehicle.type);
    // Compass heading (0 = north = -z) to a turn about y: the model's front (+x) must end up pointing that way.
    turn.makeRotationY(THREE.MathUtils.degToRad(90 - vehicle.headingDegrees));
    // On the road's surface, not the ground under it, or the tyres would sink in.
    placement.makeTranslation(vehicle.x, streetStyles.surfaceHeightsMetres.road, vehicle.z).multiply(turn);
    if (shape.otherParts) placedParts.push(shape.otherParts.clone().applyMatrix4(placement));
    if (shape.paintedParts) {
      const painted = shape.paintedParts.clone().applyMatrix4(placement);
      // The painted parts are white in the shared model; here they take this vehicle's own colour.
      paint.set(colourHex(vehicle.colour));
      const colours = painted.getAttribute('color');
      for (let corner = 0; corner < colours.count; corner++) colours.setXYZ(corner, paint.r, paint.g, paint.b);
      placedParts.push(painted);
    }
  }

  const mesh = new THREE.Mesh(mergeGeometries(placedParts), vehiclePartsMaterial);
  for (const part of placedParts) part.dispose();
  mesh.castShadow = true;
  return new THREE.Group().add(mesh);
}
