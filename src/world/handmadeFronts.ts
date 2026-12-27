// The ground floor walls that were put in by hand, exactly as the real house has them: data/reality/buildings.json →
// handmadeFronts. Each wall is painted on a picture of its own (colours, shutters, words); what stands out from it or
// leans on it is built from plain boxes. Everything is measured from the left end of the wall as seen from the street,
// out from the wall, and up from the street. Plain letters only, never a logo.

import * as THREE from 'three';
import { colourHex, buildingStyles, scene as sceneSettings, streetStyles } from '../config/worldConfig';
import { handmadeWallDotsFor } from '../game/graphicsPreferences';
import type { Building } from '../schema/mapOutputSchemas';
import { plainMaterial } from './buildingMeshes';
import { keepPictureOnlyOnTheCard } from './cardMemory';
import { floorHeightOf, handmadeWallsOf, streetHeightAt, type HandmadeWall } from './handmadeWalls';
import { drawJoinedOnlyNear } from './nearOnly';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { litRoomMaterial } from './shopfronts';
import { addBlock, SurfaceCollector, UNTINTED, type WallFrame } from './surfaceCollector';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';

/** The wall goes on below the street this far, which is never quite level along a whole house. */
const BELOW_STREET_METRES = 0.4;
/** The dark line under each rib of a shutter. */
const RIB_SHADOW_METRES = 0.02;
/** About how wide a letter of the signs' font is, as a share of its height. */
const LETTER_WIDTH_SHARE = 0.43;
const { ribEveryMetres, ribDarkness } = buildingStyles.shopGroundFloor.shutter;
const { unlitRoomColours } = buildingStyles.shopGroundFloor.inside;

const colourOf = (name: string) => new THREE.Color(colourHex(name));

/** How high the smallest letters on a wall are; Infinity when nothing is written on it. */
function smallestLettersMetres({ front }: HandmadeWall): number {
  const { letterHeightShare, widestLineShare } = streetStyles.signs;
  const heights = front.paint.flatMap(({ along, up, words = [], isUpright }) => {
    const [width, height] = [along[1] - along[0], up[1] - up[0]];
    const [lineLength, lineHeight] = isUpright ? [height, width / words.length] : [width, height / words.length];
    return words.map((line) => Math.min(lineHeight * letterHeightShare, (lineLength * widestLineShare) / (line.length * LETTER_WIDTH_SHARE)));
  });
  return Math.min(...heights);
}

function paintWall(context: CanvasRenderingContext2D, { front }: HandmadeWall, topMetres: number, dotsPerMetre: number): void {
  const across = (metres: number) => metres * dotsPerMetre;
  const down = (upMetres: number) => (topMetres - upMetres) * dotsPerMetre;
  context.fillStyle = colourHex(front.wallColour);
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  for (const { along, up, colour, isShutter, isBrick, words, wordsColour, isUpright } of front.paint) {
    const [left, top, width, height] = [across(along[0]), down(up[1]), across(along[1] - along[0]), across(up[1] - up[0])];
    if (colour) {
      context.fillStyle = colourHex(colour);
      context.fillRect(left, top, width, height);
    }
    if (isBrick) paintBricks(context, left, top, width, height, dotsPerMetre);
    if (words && wordsColour) {
      context.save();
      context.translate(left + width / 2, top + height / 2);
      if (isUpright) context.rotate(-Math.PI / 2);
      const [lineLength, lineHeight] = isUpright ? [height, width / words.length] : [width, height / words.length];
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = colourHex(wordsColour);
      words.forEach((line, number) => {
        const letters = lineHeight * streetStyles.signs.letterHeightShare;
        context.font = `600 ${letters}px ${streetStyles.signs.font}`;
        const tooWideTimes = Math.max(1, context.measureText(line).width / (lineLength * streetStyles.signs.widestLineShare));
        context.font = `600 ${letters / tooWideTimes}px ${streetStyles.signs.font}`;
        context.fillText(line, 0, (number + 0.5 - words.length / 2) * lineHeight);
      });
      context.restore();
    }
    // Over the words: they are painted on the ribs.
    if (isShutter) {
      context.fillStyle = `rgba(0, 0, 0, ${ribDarkness})`;
      for (let rib = up[0]; rib < up[1]; rib += ribEveryMetres) context.fillRect(left, down(rib + RIB_SHADOW_METRES), width, across(RIB_SHADOW_METRES));
    }
  }
}

const { brickColours, brickLengthMetres, brickHeightMetres, mortarMetres } = buildingStyles.finishes.brick;
function paintBricks(context: CanvasRenderingContext2D, left: number, top: number, width: number, height: number, dotsPerMetre: number): void {
  const random = new SeededRandom('handmade-bricks');
  const [length, high, mortar] = [brickLengthMetres, brickHeightMetres, mortarMetres].map((metres) => metres * dotsPerMetre);
  context.save();
  context.beginPath();
  context.rect(left, top, width, height);
  context.clip();
  for (let row = 0; row * (high + mortar) < height; row++) {
    for (let across = row % 2 === 0 ? 0 : -length / 2; across < width; across += length + mortar) {
      context.fillStyle = colourHex(random.pick(brickColours));
      context.fillRect(left + across, top + row * (high + mortar), length, high);
    }
  }
  context.restore();
}

type Opening = HandmadeWall['front']['openings'][number];
const isLit = ({ colour }: Opening) => !unlitRoomColours.includes(colour);

/** The wall itself, with holes where one can look in, and the rooms behind those. */
function addWall({ frame, front }: HandmadeWall, topMetres: number, wall: SurfaceCollector, litRooms: SurfaceCollector, darkRooms: SurfaceCollector): void {
  const { spotAt, outward, right } = frame;
  const addPart = (along: [number, number], up: [number, number]) => {
    if (along[1] - along[0] < 0.001 || up[1] - up[0] < 0.001) return;
    const corners = [[along[0], up[0]], [along[1], up[0]], [along[1], up[1]], [along[0], up[1]]] as Array<[number, number]>;
    wall.addPiece(corners.map(([metres, height]) => spotAt(metres, 0, height)), outward, UNTINTED, corners.map(([metres, height]) => [metres / frame.length, (height + BELOW_STREET_METRES) / (topMetres + BELOW_STREET_METRES)]));
  };
  let doneUntil = 0;
  for (const opening of [...front.openings].sort((one, other) => one.along[0] - other.along[0])) {
    const { along, up, depthMetres, colour } = opening;
    const rooms = isLit(opening) ? litRooms : darkRooms;
    addPart([doneUntil, along[0]], [-BELOW_STREET_METRES, topMetres]);
    addPart(along, [-BELOW_STREET_METRES, up[0]]);
    addPart(along, [up[1], topMetres]);
    doneUntil = along[1];
    const [inside, darker] = [colourOf(colour), colourOf(colour).multiplyScalar(0.7)];
    const upwards = new THREE.Vector3(0, 1, 0);
    rooms.addPiece([spotAt(along[0], depthMetres, up[0]), spotAt(along[1], depthMetres, up[0]), spotAt(along[1], depthMetres, up[1]), spotAt(along[0], depthMetres, up[1])], outward, inside);
    for (const [side, facing] of [[along[0], right], [along[1], right.clone().negate()]] as const) rooms.addPiece([spotAt(side, 0, up[0]), spotAt(side, depthMetres, up[0]), spotAt(side, depthMetres, up[1]), spotAt(side, 0, up[1])], facing, darker);
    for (const [level, facing] of [[up[0], upwards], [up[1], upwards.clone().negate()]] as const) rooms.addPiece([spotAt(along[0], 0, level), spotAt(along[1], 0, level), spotAt(along[1], depthMetres, level), spotAt(along[0], depthMetres, level)], facing, darker);
  }
  addPart([doneUntil, frame.length], [-BELOW_STREET_METRES, topMetres]);
}

/** A straight square bar from one place to another: a handrail, a plank leaning on a wall. Places are [along, out, up]. */
function addBar(plain: SurfaceCollector, { spotAt }: WallFrame, from: number[], to: number[], thicknessMetres: number, colour: THREE.Color): void {
  const [start, end] = [from, to].map(([along, out, up]) => spotAt(along, -out, up));
  const direction = end.clone().sub(start).normalize();
  const sideways = new THREE.Vector3(0, 1, 0).cross(direction);
  if (sideways.lengthSq() < 0.001) sideways.set(1, 0, 0);
  sideways.normalize();
  const other = direction.clone().cross(sideways);
  for (const [facing, along] of [[sideways, other], [other, sideways]]) {
    for (const side of [1, -1]) {
      const middle = facing.clone().multiplyScalar((side * thicknessMetres) / 2);
      const half = along.clone().multiplyScalar(thicknessMetres / 2);
      plain.addPiece([start.clone().add(middle).sub(half), end.clone().add(middle).sub(half), end.clone().add(middle).add(half), start.clone().add(middle).add(half)], facing.clone().multiplyScalar(side), colour);
    }
  }
}

function addThings(plain: SurfaceCollector, litGoods: SurfaceCollector, { frame, front }: HandmadeWall, seed: string): void {
  const random = new SeededRandom(seed);
  for (const { along, out, up, colour } of front.blocks) addBlock(plain, frame, { along, inward: [-out[1], -out[0]], up }, colourOf(colour), true);
  for (const { along, out, up, colour } of front.ramps) {
    const { spotAt, right } = frame;
    const slope = colourOf(colour);
    plain.addPiece([spotAt(along[0], -out[1], up[0]), spotAt(along[1], -out[1], up[0]), spotAt(along[1], -out[0], up[1]), spotAt(along[0], -out[0], up[1])], new THREE.Vector3(0, 1, 0), slope);
    for (const [side, facing] of [[along[0], right.clone().negate()], [along[1], right]] as const) plain.addTriangle([spotAt(side, -out[1], up[0]), spotAt(side, -out[0], up[0]), spotAt(side, -out[0], up[1])], [[0, 0], [0, 0], [0, 0]], facing, slope);
  }
  for (const { along, outMetres, up, colour } of front.awnings) {
    const { spotAt } = frame;
    plain.addPiece([spotAt(along[0], -outMetres, up[0]), spotAt(along[1], -outMetres, up[0]), spotAt(along[1], 0, up[1]), spotAt(along[0], 0, up[1])], new THREE.Vector3(0, 1, 0), colourOf(colour));
  }
  for (const stock of front.stock) {
    const middle = (stock.along[0] + stock.along[1]) / 2;
    const isInLitRoom = front.openings.some((opening) => isLit(opening) && middle > opening.along[0] && middle < opening.along[1]);
    addStock(isInLitRoom ? litGoods : plain, frame, stock, random);
  }
  for (const { from, to, thicknessMetres, colour } of front.bars) addBar(plain, frame, from, to, thicknessMetres, colourOf(colour));
  for (const { from, to, heightMetres, barEveryMetres, colour } of front.railings) {
    const lengthMetres = Math.hypot(...from.map((metres, axis) => to[axis] - metres));
    const barCount = Math.max(1, Math.round(lengthMetres / barEveryMetres));
    const raised = ([along, out, up]: number[], byMetres: number) => [along, out, up + byMetres];
    for (const height of [heightMetres, heightMetres * 0.15]) addBar(plain, frame, raised(from, height), raised(to, height), 0.04, colourOf(colour));
    for (let bar = 0; bar <= barCount; bar++) {
      const foot = from.map((metres, axis) => metres + ((to[axis] - metres) * bar) / barCount);
      addBar(plain, frame, foot, raised(foot, heightMetres), 0.025, colourOf(colour));
    }
  }
  for (const { along, inwardMetres, upMetres, layers, colours } of front.sackPiles) {
    for (let layer = 0; layer < layers; layer++) {
      // Filled by hand and thrown on the pile: no two lie quite alike.
      const [shift, back] = [random.between(-0.07, 0.07), random.between(-0.06, 0.06)];
      const colour = colourOf(random.pick(colours)).multiplyScalar(random.between(0.75, 1.1));
      addSack(plain, frame, [along[0] + shift, along[1] + shift], [inwardMetres + back, inwardMetres + SACK.deep + back], upMetres + layer * SACK.high, colour);
    }
  }
}

/** What each kind of stock is made of: how wide and high one thing is, and how much room it takes. */
const STOCK = {
  shelves: { wide: 0.17, high: 0.2, deep: 0.25, nextAlong: 0.19, nextUp: 0.36, missingShare: 0.08 },
  'hanging packets': { wide: 0.15, high: 0.15, deep: 0.03, nextAlong: 0.19, nextUp: 0.17, missingShare: 0.12 },
  jars: { wide: 0.16, high: 0.2, deep: 0.16, nextAlong: 0.22, nextUp: 0.24, missingShare: 0.05 },
  cans: { wide: 0.27, high: 0.45, deep: 0.27, nextAlong: 0.32, nextUp: 0.47, missingShare: 0.2 },
};
function addStock(goods: SurfaceCollector, frame: WallFrame, { along, up, inwardMetres, kind, colours }: HandmadeWall['front']['stock'][number], random: SeededRandom): void {
  const { wide, high, deep, nextAlong, nextUp, missingShare } = STOCK[kind];
  for (let left = along[0]; left + wide <= along[1] + 0.001; left += nextAlong) {
    const strip = colourOf(random.pick(colours));
    for (let bottom = up[0]; bottom + high <= up[1] + 0.001; bottom += nextUp) {
      if (random.next() < missingShare) continue;
      // A string of packets is all of one sort; on a shelf everything is mixed.
      const colour = kind === 'hanging packets' ? strip : colourOf(random.pick(colours));
      addBlock(goods, frame, { along: [left, left + wide], inward: [inwardMetres, inwardMetres + deep], up: [bottom, bottom + high * random.between(0.8, 1)] }, colour.clone().multiplyScalar(random.between(0.8, 1.05)));
    }
  }
  if (kind !== 'shelves') return;
  for (let level = up[0]; level < up[1]; level += nextUp) addBlock(goods, frame, { along, inward: [inwardMetres - 0.03, inwardMetres + deep], up: [level - 0.03, level] }, colourOf('cart-wood'));
}

const SACK = { deep: 0.7, high: 0.17, bulge: 0.06 };
/** A full sack lying flat: widest halfway up. */
function addSack(plain: SurfaceCollector, { spotAt, outward, right }: WallFrame, along: [number, number], inward: [number, number], bottom: number, colour: THREE.Color): void {
  const ringAt = (up: number, bulge: number) => ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([side, back]) => spotAt(along[side] + (side ? bulge : -bulge), inward[back] + (back ? bulge : -bulge), bottom + up));
  const rings = [ringAt(0, -SACK.bulge), ringAt(SACK.high / 2, 0), ringAt(SACK.high, -SACK.bulge)];
  const facings = [outward, right, outward.clone().negate(), right.clone().negate()];
  for (const [lower, upper] of [[rings[0], rings[1]], [rings[1], rings[2]]]) {
    facings.forEach((facing, side) => plain.addPiece([lower[side], lower[(side + 1) % 4], upper[(side + 1) % 4], upper[side]], facing, colour));
  }
  plain.addPiece(rings[2], new THREE.Vector3(0, 1, 0), colour);
}

/** The handmade walls of a chunk: one mesh with a picture of its own for each wall, and the rooms behind and everything in front of them, each lit and unlit apart. */
export function buildHandmadeFronts(buildings: Building[], groundHeightAt: GroundHeight): { walls: THREE.Mesh[]; rooms: THREE.Mesh[]; things: THREE.Mesh[] } {
  const base = { metres: 0, heightTimes: 1 };
  const plain = new SurfaceCollector(base);
  // Drawn from any distance, or one could look right through the house from down the road.
  const [litRooms, darkRooms] = [new SurfaceCollector(base), new SurfaceCollector(base)];
  const litGoods = new SurfaceCollector(base);
  const walls: THREE.Mesh[] = [];
  for (const building of buildings) {
    for (const handmade of handmadeWallsOf(building)) {
      base.metres = streetHeightAt(building, groundHeightAt);
      const topMetres = (building.floorAboveStreetMetres ?? 0) + floorHeightOf(building);
      const dotsPerMetre = handmadeWallDotsFor(smallestLettersMetres(handmade));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(handmade.frame.length * dotsPerMetre);
      canvas.height = Math.round((topMetres + BELOW_STREET_METRES) * dotsPerMetre);
      const picture = new THREE.CanvasTexture(canvas);
      picture.colorSpace = THREE.SRGBColorSpace;
      picture.anisotropy = 4;
      const paint = () => {
        paintWall(canvas.getContext('2d')!, handmade, topMetres, dotsPerMetre);
        picture.needsUpdate = true;
      };
      paint();
      // The letters' font comes from the web, the Hindi ones only when some are asked for.
      const isFinished = document.fonts.load(`600 40px ${streetStyles.signs.font}`, handmade.front.paint.flatMap(({ words }) => words ?? []).join('')).then(paint, () => undefined);
      keepPictureOnlyOnTheCard(picture, isFinished);
      const wall = new SurfaceCollector(base);
      addWall(handmade, topMetres, wall, litRooms, darkRooms);
      const mesh = wall.toMesh(surfaceMaterial('plaster', { map: picture, side: THREE.DoubleSide }));
      if (mesh) walls.push(mesh);
      addThings(plain, litGoods, handmade, `handmade:${building.id}:${handmade.front.edge}`);
    }
  }
  const drawn = (meshes: Array<THREE.Mesh | null>) => meshes.filter((mesh) => mesh !== null);
  return {
    walls,
    rooms: drawn([litRooms.toMesh(litRoomMaterial), darkRooms.toMesh(plainMaterial)]),
    things: drawn([litGoods.toMesh(litRoomMaterial), plain.toMesh(plainMaterial)]).map((mesh) => drawJoinedOnlyNear(mesh, sceneSettings.smallThings.houseDetailsWithinMetres)),
  };
}

/** Frees the pictures of a chunk's handmade walls; every wall has its own. */
export function disposeHandmadeWalls(walls: THREE.Mesh[]): void {
  for (const wall of walls) {
    const material = wall.material as SurfaceMaterial;
    material.map?.dispose();
    material.dispose();
  }
}
