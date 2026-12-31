// Turns the description of a famous place (data/famous/) into what is drawn, what one stands on and what is in the way.

import * as THREE from 'three';
import { colourHex, scene as sceneSettings } from '../config/worldConfig';
import type { FamousGroups, FamousThing } from '../schema/famousPlaceSchema';
import { archOutline, OUTLINES, ShapeWriter, sidesFor } from './famousShapes';
import { boxAround, type Box } from './geometry';
import { canopyColour, type TreeSpot } from './grownTrees';
import type { WorldPoint } from './projection';
import type { Floor } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { surfaceOfColour } from './surfaces';

const settings = sceneSettings.famousPlaces;

/** Something in the way between two heights. */
export interface HighWall extends Box {
  outline: WorldPoint[];
  bottomMetres: number;
  topMetres: number;
}

/** One mesh of it: a part of the place, so that what is behind the camera is not drawn. */
export interface FamousSection {
  shape: THREE.BufferGeometry;
  isFine: boolean;
  /** Lamps: they need no light to be seen. */
  isLit: boolean;
  /** Glass one sees through. */
  isClear: boolean;
}

/** Things that are built together. */
export interface FamousPart {
  things: FamousThing[];
  /** Where in the world their middle is and which way they face. */
  from: THREE.Matrix4;
  /** For what lies along a bent line: from where a piece would be on a straight one to where it is. */
  bend?: (place: THREE.Matrix4) => THREE.Matrix4;
}

/** What moves is drawn by movingParts.ts. */
export interface BuiltEscalator extends Pick<Escalator, 'size' | 'steps' | 'colour' | 'edgeColour' | 'isDown'> {
  place: THREE.Matrix4;
}
export interface BuiltDoor extends Pick<Door, 'size' | 'colour' | 'opens'> {
  place: THREE.Matrix4;
  /** While it is shut. */
  wall: HighWall;
}

export interface BuiltPlace {
  floors: Floor[];
  walls: HighWall[];
  escalators: BuiltEscalator[];
  doors: BuiltDoor[];
  trees: TreeSpot[];
}

/** A section that is still being written. */
interface FamousSectionWriter extends Omit<FamousSection, 'shape'> {
  writer: ShapeWriter;
}

type Block = Extract<FamousThing, { make: 'block' }>;
type Arcade = Extract<FamousThing, { make: 'arcade' }>;
type Skin = Extract<FamousThing, { make: 'skin' }>;
type Stairs = Extract<FamousThing, { make: 'stairs' }>;
type Escalator = Extract<FamousThing, { make: 'escalator' }>;
type Door = Extract<FamousThing, { make: 'door' }>;
type Ground = Extract<FamousThing, { make: 'ground' }>;

/** Flat things on the ground lie one above the other: grass, stone, water. Not a game decision. */
const GROUND_LIFTS_METRES = { lawn: 0.035, paving: 0.05, water: 0.065 };
/** A flight of stairs stops whoever comes at it from the side; it is cut into slices no higher than this. Not a game decision. */
const STAIR_SLICE_METRES = 0.5;
const GROUPS_IN_GROUPS_AT_MOST = 6;

const moved = (along: number, up: number, across: number) => new THREE.Matrix4().makeTranslation(along, up, across);
/** Clockwise, seen from above. */
const turned = (degrees: number) => new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(-degrees));

/** Where all the copies of a thing stand. */
function* placesOf(thing: FamousThing, from: THREE.Matrix4): Generator<THREE.Matrix4> {
  const [along, up, across] = thing.at ?? [0, 0, 0];
  const { times, step } = thing.row ?? { times: 1, step: [0, 0, 0] };
  const mirrors = [[1, 1], ...(thing.mirror === 'along' || thing.mirror === 'both' ? [[-1, 1]] : []), ...(thing.mirror === 'across' || thing.mirror === 'both' ? [[1, -1]] : []), ...(thing.mirror === 'both' ? [[-1, -1]] : [])];
  for (let turn = 0; turn < (thing.timesAround ?? 1); turn++) {
    for (const [alongSign, acrossSign] of mirrors) {
      for (let index = 0; index < times; index++) {
        const share = index - (times - 1) / 2;
        const place = from.clone();
        if (turn > 0) place.multiply(turned((turn * 360) / thing.timesAround!));
        if (alongSign < 0 || acrossSign < 0) place.scale(new THREE.Vector3(alongSign, 1, acrossSign));
        place.multiply(moved(along + step[0] * share, up + step[1] * share, across + step[2] * share));
        if (thing.turnDegrees) place.multiply(turned(thing.turnDegrees));
        yield place;
      }
    }
  }
}

export class FamousBuilder {
  private readonly writers = new Map<string, FamousSectionWriter>();
  private readonly floors: Floor[] = [];
  private readonly walls: HighWall[] = [];
  private readonly escalators: BuiltEscalator[] = [];
  private readonly doors: BuiltDoor[] = [];
  private readonly trees: TreeSpot[] = [];
  private readonly paints = new Map<string, { r: number; g: number; b: number; surface: number }>();
  private readonly random: SeededRandom;
  private bend: FamousPart['bend'] | null = null;

  /** `groups`: those of the place and the ones all places share. */
  constructor(
    name: string,
    private readonly groups: FamousGroups,
    /** What stands for a colour of the description here. */
    private readonly colours: Record<string, string> = {},
  ) {
    this.random = new SeededRandom(name);
  }

  /**
   * Waits for `breathe` now and then: all at once would be a jerk.
   * `showSection` gets each part as soon as it is ready, one a frame, as the graphics card needs time to take it in.
   */
  async build(parts: FamousPart[], breathe: () => Promise<unknown>, showSection: (section: FamousSection) => void): Promise<BuiltPlace> {
    let sliceBegan = performance.now();
    for (const { things, from, bend } of parts) {
      this.bend = bend ?? null;
      for (const step of this.steps(things, from, false, 0)) {
        step();
        if (performance.now() - sliceBegan < settings.buildMillisecondsPerFrame) continue;
        await breathe();
        sliceBegan = performance.now();
      }
    }
    for (const [key, { writer, ...section }] of this.writers) {
      showSection({ shape: writer.toGeometry(), ...section });
      this.writers.delete(key);
      await breathe();
    }
    return { floors: this.floors, walls: this.walls, escalators: this.escalators, doors: this.doors, trees: this.trees };
  }

  private *steps(things: FamousThing[], from: THREE.Matrix4, isFine: boolean, depth: number): Generator<() => void> {
    if (depth > GROUPS_IN_GROUPS_AT_MOST) throw new Error('A group of a famous place contains itself');
    for (const thing of things) {
      const isFineToo = isFine || Boolean(thing.isFine);
      for (const place of placesOf(thing, from)) {
        if (thing.make !== 'group') {
          yield () => this.add(thing, this.bend ? this.bend(place) : place, isFineToo);
          continue;
        }
        const parts = this.groups[thing.group];
        if (!parts) throw new Error(`Group "${thing.group}" of a famous place is not described`);
        if (thing.scale) place.scale(new THREE.Vector3(thing.scale, thing.scale, thing.scale));
        if (thing.stretch) place.scale(new THREE.Vector3(...thing.stretch));
        yield* this.steps(parts, place, isFineToo, depth + 1);
      }
    }
  }

  private add(thing: Exclude<FamousThing, { make: 'group' }>, place: THREE.Matrix4, isFine: boolean): void {
    if (thing.make === 'block') this.addBlock(thing, place, isFine);
    else if (thing.make === 'arcade') this.addArcade(thing, place, isFine);
    else if (thing.make === 'skin') this.addSkin(thing, place, isFine);
    else if (thing.make === 'stairs') this.addStairs(thing, place, isFine);
    else if (thing.make === 'escalator') this.addEscalator(thing, place);
    else if (thing.make === 'door') {
      const { size, colour, opens } = thing;
      this.doors.push({ place, size, colour: this.colours[colour] ?? colour, opens, wall: this.wallOf(place, fourCorners(size[0] / 2, size[2] / 2), 0, size[1]) });
    } else if (thing.make === 'ground') this.addGround(thing, place);
    else {
      const [x, y, z] = place.elements.slice(12, 15);
      const heightMetres = this.random.between(thing.heightMetres.min, thing.heightMetres.max);
      this.trees.push({ x, y, z, heightMetres, colour: canopyColour(heightMetres) });
    }
  }

  // ---- What is drawn ----

  private writerAt(place: THREE.Matrix4, described: string, isFine: boolean): ShapeWriter {
    const colour = this.colours[described] ?? described;
    const isLit = settings.lampColours.includes(colour);
    const isClear = settings.clearColours.includes(colour);
    const [x, , z] = place.elements.slice(12, 15);
    const key = `${isLit ? 'lit' : ''} ${isClear ? 'clear' : ''} ${isFine ? 'fine' : 'rough'} ${Math.floor(x / settings.sectionMetres)} ${Math.floor(z / settings.sectionMetres)}`;
    let section = this.writers.get(key);
    if (!section) this.writers.set(key, (section = { writer: new ShapeWriter(), isFine, isLit, isClear }));
    let paint = this.paints.get(colour);
    if (!paint) {
      const { r, g, b } = new THREE.Color(colourHex(colour));
      this.paints.set(colour, (paint = { r, g, b, surface: surfaceOfColour(new THREE.Color(r, g, b)) }));
    }
    section.writer.begin(place, paint);
    return section.writer;
  }

  private addBlock({ isHidden, ...block }: Block, place: THREE.Matrix4, isFine: boolean): void {
    if (!isHidden) this.drawBlock(block, place, isFine);
    const { shape = 'box', size: [length, height, width], feel } = block;
    if (!feel) return;
    if (shape === 'wedge') {
      this.addFloor(place, length, width, 0, height);
      return;
    }
    const isRound = shape !== 'box';
    this.addWall(place, isRound ? eightCorners(length / 2, width / 2) : fourCorners(length / 2, width / 2), 0, height);
    if (feel === 'floor') this.addFloor(place, length, width, height, height, isRound);
  }

  private drawBlock({ shape = 'box', size, topShare = 1, tiltDegrees, colour }: Block, place: THREE.Matrix4, isFine: boolean): void {
    const [length, height, width] = size;
    // Leaning is only for the eye: petals, not walls.
    const drawnAt = tiltDegrees ? place.clone().multiply(moved(0, height / 2, 0)).multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(-tiltDegrees))).multiply(moved(0, -height / 2, 0)) : place;
    const writer = this.writerAt(drawnAt, colour, isFine);
    const sides = sidesFor(Math.max(length, width));
    if (shape === 'box') writer.box(length, height, width, { topShare });
    else if (shape === 'wedge') {
      const [back, front, side] = [length / 2, -length / 2, width / 2];
      writer.face([front, 0, side], [back, 0, side], [back, height, side]);
      writer.face([back, 0, -side], [front, 0, -side], [back, height, -side]);
      writer.face([front, 0, side], [back, height, side], [back, height, -side], [front, 0, -side]);
      writer.face([back, 0, side], [back, 0, -side], [back, height, -side], [back, height, side]);
    } else if (shape === 'cylinder' || shape === 'disc') writer.turned([[0, 0], [0.5, 0], [0.5 * topShare, 1], [0, 1]], size, { sides });
    else if (shape === 'prism') writer.turned([[0, 0], [0.5, 0], [0.5 * topShare, 1], [0, 1]], size, { sides: 8, startsAtDegrees: 22.5 });
    else if (shape === 'cone') writer.turned([[0, 0], [0.5, 0], [0, 1]], size, { sides });
    else if (shape === 'fluted') writer.turned([[0.5, 0], [0.5 * topShare, 1], [0, 1]], size, { sides: FLUTED_SIDES, ribs: FLUTED_RIBS });
    else writer.turned(OUTLINES[shape], size, { sides, isSmooth: true });
  }

  private addArcade({ size, openings, openingMetres: [openingWidth, openingHeight], sillMetres = 0, arch, colour, insideColour = colour, frameColour, isBlind = false, feel }: Arcade, place: THREE.Matrix4, isFine: boolean): void {
    const [length, height, thickness] = size;
    const every = length / openings;
    const front = thickness / 2;
    // Not the depth the places are laid out with (0.6): the pane would lie in the very face of the wall behind it and flicker.
    const NICHE_METRES = 0.5;
    const back = isBlind ? front - Math.min(NICHE_METRES, thickness * 0.8) : -front;
    const outline = archOutline(arch, openingWidth, openingHeight);
    const wall = this.writerAt(place, colour, isFine);
    const middles = Array.from({ length: openings }, (_, opening) => (opening + 0.5) * every - length / 2);
    const [low, top] = [sillMetres, height];

    // Both sides of the wall, or only the front one where the openings are niches.
    for (const side of isBlind ? [1] : [1, -1]) {
      const z = side * front;
      const upright = (fromX: number, toX: number, fromLow: number, toLow: number, fromTop = top, toTop = top) => {
        if (side > 0) wall.face([fromX, fromLow, z], [toX, toLow, z], [toX, toTop, z], [fromX, fromTop, z]);
        else wall.face([toX, toLow, z], [fromX, fromLow, z], [fromX, fromTop, z], [toX, toTop, z]);
      };
      if (low > 0) upright(-length / 2, length / 2, 0, 0, low, low);
      for (const middle of middles) {
        if (every > openingWidth) {
          upright(middle - every / 2, middle - openingWidth / 2, low, low);
          upright(middle + openingWidth / 2, middle + every / 2, low, low);
        }
        for (let point = 0; point + 1 < outline.length; point++) upright(middle + outline[point][0], middle + outline[point + 1][0], outline[point][1], outline[point + 1][1]);
      }
    }
    const [end, half] = [length / 2, front];
    wall.face([end, 0, half], [end, 0, -half], [end, top, -half], [end, top, half]);
    wall.face([-end, 0, -half], [-end, 0, half], [-end, top, half], [-end, top, -half]);
    wall.face([-end, top, half], [end, top, half], [end, top, -half], [-end, top, -half]);
    if (isBlind) wall.face([end, 0, -half], [-end, 0, -half], [-end, top, -half], [end, top, -half]);

    // The inside of the openings: up one side, along under the arch, down the other.
    const inside = this.writerAt(place, insideColour, isFine);
    const round: Array<[number, number]> = [[-openingWidth / 2, low], ...outline, [openingWidth / 2, low]];
    for (const middle of middles) {
      for (let point = 0; point + 1 < round.length; point++) {
        const [[fromX, fromY], [toX, toY]] = [round[point], round[point + 1]];
        if (fromX === toX && fromY === toY) continue;
        inside.face([middle + fromX, fromY, back], [middle + toX, toY, back], [middle + toX, toY, front], [middle + fromX, fromY, front]);
      }
      if (low > 0) inside.face([middle - openingWidth / 2, low, front], [middle + openingWidth / 2, low, front], [middle + openingWidth / 2, low, back], [middle - openingWidth / 2, low, back]);
      if (isBlind) for (let point = 0; point + 1 < outline.length; point++) inside.face([middle + outline[point][0], low, back], [middle + outline[point + 1][0], low, back], [middle + outline[point + 1][0], outline[point + 1][1], back], [middle + outline[point][0], outline[point][1], back]);
    }

    if (frameColour) {
      const frame = this.writerAt(place, frameColour, isFine);
      const band = Math.min(FRAME_AT_MOST_METRES, (every - openingWidth) * 0.3);
      const above = Math.min(top - band, openingHeight + (top - openingHeight) * 0.4);
      for (const middle of middles) {
        for (const side of isBlind ? [1] : [1, -1]) {
          const z = side * (front + FRAME_OUT_METRES / 2);
          for (const end of [-1, 1]) frame.box(band, above - low, FRAME_OUT_METRES, { x: middle + end * (openingWidth / 2 + band), y: low, z });
          frame.box(openingWidth + band * 3, band, FRAME_OUT_METRES, { x: middle, y: above, z });
        }
      }
    }

    if (!feel) return;
    if (isBlind || low > 0) this.addWall(place, fourCorners(length / 2, thickness / 2), 0, height);
    else {
      const piers = [...middles.slice(1).map((middle) => [middle - every + openingWidth / 2, middle - openingWidth / 2]), [-length / 2, middles[0] - openingWidth / 2], [middles[middles.length - 1] + openingWidth / 2, length / 2]];
      for (const [fromX, toX] of piers) if (toX > fromX) this.addWall(place, [[fromX, -half], [toX, -half], [toX, half], [fromX, half]], 0, height);
    }
  }

  private addSkin({ rows, colour }: Skin, place: THREE.Matrix4, isFine: boolean): void {
    const writer = this.writerAt(place, colour, isFine);
    for (let row = 0; row + 1 < rows.length; row++) {
      const [low, high] = [rows[row], rows[row + 1]];
      for (let point = 0; point + 1 < low.length; point++) writer.face(low[point], low[point + 1], high[point + 1], high[point]);
    }
  }

  private addStairs({ size: [length, height, width], steps, colour }: Stairs, place: THREE.Matrix4, isFine: boolean): void {
    const writer = this.writerAt(place, colour, isFine);
    const [run, rise, side] = [length / steps, height / steps, width / 2];
    for (let step = 0; step < steps; step++) {
      const [from, to, low, top] = [step * run - length / 2, (step + 1) * run - length / 2, step * rise, (step + 1) * rise];
      writer.face([from, low, -side], [from, low, side], [from, top, side], [from, top, -side]);
      writer.face([from, top, side], [to, top, side], [to, top, -side], [from, top, -side]);
      writer.face([from, 0, side], [to, 0, side], [to, top, side], [from, top, side]);
      writer.face([to, 0, -side], [from, 0, -side], [from, top, -side], [to, top, -side]);
    }
    writer.face([length / 2, 0, side], [length / 2, 0, -side], [length / 2, height, -side], [length / 2, height, side]);
    this.addSlope(place, [length, height, width], rise);
  }

  private addEscalator({ size, steps, colour, edgeColour, isDown }: Escalator, place: THREE.Matrix4): void {
    this.escalators.push({ place, size, steps, colour, edgeColour, isDown });
    this.addSlope(place, size, size[1] / steps);
  }

  /** What one climbs; from the side it is a wall. */
  private addSlope(place: THREE.Matrix4, [length, height, width]: Stairs['size'], rise: number): void {
    const side = width / 2;
    this.addFloor(place, length, width, rise / 2, height);
    const slices = Math.max(1, Math.ceil(height / STAIR_SLICE_METRES));
    for (let slice = 1; slice < slices; slice++) {
      const [from, to] = [(slice / slices - 0.5) * length, ((slice + 1) / slices - 0.5) * length];
      this.addWall(place, [[from, -side], [to, -side], [to, side], [from, side]], 0, (slice / slices) * height);
    }
  }

  private addGround({ kind, size: [length, width], isRound, colour }: Ground, place: THREE.Matrix4): void {
    const writer = this.writerAt(place, colour, false);
    const up = GROUND_LIFTS_METRES[kind];
    if (isRound) {
      const sides = sidesFor(Math.max(length, width));
      const rim = Array.from({ length: sides }, (_, side): [number, number, number] => [(Math.cos((side / sides) * 2 * Math.PI) * length) / 2, up, (-Math.sin((side / sides) * 2 * Math.PI) * width) / 2]);
      writer.face(...rim);
    } else writer.face([-length / 2, up, width / 2], [length / 2, up, width / 2], [length / 2, up, -width / 2], [-length / 2, up, -width / 2]);
  }

  // ---- What it feels like ----

  private addWall(...wall: Parameters<FamousBuilder['wallOf']>): void {
    this.walls.push(this.wallOf(...wall));
  }

  private wallOf(place: THREE.Matrix4, corners: Array<[along: number, across: number]>, fromUp: number, toUp: number): HighWall {
    const outline = corners.map(([along, across]) => {
      const { x, z } = new THREE.Vector3(along, 0, across).applyMatrix4(place);
      return { x, z };
    });
    const [bottomMetres, topMetres] = [fromUp, toUp].map((up) => new THREE.Vector3(0, up, 0).applyMatrix4(place).y);
    return { outline, bottomMetres, topMetres, ...boxAround(outline) };
  }

  private addFloor(place: THREE.Matrix4, length: number, width: number, startUp: number, endUp: number, isRound = false): void {
    const middle = new THREE.Vector3().setFromMatrixPosition(place);
    const along = new THREE.Vector3(1, 0, 0).applyMatrix4(place).sub(middle);
    const timesAlong = Math.hypot(along.x, along.z);
    const timesAcross = new THREE.Vector3(0, 0, 1).applyMatrix4(place).distanceTo(middle);
    const levelAt = (end: number, up: number) => new THREE.Vector3((end * length) / 2, up, 0).applyMatrix4(place).y;
    this.floors.push({
      x: middle.x,
      z: middle.z,
      along: { x: along.x / timesAlong, z: along.z / timesAlong },
      halfLengthMetres: (length / 2) * timesAlong,
      halfWidthMetres: (width / 2) * timesAcross,
      startMetres: levelAt(-1, startUp),
      endMetres: levelAt(1, endUp),
      isRound,
    });
  }
}

const FLUTED_SIDES = 96;
const FLUTED_RIBS = 24;
const FRAME_OUT_METRES = 0.08;
const FRAME_AT_MOST_METRES = 0.35;

const fourCorners = (halfLength: number, halfWidth: number): Array<[number, number]> => [[-halfLength, -halfWidth], [halfLength, -halfWidth], [halfLength, halfWidth], [-halfLength, halfWidth]];
const eightCorners = (halfLength: number, halfWidth: number): Array<[number, number]> =>
  Array.from({ length: 8 }, (_, corner) => {
    const angle = ((corner + 0.5) / 8) * 2 * Math.PI;
    return [Math.cos(angle) * halfLength * 1.04, Math.sin(angle) * halfWidth * 1.04];
  });
