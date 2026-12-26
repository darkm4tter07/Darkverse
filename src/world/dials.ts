// The dials and little screens of a cockpit: the face is a picture drawn once, the needle turns over it, and a
// screen is drawn again whenever its number changes. What they look like: data/config/cockpits.json → dialFaces.

import * as THREE from 'three';
import { cockpits, colourHex } from '../config/worldConfig';
import type { DialFace } from '../schema/cockpitSchema';

const { drawing, dialFaces } = cockpits;
type NeedleFace = Extract<DialFace, { kind: 'needle' }>;
type ScreenFace = Extract<DialFace, { kind: 'screen' }>;
type FixedFace = Extract<DialFace, { kind: 'fixed' }>;

/** What the dials can show, right now. */
export interface DrivingNumbers {
  kilometresPerHour: number;
  shareOfTopSpeed: number;
}

const glowingMaterials = new Set<THREE.MeshLambertMaterial>();
let glowNow = drawing.dialGlow.day;
/** Turns the light in the dials up at night; `litShare` is 0 by day and 1 at night. */
export function lightDials(litShare: number): void {
  glowNow = THREE.MathUtils.lerp(drawing.dialGlow.day, drawing.dialGlow.night, litShare);
  for (const material of glowingMaterials) material.emissiveIntensity = glowNow;
}

function newPicture(widthOverHeight: number) {
  const canvas = document.createElement('canvas');
  canvas.width = drawing.dialPixels;
  canvas.height = Math.round(drawing.dialPixels / widthOverHeight);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshLambertMaterial({ map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: glowNow });
  glowingMaterials.add(material);
  return { brush: canvas.getContext('2d')!, texture, material };
}

/** How far round a number is, clockwise from the top. */
const turnOf = (face: NeedleFace, value: number) => THREE.MathUtils.degToRad(face.startDegrees + (THREE.MathUtils.clamp(value - face.from, 0, face.to - face.from) / (face.to - face.from)) * face.sweepDegrees);

// How the parts of a face are spread over it, as shares of its half-width: how a dial is drawn, not a game decision.
const RIM = 0.94;
const LONG_MARK = 0.8;
const SHORT_MARK = 0.87;
const NUMBERS = 0.62;
const LETTER_FONT = '"Barlow Condensed", sans-serif';

const faceMaterials = new Map<string, THREE.MeshLambertMaterial>();
function faceMaterialOf(name: string, face: NeedleFace): THREE.MeshLambertMaterial {
  const known = faceMaterials.get(name);
  if (known) return known;
  const { brush, texture, material } = newPicture(1);
  const middle = drawing.dialPixels / 2;
  brush.fillStyle = colourHex(face.faceColour);
  brush.fillRect(0, 0, middle * 2, middle * 2);
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  const atTurn = (turn: number, share: number): [number, number] => [middle + Math.sin(turn) * middle * share, middle - Math.cos(turn) * middle * share];
  const markStep = face.numberEvery / (face.marksBetween + 1);
  const markCount = Math.round((face.to - face.from) / markStep);
  for (let mark = 0; mark <= markCount; mark++) {
    const value = face.from + mark * markStep;
    const hasNumber = mark % (face.marksBetween + 1) === 0;
    const turn = turnOf(face, value);
    brush.strokeStyle = brush.fillStyle = colourHex(face.redFrom !== undefined && value >= face.redFrom ? 'signboard-red' : face.markColour);
    brush.lineWidth = middle * (hasNumber ? 0.035 : 0.018);
    brush.beginPath();
    brush.moveTo(...atTurn(turn, hasNumber ? LONG_MARK : SHORT_MARK));
    brush.lineTo(...atTurn(turn, RIM));
    brush.stroke();
    if (!hasNumber || face.hidesNumbers) continue;
    brush.font = `600 ${middle * 0.2}px ${LETTER_FONT}`;
    brush.fillText(String(Math.round(value)), ...atTurn(turn, NUMBERS));
  }
  brush.fillStyle = colourHex(face.markColour);
  brush.font = `500 ${middle * 0.17}px ${LETTER_FONT}`;
  brush.fillText(face.label, middle, middle * 1.42);
  texture.needsUpdate = true;
  faceMaterials.set(name, material);
  return material;
}

export interface Dial {
  /** Lies flat and faces +z, `width` by `height`. */
  object: THREE.Object3D;
  show(numbers: DrivingNumbers, secondsPassed: number): void;
}

function buildNeedleDial(name: string, face: NeedleFace, width: number, height: number): Dial {
  const object = new THREE.Group();
  object.scale.set(width / 2, height / 2, (width + height) / 4);
  object.add(new THREE.Mesh(new THREE.CircleGeometry(1, drawing.roundSides), faceMaterialOf(name, face)));
  const needleColour = new THREE.Color(colourHex(face.needleColour));
  const needleMaterial = new THREE.MeshLambertMaterial({ color: needleColour, emissive: needleColour, emissiveIntensity: glowNow });
  glowingMaterials.add(needleMaterial);
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.95, 0.03).translate(0, 0.33, 0.06), needleMaterial);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.1, drawing.roundSides).rotateX(Math.PI / 2).translate(0, 0, 0.05), new THREE.MeshLambertMaterial({ color: colourHex('tyre-black') }));
  object.add(needle, cap);

  let shownValue = face.from;
  return {
    object,
    show({ kilometresPerHour, shareOfTopSpeed }, secondsPassed) {
      const gears = face.gears ?? 1;
      // In every gear but the first the engine starts from half its revs.
      const gear = Math.min(gears - 1, Math.floor(shareOfTopSpeed * gears));
      const throughGear = shareOfTopSpeed * gears - gear;
      const revsShare = 0.12 + 0.68 * (gear === 0 ? throughGear : 0.45 + 0.55 * throughGear);
      const wanted = face.measures === 'speed' ? kilometresPerHour : face.measures === 'revs' ? face.from + (face.to - face.from) * revsShare : (face.stillAt ?? face.from);
      shownValue += (wanted - shownValue) * (1 - Math.exp(-secondsPassed / drawing.needleSettleSeconds));
      needle.rotation.z = -turnOf(face, shownValue);
    },
  };
}

function buildScreen(face: ScreenFace, width: number, height: number): Dial {
  const { brush, texture, material } = newPicture(width / height);
  const { width: pixelsWide, height: pixelsHigh } = brush.canvas;
  let numberShown = -1;
  const draw = () => {
    brush.fillStyle = colourHex(face.faceColour);
    brush.fillRect(0, 0, pixelsWide, pixelsHigh);
    brush.fillStyle = brush.strokeStyle = colourHex(face.markColour);
    brush.textBaseline = 'middle';
    brush.textAlign = 'right';
    brush.font = `600 ${pixelsHigh * 0.62}px ${LETTER_FONT}`;
    brush.fillText(String(numberShown), pixelsWide * 0.62, pixelsHigh * (face.bars > 0 ? 0.4 : 0.52));
    brush.textAlign = 'left';
    brush.font = `500 ${pixelsHigh * 0.2}px ${LETTER_FONT}`;
    brush.fillText(face.label, pixelsWide * 0.67, pixelsHigh * 0.52);
    const barWidth = (pixelsWide * 0.84) / Math.max(1, face.bars);
    brush.lineWidth = pixelsHigh * 0.015;
    for (let bar = 0; bar < face.bars; bar++) {
      const place: [number, number, number, number] = [pixelsWide * 0.08 + bar * barWidth, pixelsHigh * 0.78, barWidth * 0.8, pixelsHigh * 0.12];
      if (bar < face.barsLit) brush.fillRect(...place);
      else brush.strokeRect(...place);
    }
    texture.needsUpdate = true;
  };
  return {
    object: new THREE.Mesh(new THREE.PlaneGeometry(width, height), material),
    show({ kilometresPerHour }) {
      const number = Math.round(kilometresPerHour);
      if (number === numberShown) return;
      numberShown = number;
      draw();
    },
  };
}

function buildFixedSign(face: FixedFace, width: number, height: number): Dial {
  const { brush, texture, material } = newPicture(width / height);
  const { width: pixelsWide, height: pixelsHigh } = brush.canvas;
  brush.fillStyle = colourHex(face.faceColour);
  brush.fillRect(0, 0, pixelsWide, pixelsHigh);
  brush.fillStyle = colourHex(face.markColour);
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  brush.font = `600 ${pixelsHigh * 0.6}px ${LETTER_FONT}`;
  brush.fillText(face.text, pixelsWide / 2, pixelsHigh * 0.54);
  texture.needsUpdate = true;
  return { object: new THREE.Mesh(new THREE.PlaneGeometry(width, height), material), show: () => {} };
}

export function buildDial(faceName: string, [width, height]: [number, number]): Dial {
  const face = dialFaces[faceName];
  if (!face) throw new Error(`cockpits.json asks for the dial face "${faceName}", which isn't in its dialFaces`);
  if (face.kind === 'needle') return buildNeedleDial(faceName, face, width, height);
  return face.kind === 'screen' ? buildScreen(face, width, height) : buildFixedSign(face, width, height);
}
