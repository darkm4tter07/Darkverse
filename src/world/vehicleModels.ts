// Turns a vehicle's parts list (data/config/street-styles.json → vehicles, vehicleBodies)
// into two shapes ready to draw: the painted bodywork, and everything else (tyres, glass, lights).
// Each model is built once and shared by every parked or driven copy of it.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colourHex, drivingProfileOf, streetStyles } from '../config/worldConfig';
import type { GroundTilt } from './raisedGround';
import { joinedPlaces } from './shadowShapes';
import { setSurface, surfaceMaterial, surfaceOfColourName } from './surfaces';

const { vehicles: vehicleModels, vehicleBodies, vehicleDrawing } = streetStyles;
type VehiclePart = (typeof vehicleBodies)[string]['parts'][number];

/** The wheels on one axle (left and right share it), built around the axle so they can spin about it. */
export interface WheelSet {
  geometry: THREE.BufferGeometry;
  /** Where the axle is: metres along the vehicle from its middle (front is +). */
  alongMetres: number;
  /** Height of the axle above the ground. */
  upMetres: number;
  radiusMetres: number;
}

export interface VehicleShape {
  /** Parts in the vehicle's own paint; white here, tinted per vehicle when drawn. */
  paintedParts: THREE.BufferGeometry | null;
  /** Parts with fixed colours from palettes.json, wheels included: what a parked vehicle is drawn from. */
  otherParts: THREE.BufferGeometry | null;
  /** The fixed-colour parts without the wheels, for a moving vehicle whose wheels turn on their own. */
  bodyParts: THREE.BufferGeometry | null;
  /** Windows, drawn see-through. */
  glassParts: THREE.BufferGeometry | null;
  /** All of it but the glass, joined: what throws the shadow. */
  shadowParts: THREE.BufferGeometry;
  wheelSets: WheelSet[];
}

/** How much longer, taller and wider this model is than the body it borrows was drawn: [along, up, across]. */
export function stretchOf(type: string): [number, number, number] {
  const { body: bodyName, lengthMetres, heightMetres, widthMetres } = vehicleModels[type];
  const drawnAt = bodyName && vehicleBodies[bodyName]?.drawnAt;
  if (!drawnAt) return [1, 1, 1];
  return [lengthMetres / drawnAt.lengthMetres, heightMetres! / drawnAt.heightMetres, widthMetres / drawnAt.widthMetres];
}

/** The parts of a vehicle at its real size: its own, or its borrowed body stretched to fit. */
function partsOf(type: string): VehiclePart[] {
  const model = vehicleModels[type];
  if (!model) throw new Error(`The map has a "${type}", but street-styles.json has no vehicle by that name`);
  if (model.parts) return model.parts;
  const body = vehicleBodies[model.body!];
  if (!body) throw new Error(`"${type}" borrows the body "${model.body}", which isn't in street-styles.json → vehicleBodies`);

  const [alongStretch, upStretch, acrossStretch] = stretchOf(type);
  return body.parts.map((part) => {
    const [along, up, across] = part.size;
    const offset: [number, number, number] = [part.offset[0] * alongStretch, part.offset[1] * upStretch, part.offset[2] * acrossStretch];
    // Round parts must stay round, so both of their round directions follow the height.
    if (part.shape === 'wheel' || part.shape === 'bar') return { ...part, offset, size: [along * upStretch, up * upStretch, across * acrossStretch] };
    if (part.shape === 'ring') return { ...part, offset, size: [along * upStretch, up * upStretch, across * upStretch] };
    if (part.shape === 'tube') return { ...part, offset, size: [along * alongStretch, up * upStretch, across * upStretch] };
    const topInset = part.topInset && ([part.topInset[0] * alongStretch, part.topInset[1] * alongStretch, part.topInset[2] * acrossStretch] as [number, number, number]);
    return { ...part, offset, size: [along * alongStretch, up * upStretch, across * acrossStretch], topInset };
  });
}

/** One part as geometry. Model axes: x = along the vehicle (front is +x), y = up, z = across. */
function partGeometry(part: VehiclePart, axle = { alongMetres: 0, upMetres: 0 }): THREE.BufferGeometry {
  const [length, height, width] = part.size;
  let geometry: THREE.BufferGeometry;
  if (part.shape === 'wheel' || part.shape === 'bar') {
    geometry = new THREE.CylinderGeometry(height / 2, height / 2, width, vehicleDrawing.roundSides).rotateX(Math.PI / 2);
  } else if (part.shape === 'ring') {
    // A steering wheel: it faces along the vehicle, and the driver looks through it.
    geometry = new THREE.TorusGeometry((height - length) / 2, length / 2, vehicleDrawing.steeringWheel.rimSides, vehicleDrawing.steeringWheel.aroundSides).rotateY(Math.PI / 2);
  } else if (part.shape === 'tube') {
    geometry = new THREE.CylinderGeometry(height / 2, height / 2, length, vehicleDrawing.roundSides).rotateZ(Math.PI / 2);
  } else {
    geometry = new THREE.BoxGeometry(length, height, width);
    if (part.topInset) {
      const [frontInset, rearInset, sideInset] = part.topInset;
      const corners = geometry.getAttribute('position');
      for (let corner = 0; corner < corners.count; corner++) {
        if (corners.getY(corner) < 0) continue;
        corners.setX(corner, corners.getX(corner) > 0 ? corners.getX(corner) - frontInset : corners.getX(corner) + rearInset);
        corners.setZ(corner, corners.getZ(corner) - Math.sign(corners.getZ(corner)) * sideInset);
      }
      // The sides slope now, so they need new facing directions to be lit correctly.
      geometry.computeVertexNormals();
    }
  }
  // Turning about the across axis by a positive angle carries the top towards the rear (-x).
  if (part.tiltDegrees) geometry.rotateZ(THREE.MathUtils.degToRad(part.tiltDegrees));
  // A wheel is built around its axle (so it can spin about it); everything else around the vehicle's middle.
  geometry.translate(part.offset[0] - axle.alongMetres, part.offset[1] - axle.upMetres, part.offset[2]);

  // Painted parts stay white so the vehicle's own colour can tint them when drawn.
  const colour = new THREE.Color(part.colour === 'body' ? '#ffffff' : colourHex(part.colour));
  const cornerCount = geometry.getAttribute('position').count;
  const colours = new Float32Array(cornerCount * 3);
  for (let corner = 0; corner < cornerCount; corner++) colour.toArray(colours, corner * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  setSurface(geometry, part.colour === 'body' ? 0 : surfaceOfColourName(part.colour));
  return geometry;
}

/** The wheel parts grouped by axle, each group merged into one shape with spokes on the tyres. */
function wheelSetsOf(wheelParts: VehiclePart[]): WheelSet[] {
  const partsByAxle = new Map<string, VehiclePart[]>();
  for (const part of wheelParts) {
    const axleKey = `${part.offset[0]}:${part.offset[1]}`;
    partsByAxle.set(axleKey, [...(partsByAxle.get(axleKey) ?? []), part]);
  }
  const spokes = vehicleDrawing.wheelSpokes;
  return [...partsByAxle.values()].map((partsOnAxle) => {
    const axle = { alongMetres: partsOnAxle[0].offset[0], upMetres: partsOnAxle[0].offset[1] };
    const tyreHeight = Math.max(...partsOnAxle.map((part) => part.size[1]));
    const pieces = partsOnAxle.map((part) => partGeometry(part, axle));
    // A plain round wheel looks the same however far it has turned, so each tyre gets bars across its face.
    for (const tyre of partsOnAxle.filter((part) => part.size[1] === tyreHeight)) {
      for (let bar = 0; bar < spokes.bars; bar++) {
        const spoke: VehiclePart = {
          size: [tyreHeight * spokes.lengthShare, spokes.thicknessMetres, tyre.size[2] + spokes.standsProudMetres * 2],
          offset: [0, 0, tyre.offset[2]],
          colour: spokes.colour,
        };
        pieces.push(partGeometry(spoke).rotateZ((Math.PI * bar) / spokes.bars));
      }
    }
    return { geometry: mergeGeometries(pieces), ...axle, radiusMetres: tyreHeight / 2 };
  });
}

/** How tall a model is, as drawn. */
export function vehicleHeightMetres(type: string): number {
  return vehicleModels[type].heightMetres ?? Math.max(...partsOf(type).map((part) => part.offset[1] + part.size[1] / 2));
}

/** Where the driver's hips go: as its kind says (driving.json), but as high as the floor of its own body asks for. */
export function driverSeatOf(type: string, seatOfItsKind: [number, number, number]): [number, number, number] {
  const { body: bodyName, heightMetres } = vehicleModels[type];
  const body = bodyName ? vehicleBodies[bodyName] : undefined;
  if (!body?.seatUpMetres) return seatOfItsKind;
  return [seatOfItsKind[0], (body.seatUpMetres * heightMetres!) / body.drawnAt.heightMetres, seatOfItsKind[2]];
}

/** How high a passenger's hips go: as its kind says, moved up or down with the driver's seat, or as its own body says. */
export function passengerSeatUpOf(type: string, seat: [number, number, number]): number {
  const { body: bodyName, heightMetres } = vehicleModels[type];
  const body = bodyName ? vehicleBodies[bodyName] : undefined;
  if (body?.passengerSeatUpMetres) return (body.passengerSeatUpMetres * heightMetres!) / body.drawnAt.heightMetres;
  const seatOfItsKind = drivingProfileOf(type).seat;
  return seat[1] + driverSeatOf(type, seatOfItsKind)[1] - seatOfItsKind[1];
}

/** Where one hand of the driver holds on: [along, up, across], and which way along the bar the thumb points. */
export interface DriverHold {
  spot: THREE.Vector3;
  thumbTowards: THREE.Vector3;
}

/** The handlebar, steering wheel or cart handle that the driver holds. */
export function steeringPartOf(type: string): VehiclePart {
  const part = partsOf(type).find((each) => each.driverHolds);
  if (!part) throw new Error(`Nothing on the "${type}" is marked driverHolds in street-styles.json, so its driver has nothing to hold`);
  return part;
}

/** Where the driver's hands go: near both ends of a handlebar, thumbs towards the middle, or at both sides of a steering wheel, thumbs up. */
export function driverHoldsOf(type: string): Record<'left' | 'right', DriverHold> {
  const part = steeringPartOf(type);
  const { fromBarEndMetres, aboveWheelMiddleDegrees } = vehicleDrawing.grips;
  const [thickness, height, width] = part.size;
  const middle = new THREE.Vector3(...part.offset);
  const holdOn = (right: 1 | -1): DriverHold => {
    if (part.shape !== 'ring') return { spot: middle.clone().setZ(middle.z + right * (width / 2 - fromBarEndMetres)), thumbTowards: new THREE.Vector3(0, 0, -right) };
    const angle = THREE.MathUtils.degToRad(aboveWheelMiddleDegrees);
    const leaning = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(part.tiltDegrees ?? 0));
    const fromMiddle = new THREE.Vector3(0, Math.sin(angle), right * Math.cos(angle)).multiplyScalar((height - thickness) / 2);
    return { spot: fromMiddle.applyMatrix4(leaning).add(middle), thumbTowards: new THREE.Vector3(0, Math.cos(angle), -right * Math.sin(angle)).applyMatrix4(leaning) };
  };
  return { left: holdOn(-1), right: holdOn(1) };
}

const shapes = new Map<string, VehicleShape>();

/**
 * The turn that points a vehicle model along a compass heading and lays it on tilted ground.
 * The model's front is +x and its right side is +z, so (in this order) nose up is a turn about z,
 * right side up a turn about x, and the heading a turn about y.
 */
export function vehicleTurnOnGround(headingDegrees: number, tilt: GroundTilt, extraNoseDownRadians = 0): THREE.Euler {
  return new THREE.Euler(-tilt.rightSideUpRadians, THREE.MathUtils.degToRad(90 - headingDegrees), tilt.noseUpRadians - extraNoseDownRadians, 'YXZ');
}

export function vehicleShape(type: string): VehicleShape {
  let shape = shapes.get(type);
  if (!shape) {
    const parts = partsOf(type);
    const merged = (pieces: THREE.BufferGeometry[]) => (pieces.length > 0 ? mergeGeometries(pieces) : null);
    const wheelSets = wheelSetsOf(parts.filter((part) => part.shape === 'wheel'));
    const isGlass = (part: VehiclePart) => part.colour === vehicleDrawing.glass.colour;
    const fixedColourBodyPieces = parts.filter((part) => part.colour !== 'body' && part.shape !== 'wheel' && !isGlass(part)).map((part) => partGeometry(part));
    const paintedParts = merged(parts.filter((part) => part.colour === 'body' && part.shape !== 'wheel').map((part) => partGeometry(part)));
    const otherParts = merged([...fixedColourBodyPieces, ...wheelSets.map((wheelSet) => wheelSet.geometry.clone().translate(wheelSet.alongMetres, wheelSet.upMetres, 0))]);
    shape = {
      paintedParts,
      otherParts,
      shadowParts: joinedPlaces([paintedParts, otherParts].flatMap((geometry) => (geometry ? [{ geometry, placement: null }] : []))),
      bodyParts: merged(fixedColourBodyPieces),
      glassParts: merged(parts.filter(isGlass).map((part) => partGeometry(part))),
      wheelSets,
    };
    shapes.set(type, shape);
  }
  return shape;
}

/** How high above the road the nose hangs where it sticks out past the front wheels: anything taller hits it before a wheel gets there. Infinity for one whose wheel comes first. */
export function clearanceUnderNose(type: string): number {
  const { paintedParts, bodyParts, wheelSets } = vehicleShape(type);
  const frontMetres = Math.max(...wheelSets.map((wheelSet) => wheelSet.alongMetres + wheelSet.radiusMetres));
  let lowest = Infinity;
  for (const shape of [paintedParts, bodyParts]) {
    const corners = shape?.getAttribute('position');
    if (!corners) continue;
    for (let corner = 0; corner < corners.count; corner++) if (corners.getX(corner) > frontMetres) lowest = Math.min(lowest, corners.getY(corner));
  }
  return lowest;
}

const shapesBehind = new Map<string, Pick<VehicleShape, 'paintedParts' | 'bodyParts'>>();
/** What the driver still sees of the vehicle's own shape: the solid parts, wheels aside, that lie wholly behind this far along the body it borrows. The cockpit is drawn in place of the rest. */
export function vehicleShapeBehind(type: string, metresAlong: number): Pick<VehicleShape, 'paintedParts' | 'bodyParts'> {
  let shape = shapesBehind.get(type);
  if (!shape) {
    const parts = partsOf(type).filter((part) => part.shape !== 'wheel' && part.colour !== vehicleDrawing.glass.colour && part.offset[0] + part.size[0] / 2 <= metresAlong * stretchOf(type)[0]);
    const joined = (pieces: VehiclePart[]) => (pieces.length > 0 ? mergeGeometries(pieces.map((part) => partGeometry(part))) : null);
    shape = { paintedParts: joined(parts.filter((part) => part.colour === 'body')), bodyParts: joined(parts.filter((part) => part.colour !== 'body')) };
    shapesBehind.set(type, shape);
  }
  return shape;
}

/** Each part's colour is stored on the shape itself, so one material draws every fixed-colour part. */
export const vehiclePartsMaterial = surfaceMaterial('car-paint', { vertexColors: true }, { moves: true });
/** The same for vehicles that stand still: a chunk's are joined into one shape, so only the world says where a spot is. */
export const parkedVehiclesMaterial = surfaceMaterial('car-paint', { vertexColors: true });
/** Windows: you see the seats and whoever sits inside, and the sky mirrored in front of them. */
export const vehicleGlassMaterial = surfaceMaterial('glass', { color: new THREE.Color(colourHex(vehicleDrawing.glass.colour)), transparent: true, opacity: vehicleDrawing.glass.opacity, depthWrite: false }, { moves: true });
