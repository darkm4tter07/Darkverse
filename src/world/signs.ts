// Draws the boards and wall writing placed by hand (data/reality/roadside.json → signs): hospital names, shop
// boards, adverts painted on walls, the green road sign. Plain letters on a plain board, never a logo.
// All the signs of a chunk are painted on one picture, so together they are one draw call.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import { keepPictureOnlyOnTheCard } from './cardMemory';
import type { GroundHeight } from './raisedGround';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';

type Sign = ChunkData['signs'][number];
const style = streetStyles.signs;

/** Where one sign is on the picture, in dots from its top left corner. */
interface Place {
  sign: Sign;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Puts the signs on the picture row by row, the tallest first. */
function layOutPicture(signs: Sign[]): { places: Place[]; heightDots: number } {
  const GAP_DOTS = 2;
  const places: Place[] = [];
  let [left, top, rowHeight] = [0, 0, 0];
  for (const sign of [...signs].sort((one, other) => other.heightMetres - one.heightMetres)) {
    // A very long board gets fewer dots a metre, or it would not fit on the picture.
    // The small ones with a border are read from close by.
    const dotsPerMetre = Math.min(style.dotsPerMetre * (sign.hasBorder ? 2 : 1), style.pictureWidthDots / sign.widthMetres);
    const [width, height] = [Math.round(sign.widthMetres * dotsPerMetre), Math.round(sign.heightMetres * dotsPerMetre)];
    if (left + width > style.pictureWidthDots) [left, top, rowHeight] = [0, top + rowHeight + GAP_DOTS, 0];
    places.push({ sign, left, top, width, height });
    left += width + GAP_DOTS;
    rowHeight = Math.max(rowHeight, height);
  }
  return { places, heightDots: top + rowHeight };
}

function paintSign(context: CanvasRenderingContext2D, { sign, left, top, width, height }: Place): void {
  context.fillStyle = colourHex(sign.boardColour);
  context.fillRect(left, top, width, height);
  if (sign.hasBorder) {
    context.strokeStyle = colourHex(sign.letteringColour);
    context.lineWidth = Math.max(2, height * 0.035);
    const inset = context.lineWidth * 1.3;
    context.strokeRect(left + inset, top + inset, width - inset * 2, height - inset * 2);
  }
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  // Inside a border there is less room.
  const roomShare = sign.hasBorder ? 0.84 : 1;
  const lineHeight = (height * roomShare) / sign.lines.length;
  sign.lines.forEach((line, lineNumber) => {
    let letterDots = lineHeight * style.letterHeightShare;
    context.font = `600 ${letterDots}px ${style.font}`;
    const tooWideTimes = context.measureText(line).width / (width * style.widestLineShare * roomShare);
    if (tooWideTimes > 1) {
      letterDots /= tooWideTimes;
      context.font = `600 ${letterDots}px ${style.font}`;
    }
    context.fillStyle = colourHex(sign.letteringColour);
    context.fillText(line, left + width / 2, top + (height * (1 - roomShare)) / 2 + (lineNumber + 0.5) * lineHeight);
  });
}

/** A chunk's signs as one mesh; null if it has none. Its picture is its own, and goes when the chunk goes. */
export function buildSignsMesh(signs: Sign[], groundHeightAt: GroundHeight): THREE.Mesh | null {
  if (signs.length === 0) return null;
  const { places, heightDots } = layOutPicture(signs);
  const canvas = document.createElement('canvas');
  canvas.width = style.pictureWidthDots;
  canvas.height = Math.max(1, heightDots);
  const context = canvas.getContext('2d')!;
  const picture = new THREE.CanvasTexture(canvas);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.anisotropy = 4;
  const paint = () => {
    for (const place of places) paintSign(context, place);
    picture.needsUpdate = true;
  };
  paint();
  // The lettering's font comes from the web; until it has arrived the signs are painted in whatever the device has.
  // The words go along, because the Hindi letters are only fetched when some are asked for.
  const isFinished = document.fonts.load(`600 40px ${style.font}`, signs.flatMap((sign) => sign.lines).join('')).then(paint, () => undefined);

  const boards = places.map(({ sign, left, top, width, height }) => {
    const board = new THREE.BoxGeometry(sign.widthMetres, sign.heightMetres, style.thicknessMetres);
    const picturePlaces = board.getAttribute('uv');
    const facings = board.getAttribute('normal');
    for (let corner = 0; corner < picturePlaces.count; corner++) {
      // Only the front has the writing; the back and the edges take the plain colour from the board's own corner.
      const isFront = facings.getZ(corner) > 0.5;
      const across = isFront ? left + picturePlaces.getX(corner) * width : left + 1;
      const down = isFront ? top + (1 - picturePlaces.getY(corner)) * height : top + 1;
      picturePlaces.setXY(corner, across / canvas.width, 1 - down / canvas.height);
    }
    // A box's front looks south (+z); a heading of 180 leaves it so.
    board.rotateY(THREE.MathUtils.degToRad(180 - sign.headingDegrees));
    return board.translate(sign.x, groundHeightAt(sign.x, sign.z) + sign.bottomMetres + sign.heightMetres / 2, sign.z);
  });
  const mesh = new THREE.Mesh(mergeGeometries(boards), surfaceMaterial('smooth-paint', { map: picture }));
  mesh.castShadow = true;
  for (const board of boards) board.dispose();
  keepPictureOnlyOnTheCard(picture, isFinished);
  return mesh;
}

/** Frees the picture of a chunk's signs; every other chunk keeps its own. */
export function disposeSigns(mesh: THREE.Mesh): void {
  const material = mesh.material as SurfaceMaterial;
  material.map?.dispose();
  material.dispose();
}
