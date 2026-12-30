// The famous places one can walk into (India Gate, the Red Fort...): read, built and thrown away as the player comes and
// goes. Until one is built, and from afar, its simple shape stands there (landmarkMeshes.ts). What they are made of is in
// data/famous/, one file each, which nobody downloads who never goes there.

import * as THREE from 'three';
import { landmarks, parseDataFile, scene as sceneSettings } from '../config/worldConfig';
import { waitForAtStartup } from '../game/startupWork';
import { famousGroupsSchema, famousPlaceSchema, type FamousGroups } from '../schema/famousPlaceSchema';
import { keepOnlyOnTheCard } from './cardMemory';
import type { CityDistricts } from './cityDistricts';
import { FamousBuilder, type BuiltPlace, type HighWall } from './famousBuilder';
import { isInsidePolygon } from './geometry';
import type { GrownTrees, TreeSpot } from './grownTrees';
import { paintedMaterial } from './landmarkMeshes';
import { toWorld, type WorldPoint } from './projection';
import { STEPS_UP_AT_MOST_METRES, type RaisedGround } from './raisedGround';

const settings = sceneSettings.famousPlaces;

/** One file for each kind of landmarks.json → famousPlaces, and the parts they share; each is downloaded when it is first asked for. */
const files = import.meta.glob<{ default: unknown }>('../../data/famous/*.json');
async function readFile(name: string): Promise<unknown> {
  const read = files[`../../data/famous/${name}.json`];
  if (!read) throw new Error(`data/famous/${name}.json is missing`);
  return (await read()).default;
}

let sharedGroups: Promise<FamousGroups> | null = null;
const readSharedGroups = () => (sharedGroups ??= readFile('shared').then((contents) => parseDataFile('data/famous/shared.json', famousGroupsSchema, contents).groups));

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Whoever stands somewhere: people are this high, for beams over their heads. Not a game decision. */
const PERSON_METRES = 1.75;
/** What is higher over the feet than this is a roof. Not a game decision. */
const ROOF_FROM_METRES = 1.9;
/** Wheels climb no more than a kerb, and no stairs. Not a game decision. */
const WHEELS_CLIMB_METRES = 0.2;
/** Thinner things do not push the camera about. Not a game decision. */
const CAMERA_PASSES_METRES = 1.3;

interface Standing extends BuiltPlace {
  group: THREE.Group;
  fineParts: THREE.Mesh[];
  /** Seen from above, on the map, where the grown trees are not drawn. */
  treeCards: THREE.Mesh | null;
}

interface Place extends WorldPoint {
  name: string;
  kind: string;
  headingDegrees: number;
  /** From its middle to the furthest corner of its ground. */
  reachMetres: number;
  standing: Standing | 'under way' | null;
  retryAt: number;
}

export class FamousPlaces {
  private readonly places: Place[] = landmarks.famousPlaces.places.map(({ name, kind, lat, lon, headingDegrees, groundMetres: [along, across] }) => ({
    name,
    kind,
    ...toWorld(lat, lon),
    headingDegrees,
    reachMetres: Math.hypot(along, across) / 2,
    standing: null,
    retryAt: 0,
  }));

  constructor(
    private readonly scene: THREE.Scene,
    private readonly ground: RaisedGround,
    private readonly districts: CityDistricts,
    private readonly trees: GrownTrees,
    /** Its trees came or went. */
    private readonly whenTreesChange: () => void,
  ) {}

  /** Whoever starts inside one must find its floor there. */
  beReadyAt(start: WorldPoint): void {
    for (const place of this.places) if (this.metresFrom(place, start) < 0 && !place.standing) waitForAtStartup(this.build(place));
  }

  /** To the edge of its ground; below 0 on it. */
  private metresFrom(place: Place, { x, z }: WorldPoint): number {
    return Math.hypot(place.x - x, place.z - z) - place.reachMetres;
  }

  /** Call every frame. */
  update(spot: WorldPoint, isSeenFromAbove: boolean): void {
    for (const place of this.places) {
      const metres = this.metresFrom(place, spot);
      const { standing } = place;
      if (standing === null) {
        if (metres < settings.builtWithinMetres && performance.now() > place.retryAt) void this.build(place);
        continue;
      }
      if (standing === 'under way') continue;
      if (metres > settings.forgottenBeyondMetres) {
        this.forget(place, standing);
        continue;
      }
      if (standing.treeCards) standing.treeCards.visible = isSeenFromAbove;
      for (const part of standing.fineParts) {
        const { center, radius } = part.geometry.boundingSphere!;
        part.visible = Math.hypot(center.x - spot.x, center.z - spot.z) < radius + settings.fineWithinMetres;
      }
    }
  }

  private async build(place: Place): Promise<void> {
    place.standing = 'under way';
    const group = new THREE.Group();
    group.name = `famous place ${place.kind}`;
    try {
      const { x, z, reachMetres } = place;
      const box = { minX: x - reachMetres, maxX: x + reachMetres, minZ: z - reachMetres, maxZ: z + reachMetres };
      const [contents, shared] = await Promise.all([readFile(place.kind), readSharedGroups(), this.districts.whenReady(box)]);
      const described = parseDataFile(`data/famous/${place.kind}.json`, famousPlaceSchema, contents);
      const from = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(90 - place.headingDegrees)).setPosition(x, this.ground.heightAt(x, z), z);
      this.scene.add(group);
      const fineParts: THREE.Mesh[] = [];
      const built = await new FamousBuilder(place.kind, { ...shared, ...described.groups }).build(described, from, nextFrame, ({ shape, isFine }) => {
        const mesh = new THREE.Mesh(shape, paintedMaterial);
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = !isFine;
        mesh.receiveShadow = true;
        if (isFine) fineParts.push(mesh);
        keepOnlyOnTheCard([mesh]);
        group.add(mesh);
      });
      const cards = await this.trees.farCards(built.trees);
      if (cards) {
        cards.mesh.visible = false;
        group.add(cards.mesh);
      }
      this.ground.addFloors(built.floors);
      place.standing = { ...built, group, fineParts, treeCards: cards?.mesh ?? null };
      this.whenTreesChange();
    } catch (error) {
      console.error(`${place.name} failed to load; its simple shape stays`, error);
      this.scene.remove(group);
      place.standing = null;
      place.retryAt = performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000;
    }
  }

  private forget(place: Place, standing: Standing): void {
    this.scene.remove(standing.group);
    for (const part of standing.group.children) if (part instanceof THREE.Mesh) part.geometry.dispose();
    this.ground.removeFloors(standing.floors);
    place.standing = null;
    this.whenTreesChange();
  }

  private standingPlaces(): Standing[] {
    return this.places.flatMap(({ standing }) => (standing && standing !== 'under way' ? [standing] : []));
  }

  /** The kinds whose simple shape must not be drawn. */
  builtKinds(): ReadonlySet<string> {
    return new Set(this.places.filter(({ standing }) => standing && standing !== 'under way').map(({ kind }) => kind));
  }

  treeSpots(): TreeSpot[] {
    return this.standingPlaces().flatMap(({ trees }) => trees);
  }

  private wallsAround({ x, z }: WorldPoint, reachMetres: number): HighWall[] {
    return this.standingPlaces().flatMap(({ walls }) => walls.filter((wall) => x > wall.minX - reachMetres && x < wall.maxX + reachMetres && z > wall.minZ - reachMetres && z < wall.maxZ + reachMetres));
  }

  /** What stops somebody at a spot, whose feet are this high. */
  wallsForFeet(feet: { x: number; y: number; z: number }, reachMetres: number): WorldPoint[][] {
    return this.wallsAround(feet, reachMetres)
      .filter(({ bottomMetres, topMetres }) => topMetres > feet.y + STEPS_UP_AT_MOST_METRES && bottomMetres < feet.y + PERSON_METRES)
      .map(({ outline }) => outline);
  }

  wallsForWheels(wheels: { x: number; y: number; z: number }, reachMetres: number): WorldPoint[][] {
    return this.wallsAround(wheels, reachMetres)
      .filter(({ bottomMetres, topMetres }) => topMetres > wheels.y + WHEELS_CLIMB_METRES && bottomMetres < wheels.y + PERSON_METRES)
      .map(({ outline }) => outline);
  }

  /** The walls the camera must not end up behind. */
  wallsForCamera(spot: WorldPoint, reachMetres: number): HighWall[] {
    return this.wallsAround(spot, reachMetres).filter(({ minX, maxX, minZ, maxZ }) => Math.max(maxX - minX, maxZ - minZ) > CAMERA_PASSES_METRES);
  }

  /** How high the roof over somebody is; Infinity under the open sky. */
  ceilingAbove(feet: { x: number; y: number; z: number }): number {
    const roofs = this.wallsAround(feet, 0).filter(({ bottomMetres, outline }) => bottomMetres > feet.y + ROOF_FROM_METRES && isInsidePolygon(feet.x, feet.z, outline));
    return Math.min(Infinity, ...roofs.map(({ bottomMetres }) => bottomMetres));
  }
}
