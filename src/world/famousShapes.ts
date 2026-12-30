// Draws the pieces the famous places are made of (data/famous/) straight into lists of corners, a few big shapes in the end:
// thousands of small ones would each cost the graphics card a call. Every piece is described round its own foot:
// x runs along, y up, z across; a matrix says where in the world that is.

import * as THREE from 'three';
import { setSurface } from './surfaces';

type Corner = [x: number, y: number, z: number];

const place = new THREE.Vector3();

/** Corners of many pieces that become one shape. */
export class ShapeWriter {
  private readonly places: number[] = [];
  private readonly normals: number[] = [];
  private readonly colours: number[] = [];
  private readonly surfaces: number[] = [];
  private readonly order: number[] = [];
  private matrix = new THREE.Matrix4();
  private isMirrored = false;
  private paint: { r: number; g: number; b: number; surface: number } = { r: 1, g: 1, b: 1, surface: 0 };

  /** What follows stands here and has this colour. */
  begin(matrix: THREE.Matrix4, paint: ShapeWriter['paint']): void {
    this.matrix = matrix;
    this.isMirrored = matrix.determinant() < 0;
    this.paint = paint;
  }

  private corner([x, y, z]: Corner, [normalX, normalY, normalZ]: Corner): number {
    place.set(x, y, z).applyMatrix4(this.matrix);
    this.places.push(place.x, place.y, place.z);
    place.set(normalX, normalY, normalZ).transformDirection(this.matrix);
    this.normals.push(place.x, place.y, place.z);
    this.colours.push(this.paint.r, this.paint.g, this.paint.b);
    this.surfaces.push(this.paint.surface);
    return this.surfaces.length - 1;
  }

  private triangle(first: number, second: number, third: number): void {
    if (this.isMirrored) this.order.push(first, third, second);
    else this.order.push(first, second, third);
  }

  /** A flat face with straight edges, its corners in turn against the clock as seen from outside. */
  face(...corners: Corner[]): void {
    const [first, second, third] = corners;
    const [oneX, oneY, oneZ] = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
    const [otherX, otherY, otherZ] = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
    const normal: Corner = [oneY * otherZ - oneZ * otherY, oneZ * otherX - oneX * otherZ, oneX * otherY - oneY * otherX];
    const numbers = corners.map((corner) => this.corner(corner, normal));
    for (let index = 2; index < numbers.length; index++) this.triangle(numbers[0], numbers[index - 1], numbers[index]);
  }

  box(length: number, height: number, width: number, { x = 0, y = 0, z = 0, topShare = 1 } = {}): void {
    const [halfLength, halfWidth, top] = [length / 2, width / 2, y + height];
    const at = (end: number, side: number, isTop: boolean): Corner => [x + end * halfLength * (isTop ? topShare : 1), isTop ? top : y, z + side * halfWidth * (isTop ? topShare : 1)];
    this.face(at(-1, 1, false), at(1, 1, false), at(1, 1, true), at(-1, 1, true));
    this.face(at(1, -1, false), at(-1, -1, false), at(-1, -1, true), at(1, -1, true));
    this.face(at(1, 1, false), at(1, -1, false), at(1, -1, true), at(1, 1, true));
    this.face(at(-1, -1, false), at(-1, 1, false), at(-1, 1, true), at(-1, -1, true));
    this.face(at(-1, 1, true), at(1, 1, true), at(1, -1, true), at(-1, -1, true));
    this.face(at(-1, -1, false), at(1, -1, false), at(1, 1, false), at(-1, 1, false));
  }

  /**
   * Turned round its middle, as on a lathe. `outline`: half its width and its height, from the foot up, as shares of the size.
   * `isSmooth`: it bends from point to point instead of having edges there. `ribs`: this many ribs run up it.
   */
  turned(outline: ReadonlyArray<readonly [half: number, up: number]>, [length, height, width]: Corner, { sides, isSmooth = false, ribs = 0, startsAtDegrees = 0 }: { sides: number; isSmooth?: boolean; ribs?: number; startsAtDegrees?: number }): void {
    const RIB_DEPTH = 0.09;
    const directions = Array.from({ length: sides + 1 }, (_, side) => {
      const angle = ((startsAtDegrees / 360 + side / sides) * 2 * Math.PI) % (2 * Math.PI);
      const reach = ribs === 0 ? 1 : 1 - RIB_DEPTH * Math.abs(Math.cos((angle * ribs) / 2));
      return [Math.cos(angle) * reach, Math.sin(angle) * reach] as const;
    });
    // Which way each stretch of the outline looks: out and up.
    const looks = outline.slice(1).map(([half, up], index) => {
      const [out, rise] = [(half - outline[index][0]) * length, (up - outline[index][1]) * height];
      const metres = Math.hypot(out, rise) || 1;
      return [rise / metres, -out / metres] as const;
    });
    const lookAt = (point: number) => {
      const [before, after] = [looks[Math.max(0, point - 1)], looks[Math.min(looks.length - 1, point)]];
      return [before[0] + after[0], before[1] + after[1]] as const;
    };
    const isFaceted = sides <= FLAT_SIDES_UP_TO || ribs > 0;
    for (let stretch = 0; stretch + 1 < outline.length; stretch++) {
      const [low, high] = [outline[stretch], outline[stretch + 1]];
      const [lowLook, highLook] = isSmooth ? [lookAt(stretch), lookAt(stretch + 1)] : [looks[stretch], looks[stretch]];
      if (isFaceted) {
        for (let side = 0; side < sides; side++) {
          const at = ([half, up]: readonly [number, number], [east, south]: readonly [number, number]): Corner => [east * half * length, up * height, south * half * width];
          const [here, next] = [directions[side], directions[side + 1]];
          const corners = [at(low, next), at(low, here), at(high, here), at(high, next)];
          if (low[0] === 0) corners.splice(1, 1);
          else if (high[0] === 0) corners.splice(3, 1);
          this.face(...corners);
        }
        continue;
      }
      const ring = ([half, up]: readonly [number, number], [out, rise]: readonly [number, number]) => directions.map(([east, south]) => this.corner([east * half * length, up * height, south * half * width], [east * out, rise, south * out]));
      const [below, above] = [ring(low, lowLook), ring(high, highLook)];
      for (let side = 0; side < sides; side++) {
        if (low[0] > 0) this.triangle(below[side + 1], below[side], above[side]);
        if (high[0] > 0) this.triangle(below[side + 1], above[side], above[side + 1]);
      }
    }
  }

  get cornerCount(): number {
    return this.surfaces.length;
  }

  toGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.places, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    setSurface(geometry, 0);
    geometry.setAttribute('surfaceKind', new THREE.Float32BufferAttribute(this.surfaces, 1));
    geometry.setIndex(this.order);
    return geometry;
  }
}

/** Up to this many sides one sees them: a prism, not a cylinder. Not a game decision. */
const FLAT_SIDES_UP_TO = 8;
/** So many sides that a round thing of this size looks round, and no more. */
export const sidesFor = (metres: number): number => (metres < 1 ? 10 : metres < 4 ? 16 : metres < 14 ? 28 : metres < 50 ? 40 : 72);

const quarter = (steps: number) => Array.from({ length: steps + 1 }, (_, step) => (step / steps) * (Math.PI / 2));
/** Half the width at each height, both as shares of the size. */
export const OUTLINES = {
  dome: [[0, 0], [0.5, 0], ...quarter(8).slice(1).map((angle) => [0.5 * Math.cos(angle), Math.sin(angle)] as const)],
  // Widest above its foot and drawn out to a point.
  onion: [[0, 0], [0.42, 0], [0.47, 0.08], [0.5, 0.2], [0.495, 0.32], [0.46, 0.46], [0.39, 0.6], [0.29, 0.73], [0.18, 0.83], [0.08, 0.91], [0.025, 0.96], [0, 1]],
  spire: [[0, 0], [0.5, 0], [0.485, 0.18], [0.45, 0.36], [0.39, 0.54], [0.31, 0.7], [0.21, 0.84], [0.1, 0.94], [0, 1]],
  bell: [[0, 0], [0.5, 0], [0.5, 0.18], [0.42, 0.3], [0.45, 0.45], [0.34, 0.7], [0.32, 1], [0, 1]],
  petal: [[0, 0], [0.3, 0], [0.42, 0.14], [0.49, 0.3], [0.5, 0.42], [0.46, 0.56], [0.37, 0.7], [0.25, 0.83], [0.12, 0.93], [0, 1]],
} satisfies Record<string, ReadonlyArray<readonly [number, number]>>;

/** The underside of an arch over an opening, from its left foot to its right one. */
export function archOutline(arch: 'pointed' | 'round' | 'lobed' | 'flat', widthMetres: number, heightMetres: number): Array<[x: number, y: number]> {
  const half = widthMetres / 2;
  if (arch === 'flat') return [[-half, heightMetres], [half, heightMetres]];
  const STEPS = arch === 'lobed' ? 18 : 12;
  const rises = Math.min(heightMetres * 0.6, half * { round: 1, pointed: 1.25, lobed: 1.15 }[arch]);
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const along = (step / STEPS) * 2 - 1;
    // A pointed arch is two bows that meet: steeper at the feet, with a corner on top.
    const up = arch === 'round' ? Math.sqrt(1 - along * along) : 0.72 * Math.sqrt(1 - along * along) + 0.28 * (1 - Math.abs(along));
    const LOBES = 9;
    const hangs = arch === 'lobed' ? 0.07 * Math.abs(Math.cos((((along + 1) / 2) * LOBES * Math.PI) % Math.PI)) * (1 - Math.abs(along) ** 6) : 0;
    return [along * half, heightMetres - rises + rises * Math.max(0, up - hangs)];
  });
}
