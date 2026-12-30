// The houses of the outer city from afar: their real outline pulled up to their height, with windows painted on. One mesh
// for a whole tile, so a thousand houses are one instruction to the graphics card.
// Numbers: data/config/scene.json → outerCity → farHouses.

import * as THREE from 'three';
import { buildingStyles, colourHex, scene as sceneSettings } from '../config/worldConfig';
import { PartsByChunk } from './partsByChunk';
import type { WorldPoint } from './projection';
import { SeededRandom } from './seededRandom';

const settings = sceneSettings.outerCity;
const { windows } = settings;

export interface FarHouse {
  chunkKey: string;
  outline: WorldPoint[];
  floors: number;
  wallColour: string;
  /** Left out = the wall's own, darker. */
  roofColour?: string;
}

/** So many windows across and floors up before the picture repeats, and dots for each. Not a game decision. */
const [REPEATS_AFTER, DOTS] = [8, 32];

/** White walls, which take the colour of their house, with windows; and the same with only those that are lit at night. */
function drawWindows(): { byDay: THREE.CanvasTexture; byNight: THREE.CanvasTexture } {
  const random = new SeededRandom('far-windows');
  const [day, night] = [0, 1].map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = REPEATS_AFTER * DOTS;
    return canvas.getContext('2d')!;
  });
  day.fillStyle = '#fff';
  night.fillStyle = '#000';
  for (const picture of [day, night]) picture.fillRect(0, 0, REPEATS_AFTER * DOTS, REPEATS_AFTER * DOTS);
  for (let floor = 0; floor < REPEATS_AFTER; floor++) {
    // The edge of the floor above.
    day.fillStyle = colourHex(windows.floorEdgeColour);
    day.fillRect(0, floor * DOTS, REPEATS_AFTER * DOTS, 2);
    for (let bay = 0; bay < REPEATS_AFTER; bay++) {
      if (random.next() >= windows.share) continue;
      const [width, height] = [windows.widthShare, windows.heightShare].map((share) => share * DOTS * random.between(0.85, 1.15));
      const [left, top] = [(bay + 0.5) * DOTS - width / 2, (floor + 0.45) * DOTS - height / 2];
      day.fillStyle = colourHex(windows.sillColour);
      day.fillRect(left - 1, top - 2, width + 2, height + 4);
      day.fillStyle = colourHex(random.pick(windows.glassColours));
      day.fillRect(left, top, width, height);
      if (random.next() >= windows.litShare) continue;
      night.fillStyle = colourHex(random.pick(windows.litColours));
      night.fillRect(left, top, width, height);
    }
  }
  const [byDay, byNight] = [day, night].map(({ canvas }) => {
    const picture = new THREE.CanvasTexture(canvas);
    picture.colorSpace = THREE.SRGBColorSpace;
    picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
    picture.repeat.setScalar(1 / REPEATS_AFTER);
    picture.anisotropy = 4;
    return picture;
  });
  return { byDay, byNight };
}

const { byDay, byNight } = drawWindows();
const farHouseMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, map: byDay, emissive: 0xffffff, emissiveMap: byNight, emissiveIntensity: 0 });

/** `litShare` is 0 by day and 1 at night. */
export function lightFarWindows(litShare: number): void {
  farHouseMaterial.emissiveIntensity = litShare * windows.brightness;
}

const colours = new Map<string, number[]>();
/** As bytes, in the light the graphics card reckons with. */
function bytesOf(colourName: string, brightness: number): number[] {
  const key = `${colourName} ${brightness}`;
  if (!colours.has(key)) colours.set(key, new THREE.Color(colourHex(colourName)).multiplyScalar(brightness).toArray().map((share) => Math.round(share * 255)));
  return colours.get(key)!;
}

/** Collects houses, then makes them one mesh. Places are kept small by counting from `corner`. */
export class FarHouses {
  private readonly places: number[] = [];
  private readonly facings: number[] = [];
  private readonly colours: number[] = [];
  private readonly picturePlaces: number[] = [];
  private readonly triangles: number[] = [];
  private readonly chunks: Array<{ key: string; from: number; to: number }> = [];

  constructor(
    private readonly corner: WorldPoint,
    private readonly heightAt: (x: number, z: number) => number,
  ) {}

  add({ chunkKey, outline, floors, wallColour, roofColour }: FarHouse): void {
    const from = this.triangles.length;
    const around = isClockwise(outline) ? [...outline].reverse() : outline;
    const grounds = around.map(({ x, z }) => this.heightAt(x, z));
    const foot = Math.min(...grounds) - settings.farHouseSinksMetres;
    const street = grounds.reduce((sum, metres) => sum + metres, 0) / grounds.length;
    const top = street + floors * buildingStyles.floorHeightMetres + settings.farRoofEdgeMetres;
    // Another part of the picture for every house, or whole streets would have the same windows lit.
    const [slideAcross, slideUp] = [Math.abs(Math.round(outline[0].x * 3)) % REPEATS_AFTER, Math.abs(Math.round(outline[0].z * 3)) % REPEATS_AFTER];
    const wall = bytesOf(wallColour, 1);
    const roof = roofColour ? bytesOf(roofColour, 1) : bytesOf(wallColour, settings.farRoofBrightness);
    const vertical = (metres: number) => slideUp + (metres - street) / buildingStyles.floorHeightMetres;
    around.forEach((start, index) => {
      const end = around[(index + 1) % around.length];
      const metres = Math.hypot(end.x - start.x, end.z - start.z);
      if (metres < 0.05) return;
      const [facingX, facingZ] = [-(end.z - start.z) / metres, (end.x - start.x) / metres];
      // Whole windows only; a wall too short for one shows the plain edge of the picture.
      const windowCount = Math.round(metres / windows.everyMetres);
      const first = this.places.length / 3;
      for (const [{ x, z }, across, up] of [[start, 0, foot], [end, windowCount, foot], [end, windowCount, top], [start, 0, top]] as const) this.addCorner(x, up, z, [facingX, 0, facingZ], wall, slideAcross + across, vertical(up));
      this.triangles.push(first, first + 1, first + 2, first, first + 2, first + 3);
    });
    const first = this.places.length / 3;
    // At the corner between four windows the picture is plain wall.
    for (const { x, z } of around) this.addCorner(x, top - settings.farRoofEdgeMetres, z, [0, 1, 0], roof, 0.02, 0.2);
    const flat = around.map(({ x, z }) => new THREE.Vector2(x, z));
    for (const [one, two, three] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      const looksUp = (flat[two].y - flat[one].y) * (flat[three].x - flat[one].x) > (flat[two].x - flat[one].x) * (flat[three].y - flat[one].y);
      this.triangles.push(first + one, first + (looksUp ? two : three), first + (looksUp ? three : two));
    }
    const last = this.chunks.at(-1);
    if (last?.key === chunkKey) last.to = this.triangles.length;
    else this.chunks.push({ key: chunkKey, from, to: this.triangles.length });
  }

  private addCorner(x: number, y: number, z: number, facing: [number, number, number], colour: number[], across: number, up: number): void {
    this.places.push(x - this.corner.x, y, z - this.corner.z);
    this.facings.push(...facing.map((share) => Math.round(share * 127)), 0);
    this.colours.push(...colour, 255);
    this.picturePlaces.push(THREE.DataUtils.toHalfFloat(across), THREE.DataUtils.toHalfFloat(up));
  }

  finish(): { mesh: THREE.Mesh; parts: PartsByChunk } | null {
    if (this.triangles.length === 0) return null;
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(this.places, 3));
    shape.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.facings), 4, true));
    shape.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.colours), 4, true));
    shape.setAttribute('uv', new THREE.Float16BufferAttribute(new Uint16Array(this.picturePlaces), 2));
    const triangles = new THREE.Uint32BufferAttribute(this.triangles, 1);
    shape.setIndex(triangles);
    const mesh = new THREE.Mesh(shape, farHouseMaterial);
    mesh.position.set(this.corner.x, 0, this.corner.z);
    shape.computeBoundingSphere();
    const parts = new PartsByChunk(triangles);
    for (const { key, from, to } of this.chunks) parts.add(key, from, to);
    return { mesh, parts };
  }
}

/** Seen from above, with x to the right and z down. */
function isClockwise(outline: WorldPoint[]): boolean {
  return outline.reduce((sum, { x, z }, index) => sum + x * outline[(index + 1) % outline.length].z - outline[(index + 1) % outline.length].x * z, 0) > 0;
}
