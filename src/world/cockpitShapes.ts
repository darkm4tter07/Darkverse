// The shapes a cockpit is put together from (data/config/cockpits.json → parts): boxes with soft edges, bent
// pipes, outlines pulled across the vehicle, cut sheets, rings and balls. Seen from half a metre away, so they
// are finer than the plain boxes a vehicle is made of for those who see it go by (vehicleModels.ts).

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cockpits, colourHex } from '../config/worldConfig';
import type { CockpitPart } from '../schema/cockpitSchema';
import { setSurface, surfaceOfColourName } from './surfaces';

const { drawing } = cockpits;
const radians = THREE.MathUtils.degToRad;

/** Puts an outline into `path`, with every corner rounded off; less where two corners are close together. */
function drawOutline<Path extends THREE.Path>(path: Path, outline: Array<[number, number]>, roundMetres: number): Path {
  const corners = outline.map(([x, y]) => new THREE.Vector2(x, y));
  corners.forEach((corner, index) => {
    const before = corners[(index + corners.length - 1) % corners.length];
    const after = corners[(index + 1) % corners.length];
    const round = Math.min(roundMetres, corner.distanceTo(before) / 2, corner.distanceTo(after) / 2);
    const start = corner.clone().add(before.clone().sub(corner).setLength(round));
    const end = corner.clone().add(after.clone().sub(corner).setLength(round));
    if (index === 0) path.moveTo(start.x, start.y);
    else path.lineTo(start.x, start.y);
    if (round > 0) path.quadraticCurveTo(corner.x, corner.y, end.x, end.y);
  });
  path.closePath();
  return path;
}

/** A rounded rectangle or any other outline as a shape three can fill. */
export const outlineShape = (outline: Array<[number, number]>, roundMetres = 0) => drawOutline(new THREE.Shape(), outline, roundMetres);

const smoothWhereSoft = (geometry: THREE.BufferGeometry) => toCreasedNormals(geometry, radians(drawing.softEdgeDegrees));

function shapeOf(part: CockpitPart): THREE.BufferGeometry {
  switch (part.shape) {
    case 'block': {
      const [length, height, width] = part.size;
      const round = Math.min(part.roundMetres ?? 0, length / 2, height / 2, width / 2);
      const block = round > 0 ? new RoundedBoxGeometry(length, height, width, drawing.cornerSteps, round) : new THREE.BoxGeometry(length, height, width);
      return block.rotateZ(radians(part.leanDegrees ?? 0)).rotateY(-radians(part.turnDegrees ?? 0));
    }
    case 'pipe': {
      const spots = part.through.map((spot) => new THREE.Vector3(...spot));
      const way = new THREE.CatmullRomCurve3(spots, false, 'centripetal');
      const pieces = spots.length === 2 ? 1 : Math.ceil(way.getLength() / drawing.pipeStepMetres);
      const pipe = new THREE.TubeGeometry(way, pieces, part.radiusMetres, drawing.pipeSides);
      const ends = [spots[0], spots[spots.length - 1]].map((spot) => new THREE.SphereGeometry(part.radiusMetres, drawing.pipeSides, drawing.cornerSteps * 2).translate(spot.x, spot.y, spot.z));
      return mergeGeometries([pipe, ...ends]);
    }
    case 'pulled': {
      const [from, to] = part.across;
      return smoothWhereSoft(new THREE.ExtrudeGeometry(outlineShape(part.outline, part.roundMetres), { depth: to - from, bevelEnabled: false, curveSegments: drawing.cornerSteps }).translate(0, 0, from));
    }
    case 'sheet': {
      const shape = outlineShape(part.outline, part.roundMetres);
      shape.holes = (part.holes ?? []).map((hole) => drawOutline(new THREE.Path(), hole, part.roundMetres ?? 0));
      const sheet = new THREE.ExtrudeGeometry(shape, { depth: part.thicknessMetres, bevelEnabled: false, curveSegments: drawing.cornerSteps });
      // Drawn flat with its thickness towards +z; a quarter turn makes it face the driver.
      return smoothWhereSoft(sheet.translate(0, 0, -part.thicknessMetres / 2).rotateY(-Math.PI / 2)).rotateZ(radians(part.leanDegrees ?? 0));
    }
    case 'ring':
      return new THREE.TorusGeometry((part.acrossMetres - part.thicknessMetres) / 2, part.thicknessMetres / 2, drawing.pipeSides, drawing.roundSides).rotateY(Math.PI / 2).rotateZ(radians(part.leanDegrees ?? 0));
    case 'ball':
      return new THREE.SphereGeometry(0.5, drawing.roundSides / 2, drawing.roundSides / 4).scale(...part.size);
  }
}

/** These parts joined into one shape, each corner carrying its colour and what it is made of; null when there are none. */
export function joinedCockpitParts(parts: CockpitPart[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const pieces = parts.map((part) => {
    const shape = shapeOf(part);
    const piece = shape.index ? shape.toNonIndexed() : shape;
    piece.deleteAttribute('uv');
    if ('middle' in part) piece.translate(...part.middle);
    // Painted parts stay white; the vehicle's own colour tints them when drawn.
    const isPainted = part.colour === 'body';
    const colour = new THREE.Color(isPainted ? '#ffffff' : colourHex(part.colour));
    const cornerCount = piece.getAttribute('position').count;
    const colours = new Float32Array(cornerCount * 3);
    for (let corner = 0; corner < cornerCount; corner++) colour.toArray(colours, corner * 3);
    piece.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    setSurface(piece, isPainted ? 0 : surfaceOfColourName(part.colour));
    return piece;
  });
  return mergeGeometries(pieces);
}
