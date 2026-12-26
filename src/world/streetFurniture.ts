// Draws a chunk's electric poles, overhead cables and parked vehicles.
// Where they stand was decided by the map builder; how they look comes from
// data/config/street-styles.json (vehicles are described there as lists of parts; see vehicleModels.ts).

import { keepOnlyOnTheCard } from './cardMemory';
import { drawPieces } from './nearOnly';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildingStyles, colourHex, streetStyles } from '../config/worldConfig';
import type { LightSpot } from './buildingMeshes';
import type { ParkedVehicle } from '../schema/mapOutputSchemas';
import { groundTiltUnder, type GroundHeight } from './raisedGround';
import { parkedVehiclesMaterial, vehicleGlassMaterial, vehicleShape, vehicleTurnOnGround } from './vehicleModels';
import { instanceSurfacesByColour, surfaceMaterial } from './surfaces';

const { poles: poleStyle, wires: wireStyle, streetLamps: lampStyle } = streetStyles;

// Shared by every chunk.
const poleGeometry = new THREE.CylinderGeometry(poleStyle.radiusMetres.top, poleStyle.radiusMetres.bottom, 1, poleStyle.sides).translate(0, 0.5, 0);
const poleMaterial = surfaceMaterial('concrete', { color: new THREE.Color(colourHex(poleStyle.colour)) });
const wireMaterial = new THREE.LineBasicMaterial({ color: new THREE.Color(colourHex(wireStyle.colour)) });
export const unitBox = new THREE.BoxGeometry(1, 1, 1);

/** Poles as one instanced mesh; `poles` is the flat [x, z, height, ...] list from the chunk file. */
export function buildPolesMesh(poles: number[], groundHeightAt: GroundHeight): THREE.InstancedMesh | null {
  const poleCount = poles.length / 3;
  if (poleCount === 0) return null;
  const mesh = new THREE.InstancedMesh(poleGeometry, poleMaterial, poleCount);
  const placement = new THREE.Matrix4();
  for (let pole = 0; pole < poleCount; pole++) {
    placement.makeScale(1, poles[pole * 3 + 2], 1).setPosition(poles[pole * 3], groundHeightAt(poles[pole * 3], poles[pole * 3 + 1]), poles[pole * 3 + 1]);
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
/** Light added on top of what is there. Its alpha is left alone: there the picture keeps how much of a mirror a wet road is. */
export const addsLight = { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;
const lightPoolMaterial = new THREE.MeshBasicMaterial({
  map: lightPoolPicture,
  color: new THREE.Color(0x000000),
  ...addsLight,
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
export function buildStreetLampsGroup(poles: number[], groundHeightAt: GroundHeight): THREE.Group | null {
  const lampCount = Math.ceil(poles.length / 3 / lampStyle.onEveryNthPole);
  if (lampCount === 0) return null;
  const heads = new THREE.InstancedMesh(lampHeadGeometry, lampHeadMaterial, lampCount);
  const pools = new THREE.InstancedMesh(lightPoolGeometry, lightPoolMaterial, lampCount);
  const placement = new THREE.Matrix4();
  for (let lamp = 0; lamp < lampCount; lamp++) {
    const pole = lamp * lampStyle.onEveryNthPole * 3;
    const groundHeight = groundHeightAt(poles[pole], poles[pole + 1]);
    heads.setMatrixAt(lamp, placement.makeTranslation(poles[pole], groundHeight + poles[pole + 2] * lampStyle.heightShareOfPole, poles[pole + 1]));
    pools.setMatrixAt(lamp, placement.makeScale(lampStyle.pool.radiusMetres, 1, lampStyle.pool.radiusMetres).setPosition(poles[pole], groundHeight + lampStyle.pool.heightMetres, poles[pole + 1]));
  }
  return new THREE.Group().add(heads, pools);
}

/** The light that bulbs over front doors throw on the ground: weaker and smaller than a street lamp's. */
export function buildDoorBulbLightMesh(spots: LightSpot[], groundHeightAt: GroundHeight): THREE.InstancedMesh | null {
  if (spots.length === 0) return null;
  const pools = new THREE.InstancedMesh(lightPoolGeometry, lightPoolMaterial, spots.length);
  const placement = new THREE.Matrix4();
  // An instance's colour multiplies the shared material's, which is the street lamp's light.
  const strength = new THREE.Color().setScalar(buildingStyles.nightLights.doorBulbs.strengthShareOfStreetLamp);
  spots.forEach((spot, spotIndex) => {
    pools.setMatrixAt(spotIndex, placement.makeScale(spot.radiusMetres, 1, spot.radiusMetres).setPosition(spot.x, groundHeightAt(spot.x, spot.z) + lampStyle.pool.heightMetres, spot.z));
    pools.setColorAt(spotIndex, strength);
  });
  return pools;
}

/**
 * Cables as thin lines that droop in the middle. `wires` is the flat
 * [fromX, fromY, fromZ, toX, toY, toZ, ...] list from the chunk file; its heights are measured from the ground at each end.
 */
export function buildWiresLines(wires: number[], groundHeightAt: GroundHeight): THREE.LineSegments | null {
  if (wires.length === 0) return null;
  const positions: number[] = [];
  const steps = wireStyle.pointsPerSpan;
  for (let wire = 0; wire < wires.length; wire += 6) {
    const [fromX, fromAboveGround, fromZ, toX, toAboveGround, toZ] = wires.slice(wire, wire + 6);
    const fromY = fromAboveGround + groundHeightAt(fromX, fromZ);
    const toY = toAboveGround + groundHeightAt(toX, toZ);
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

/** Where one parked vehicle stands, and which corners of the joined shapes are its own. */
export interface ParkedSpot {
  type: string;
  x: number;
  y: number;
  z: number;
  headingDegrees: number;
  colour: THREE.Color;
  lengthMetres: number;
  parts: [number, number];
  glass: [number, number];
}
export interface ParkedVehicles {
  group: THREE.Group;
  spots: ParkedSpot[];
  /** The others are left out: far away a stand-in is drawn for them (standIns.ts). */
  drawOnly(isNear: (spot: ParkedSpot) => boolean): void;
}

/**
 * Parked vehicles, all joined into one shape: a chunk's vehicles are then one instruction to the
 * graphics card, not two per model (which was most of what a chunk asked it to draw).
 */
export function buildParkedVehicles(vehicles: ParkedVehicle[], groundHeightAt: GroundHeight): ParkedVehicles | null {
  if (vehicles.length === 0) return null;
  const turn = new THREE.Matrix4();
  const spots: ParkedSpot[] = [];
  const placements: THREE.Matrix4[] = [];
  let [partCorners, glassCorners] = [0, 0];

  for (const vehicle of vehicles) {
    const shape = vehicleShape(vehicle.type);
    // Turned to its heading, and tipped to lie along the ground where it stands on a ramp or bank.
    const model = streetStyles.vehicles[vehicle.type];
    turn.makeRotationFromEuler(vehicleTurnOnGround(vehicle.headingDegrees, groundTiltUnder(groundHeightAt, vehicle.x, vehicle.z, vehicle.headingDegrees, model.lengthMetres, model.widthMetres)));
    // On the road's surface, not the ground under it, or the tyres would sink in.
    const y = groundHeightAt(vehicle.x, vehicle.z) + streetStyles.surfaceHeightsMetres.road;
    placements.push(new THREE.Matrix4().makeTranslation(vehicle.x, y, vehicle.z).multiply(turn));
    const corners = { parts: cornerCountOf(shape.otherParts) + cornerCountOf(shape.paintedParts), glass: cornerCountOf(shape.glassParts) };
    spots.push({ type: vehicle.type, x: vehicle.x, y, z: vehicle.z, headingDegrees: vehicle.headingDegrees, colour: new THREE.Color(colourHex(vehicle.colour)), lengthMetres: model.lengthMetres, parts: [partCorners, corners.parts], glass: [glassCorners, corners.glass] });
    partCorners += corners.parts;
    glassCorners += corners.glass;
  }

  const group = new THREE.Group();
  let joined: JoinedVehicles | null = null;
  let drawnBefore = '';
  return {
    group,
    spots,
    drawOnly(isNear) {
      const near = spots.filter(isNear);
      const drawnNow = near.map((spot) => spots.indexOf(spot)).join();
      if (drawnNow === drawnBefore) return;
      drawnBefore = drawnNow;
      if (near.length === 0) {
        for (const mesh of [joined?.parts, joined?.glass]) mesh?.geometry.dispose();
        group.clear();
        joined = null;
        return;
      }
      if (!joined) {
        joined = joinVehicles(spots, placements);
        group.add(joined.parts);
        if (joined.glass) group.add(joined.glass);
      }
      drawPieces(joined.parts, joined.allParts, near.map((spot) => spot.parts));
      if (joined.glass) drawPieces(joined.glass, joined.allGlass!, near.map((spot) => spot.glass));
    },
  };
}

interface JoinedVehicles {
  parts: THREE.Mesh;
  glass: THREE.Mesh | null;
  allParts: ArrayLike<number>;
  allGlass?: ArrayLike<number>;
}

/** Only made while the player is near: for all streets around together these shapes took 63 MB, and most were never drawn. */
function joinVehicles(spots: ParkedSpot[], placements: THREE.Matrix4[]): JoinedVehicles {
  const placedParts: THREE.BufferGeometry[] = [];
  const placedGlass: THREE.BufferGeometry[] = [];
  spots.forEach((spot, index) => {
    const shape = vehicleShape(spot.type);
    const placement = placements[index];
    if (shape.glassParts) placedGlass.push(shape.glassParts.clone().applyMatrix4(placement));
    if (shape.otherParts) placedParts.push(shape.otherParts.clone().applyMatrix4(placement));
    if (shape.paintedParts) {
      const painted = shape.paintedParts.clone().applyMatrix4(placement);
      // The painted parts are white in the shared model; here they take this vehicle's own colour.
      const colours = painted.getAttribute('color');
      for (let corner = 0; corner < colours.count; corner++) colours.setXYZ(corner, spot.colour.r, spot.colour.g, spot.colour.b);
      placedParts.push(painted);
    }
  });

  const parts = new THREE.Mesh(mergeGeometries(placedParts), parkedVehiclesMaterial);
  parts.castShadow = true;
  parts.receiveShadow = true;
  const glass = placedGlass.length > 0 ? new THREE.Mesh(mergeGeometries(placedGlass), vehicleGlassMaterial) : null;
  for (const part of [...placedParts, ...placedGlass]) part.dispose();

  keepOnlyOnTheCard([parts, glass]);
  return { parts, glass, allParts: parts.geometry.index!.array.slice(), allGlass: glass?.geometry.index!.array.slice() };
}

const cornerCountOf = (geometry: THREE.BufferGeometry | null) => geometry?.index?.count ?? 0;

// ---- Parking sheds: a tin roof on steel posts ----

const shedStyle = streetStyles.sheds;
// A box one metre each way, standing on the ground; each post and roof stretches it to its own size.
const boxOnGround = unitBox.clone().translate(0, 0.5, 0);
const shedMaterial = surfaceMaterial('rust', {});
const shedRoofColours = shedStyle.roofColours.map((colourName) => new THREE.Color(colourHex(colourName)));
const shedPostColour = new THREE.Color(colourHex(shedStyle.postColour));

/** A chunk's sheds as one instanced mesh of stretched boxes; `sheds` is the flat list from the chunk file. */
export function buildShedsMesh(sheds: number[], groundHeightAt: GroundHeight): THREE.InstancedMesh | null {
  if (sheds.length === 0) return null;
  const placements: THREE.Matrix4[] = [];
  const colours: THREE.Color[] = [];
  const upwards = new THREE.Vector3(0, 1, 0);
  const tiltRadians = THREE.MathUtils.degToRad(shedStyle.roofTiltDegrees);

  for (let shed = 0; shed < sheds.length; shed += 6) {
    const [middleX, middleZ, headingDegrees, lengthMetres, depthMetres, heightMetres] = sheds.slice(shed, shed + 6);
    const groundHeight = groundHeightAt(middleX, middleZ);
    // Compass heading (0 = north = -z, 90 = east = +x) to the way the shed's long side runs on the ground.
    const headingRadians = THREE.MathUtils.degToRad(headingDegrees);
    const along = new THREE.Vector3(Math.sin(headingRadians), 0, -Math.cos(headingRadians));
    const across = new THREE.Vector3().crossVectors(along, upwards);
    // Places a box given in the shed's own directions: along its length, upwards, across its depth.
    const addBox = (alongMetres: number, upMetres: number, acrossMetres: number, size: THREE.Vector3, tiltedRadians: number, colour: THREE.Color) => {
      const placement = new THREE.Matrix4().makeBasis(along, upwards, across).multiply(new THREE.Matrix4().makeRotationX(tiltedRadians)).scale(size);
      placement.setPosition(middleX + along.x * alongMetres + across.x * acrossMetres, groundHeight + upMetres, middleZ + along.z * alongMetres + across.z * acrossMetres);
      placements.push(placement);
      colours.push(colour);
    };

    // The roof leans to one long side, so the posts on that side are shorter.
    const dropAtEdgeMetres = (depthMetres / 2) * Math.tan(tiltRadians);
    const roofSize = new THREE.Vector3(lengthMetres + shedStyle.roofOverhangMetres * 2, shedStyle.roofThicknessMetres, (depthMetres + shedStyle.roofOverhangMetres * 2) / Math.cos(tiltRadians));
    // The shed's length is already random, so it doubles as a cheap way to pick the roof's colour.
    // Math.abs: west of the map's middle x is negative, and a negative % gives a negative index (no colour).
    addBox(0, heightMetres, 0, roofSize, tiltRadians, shedRoofColours[Math.abs(Math.round(lengthMetres * 10 + middleX)) % shedRoofColours.length]);

    const postGaps = Math.max(1, Math.round(lengthMetres / shedStyle.postEveryMetres));
    for (const side of [1, -1]) {
      const postHeight = heightMetres - side * dropAtEdgeMetres;
      for (let post = 0; post <= postGaps; post++) {
        const postSize = new THREE.Vector3(shedStyle.postThicknessMetres, postHeight, shedStyle.postThicknessMetres);
        addBox(-lengthMetres / 2 + (post / postGaps) * lengthMetres, 0, (side * depthMetres) / 2, postSize, 0, shedPostColour);
      }
    }
  }

  const mesh = new THREE.InstancedMesh(boxOnGround, shedMaterial, placements.length);
  placements.forEach((placement, index) => {
    mesh.setMatrixAt(index, placement);
    mesh.setColorAt(index, colours[index]);
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return instanceSurfacesByColour(mesh);
}
