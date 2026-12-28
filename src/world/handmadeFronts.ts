// The ground floor walls that were put in by hand, exactly as the real house has them: data/reality/buildings.json →
// handmadeFronts. Plain paint is only a colour of the wall's own pieces. What needs a picture (words, bricks, the ribs of
// shutters) shares one per chunk. What stands out from a wall or leans on it is built from plain boxes. Everything is measured
// from the left end of the wall as seen from the street, out from the wall, and up from the street. Plain letters only, never a logo.

import * as THREE from 'three';
import { colourHex, buildingStyles, scene as sceneSettings, streetStyles } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { plainMaterial } from './buildingMeshes';
import { keepPictureOnlyOnTheCard } from './cardMemory';
import { floorHeightOf, handmadeWallsOf, streetHeightAt, type HandmadeWall } from './handmadeWalls';
import { drawJoinedOnlyNear } from './nearOnly';
import { layOutSheet, type SheetPlace } from './pictureSheet';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { litRoomMaterial } from './shopfronts';
import { addBlock, SurfaceCollector, UNTINTED, type WallFrame } from './surfaceCollector';
import { surfaceMaterial, type SurfaceMaterial } from './surfaces';

/** The wall goes on below the street this far, which is never quite level along a whole house. */
const BELOW_STREET_METRES = 0.4;
/** The dark line under each rib of a shutter. */
const RIB_SHADOW_METRES = 0.02;
const { ribEveryMetres, ribDarkness } = buildingStyles.shopGroundFloor.shutter;
const { handmadeWallDotsPerMetre: dotsPerMetre, handmadeSheetWidthDots } = sceneSettings.graphics;
const { unlitRoomColours } = buildingStyles.shopGroundFloor.inside;

const colourOf = (name: string) => new THREE.Color(colourHex(name));

/** Paints a whole wall, its top left corner where the context stands. */
function paintWall(context: CanvasRenderingContext2D, { front, frame }: HandmadeWall, topMetres: number): void {
  const across = (metres: number) => metres * dotsPerMetre;
  const down = (upMetres: number) => (topMetres - upMetres) * dotsPerMetre;
  context.fillStyle = colourHex(front.wallColour);
  context.fillRect(0, 0, across(frame.length), across(topMetres + BELOW_STREET_METRES));
  for (const { along, up, colour, isShutter, isBrick, words, wordsColour, isUpright } of front.paint) {
    const [left, top, width, height] = [across(along[0]), down(up[1]), across(along[1] - along[0]), across(up[1] - up[0])];
    if (colour) {
      context.fillStyle = colourHex(colour);
      context.fillRect(left, top, width, height);
    }
    if (isBrick) paintBricks(context, left, top, width, height);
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
    if (isShutter) paintRibs(context, left, down(up[0]), width, height);
  }
}

/** The dark lines of a shutter, counted from its foot. */
function paintRibs(context: CanvasRenderingContext2D, left: number, foot: number, width: number, height: number): void {
  context.fillStyle = `rgba(0, 0, 0, ${ribDarkness})`;
  for (let rib = 0; rib < height / dotsPerMetre; rib += ribEveryMetres) context.fillRect(left, foot - (rib + RIB_SHADOW_METRES) * dotsPerMetre, width, RIB_SHADOW_METRES * dotsPerMetre);
}

const { brickColours, brickLengthMetres, brickHeightMetres, mortarMetres } = buildingStyles.finishes.brick;
function paintBricks(context: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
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

/** One handmade wall and how high it goes. */
interface WallToBuild {
  handmade: HandmadeWall;
  baseMetres: number;
  topMetres: number;
}

/** A place on the sheet: a piece of a wall that needs a picture, the ribs every shutter shares, or plain white, which leaves a corner's colour as it is. */
type OnSheet = { wall: WallToBuild; along: [number, number]; up: [number, number] } | 'ribs' | 'white';

// Free room round each picture on the sheet, painted as its wall goes on: from afar the edges of a picture blur into it. Not a game decision.
const SHEET_EDGE_DOTS = 4;
// Wide enough that ribs and white stay clean from afar.
const PLAIN_DOTS = 64;

/** The part of a wall between its foot and its top, from one end to the other. */
function onWall({ handmade, topMetres }: WallToBuild, { along, up }: { along: [number, number]; up: [number, number] }): { along: [number, number]; up: [number, number] } {
  const within = (metres: number, least: number, most: number) => Math.min(most, Math.max(least, metres));
  return {
    along: [within(along[0], 0, handmade.frame.length), within(along[1], 0, handmade.frame.length)],
    up: [within(up[0], -BELOW_STREET_METRES, topMetres), within(up[1], -BELOW_STREET_METRES, topMetres)],
  };
}

/** One sheet for all the walls of a chunk: words and bricks as they are, and one shutter's ribs for all. */
class WallSheet {
  readonly picture: THREE.CanvasTexture;
  private readonly places: Array<SheetPlace<OnSheet>>;
  private readonly canvas = document.createElement('canvas');

  constructor(walls: WallToBuild[]) {
    const tallestMetres = Math.max(...walls.map(({ topMetres }) => topMetres + BELOW_STREET_METRES));
    const pictured = walls.flatMap((wall) => wall.handmade.front.paint.filter(({ words, isBrick }) => words || isBrick).map((paint) => ({ wall, ...onWall(wall, paint) })));
    const { places, heightDots } = layOutSheet<OnSheet>(
      [
        { thing: 'white', width: PLAIN_DOTS, height: PLAIN_DOTS },
        { thing: 'ribs', width: PLAIN_DOTS, height: Math.ceil(tallestMetres * dotsPerMetre) + SHEET_EDGE_DOTS },
        ...pictured.map((piece) => ({
          thing: piece,
          width: Math.ceil((piece.along[1] - piece.along[0]) * dotsPerMetre) + SHEET_EDGE_DOTS * 2,
          height: Math.ceil((piece.up[1] - piece.up[0]) * dotsPerMetre) + SHEET_EDGE_DOTS * 2,
        })),
      ],
      handmadeSheetWidthDots,
      0,
    );
    this.places = places;
    this.canvas.width = Math.max(...places.map(({ left, width }) => left + width));
    this.canvas.height = heightDots;
    this.picture = new THREE.CanvasTexture(this.canvas);
    this.picture.colorSpace = THREE.SRGBColorSpace;
    this.picture.anisotropy = 4;
    this.paint();
    // The letters' font comes from the web, the Hindi ones only when some are asked for.
    const letters = walls.flatMap(({ handmade }) => handmade.front.paint.flatMap(({ words }) => words ?? [])).join('');
    keepPictureOnlyOnTheCard(this.picture, document.fonts.load(`600 40px ${streetStyles.signs.font}`, letters).then(() => this.paint(), () => undefined));
  }

  private paint(): void {
    const context = this.canvas.getContext('2d')!;
    for (const { thing, left, top, width, height } of this.places) {
      context.save();
      context.beginPath();
      context.rect(left, top, width, height);
      context.clip();
      if (typeof thing === 'string') {
        context.fillStyle = 'white';
        context.fillRect(left, top, width, height);
        if (thing === 'ribs') paintRibs(context, left, top + height - SHEET_EDGE_DOTS, width, height);
      } else {
        context.translate(left + SHEET_EDGE_DOTS - thing.along[0] * dotsPerMetre, top + SHEET_EDGE_DOTS - (thing.wall.topMetres - thing.up[1]) * dotsPerMetre);
        paintWall(context, thing.wall.handmade, thing.wall.topMetres);
      }
      context.restore();
    }
    this.picture.needsUpdate = true;
  }

  /** The picture of a spot on a wall. `shutterFoot`: how high the foot of the shutter it belongs to is; null = plain paint. */
  spotOf(piece: SheetPlace<OnSheet> | null, along: number, up: number, shutterFoot: number | null): [number, number] {
    const plain = this.places.find(({ thing }) => thing === (shutterFoot === null ? 'white' : 'ribs'))!;
    let [across, down] = [plain.left + plain.width / 2, plain.top + plain.height / 2];
    if (piece && typeof piece.thing === 'object') {
      across = piece.left + SHEET_EDGE_DOTS + (along - piece.thing.along[0]) * dotsPerMetre;
      down = piece.top + SHEET_EDGE_DOTS + (piece.thing.up[1] - up) * dotsPerMetre;
    } else if (shutterFoot !== null) down = plain.top + plain.height - SHEET_EDGE_DOTS - (up - shutterFoot) * dotsPerMetre;
    return [across / this.canvas.width, 1 - down / this.canvas.height];
  }

  /** The picture that covers this spot of a wall; null where there is only paint. */
  pieceAt(wall: WallToBuild, along: number, up: number): SheetPlace<OnSheet> | null {
    return this.places.find(({ thing }) => typeof thing === 'object' && thing.wall === wall && along > thing.along[0] && along < thing.along[1] && up > thing.up[0] && up < thing.up[1]) ?? null;
  }
}

/** The wall itself, with holes where one can look in, cut into pieces along the edges of everything painted on it. */
function addWall(toBuild: WallToBuild, sheet: WallSheet, wall: SurfaceCollector): void {
  const { frame, front } = toBuild.handmade;
  const edges = [...front.paint, ...front.openings].map((part) => onWall(toBuild, part));
  /** From side to side and from bottom to top every piece ends where its neighbour begins, or light would shine through between them. */
  const cutsAt = (from: number, to: number, places: number[]) =>
    [from, ...places, to].sort((one, other) => one - other).filter((place, index, all) => index === 0 || place - all[index - 1] > 0.001);
  const alongCuts = cutsAt(0, frame.length, edges.flatMap(({ along }) => along));
  const upCuts = cutsAt(-BELOW_STREET_METRES, toBuild.topMetres, edges.flatMap(({ up }) => up));
  for (let column = 0; column + 1 < alongCuts.length; column++) {
    for (let row = 0; row + 1 < upCuts.length; row++) {
      const [left, right, bottom, top] = [alongCuts[column], alongCuts[column + 1], upCuts[row], upCuts[row + 1]];
      const [middleAlong, middleUp] = [(left + right) / 2, (bottom + top) / 2];
      const isHere = ({ along, up }: { along: [number, number]; up: [number, number] }) => middleAlong > along[0] && middleAlong < along[1] && middleUp > up[0] && middleUp < up[1];
      if (front.openings.some(isHere)) continue;
      const piece = sheet.pieceAt(toBuild, middleAlong, middleUp);
      const paint = front.paint.filter((candidate) => candidate.colour !== undefined && isHere(candidate)).at(-1);
      const colour = piece ? UNTINTED : colourOf(paint?.colour ?? front.wallColour);
      const shutterFoot = paint?.isShutter ? paint.up[0] : null;
      const corners: Array<[number, number]> = [[left, bottom], [right, bottom], [right, top], [left, top]];
      wall.addPiece(corners.map(([along, up]) => frame.spotAt(along, 0, up)), frame.outward, colour, corners.map(([along, up]) => sheet.spotOf(piece, along, up, shutterFoot)));
    }
  }
}

/** What one sees through the holes in a wall. */
function addRooms({ frame, front }: HandmadeWall, litRooms: SurfaceCollector, darkRooms: SurfaceCollector): void {
  const { spotAt, outward, right } = frame;
  for (const opening of front.openings) {
    const { along, up, depthMetres, colour } = opening;
    const rooms = isLit(opening) ? litRooms : darkRooms;
    const [inside, darker] = [colourOf(colour), colourOf(colour).multiplyScalar(0.7)];
    const upwards = new THREE.Vector3(0, 1, 0);
    rooms.addPiece([spotAt(along[0], depthMetres, up[0]), spotAt(along[1], depthMetres, up[0]), spotAt(along[1], depthMetres, up[1]), spotAt(along[0], depthMetres, up[1])], outward, inside);
    for (const [side, facing] of [[along[0], right], [along[1], right.clone().negate()]] as const) rooms.addPiece([spotAt(side, 0, up[0]), spotAt(side, depthMetres, up[0]), spotAt(side, depthMetres, up[1]), spotAt(side, 0, up[1])], facing, darker);
    for (const [level, facing] of [[up[0], upwards], [up[1], upwards.clone().negate()]] as const) rooms.addPiece([spotAt(along[0], 0, level), spotAt(along[1], 0, level), spotAt(along[1], depthMetres, level), spotAt(along[0], depthMetres, level)], facing, darker);
  }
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

/** The handmade walls of a chunk, all with one picture, and the rooms behind and everything in front of them, each lit and unlit apart. */
export function buildHandmadeFronts(buildings: Building[], groundHeightAt: GroundHeight): { wall: THREE.Mesh | null; rooms: THREE.Mesh[]; things: THREE.Mesh[] } {
  const walls = buildings.flatMap((building) =>
    handmadeWallsOf(building).map((handmade) => ({ building, handmade, baseMetres: streetHeightAt(building, groundHeightAt), topMetres: (building.floorAboveStreetMetres ?? 0) + floorHeightOf(building) })),
  );
  if (walls.length === 0) return { wall: null, rooms: [], things: [] };
  const base = { metres: 0, heightTimes: 1 };
  const [wall, plain, litGoods] = [new SurfaceCollector(base), new SurfaceCollector(base), new SurfaceCollector(base)];
  // Drawn from any distance, or one could look right through the house from down the road.
  const [litRooms, darkRooms] = [new SurfaceCollector(base), new SurfaceCollector(base)];
  const sheet = new WallSheet(walls);
  for (const toBuild of walls) {
    const { building, handmade } = toBuild;
    base.metres = toBuild.baseMetres;
    addWall(toBuild, sheet, wall);
    addRooms(handmade, litRooms, darkRooms);
    addThings(plain, litGoods, handmade, `handmade:${building.id}:${handmade.front.edge}`);
  }
  const drawn = (meshes: Array<THREE.Mesh | null>) => meshes.filter((mesh) => mesh !== null);
  return {
    wall: wall.toMesh(surfaceMaterial('plaster', { map: sheet.picture, vertexColors: true, side: THREE.DoubleSide })),
    rooms: drawn([litRooms.toMesh(litRoomMaterial), darkRooms.toMesh(plainMaterial)]),
    things: drawn([litGoods.toMesh(litRoomMaterial), plain.toMesh(plainMaterial)]).map((mesh) => drawJoinedOnlyNear(mesh, sceneSettings.smallThings.houseDetailsWithinMetres)),
  };
}

/** Frees the picture of a chunk's handmade walls; every other chunk keeps its own. */
export function disposeHandmadeWall(wall: THREE.Mesh): void {
  const material = wall.material as SurfaceMaterial;
  material.map?.dispose();
  material.dispose();
}
