// The famous places one can walk into (India Gate, the Red Fort...), the metro stations above the ground and the stations
// of the railway: read, built and thrown away as the player comes and goes. Until one is built, and from afar, its simple
// shape stands there (landmarkMeshes.ts). What they are made of is in data/famous/, one file each, which nobody downloads
// who never goes there.

import * as THREE from 'three';
import { landmarks, parseDataFile, scene as sceneSettings } from '../config/worldConfig';
import { waitForAtStartup } from '../game/startupWork';
import { famousGroupsSchema, famousPlaceSchema, type FamousGroups } from '../schema/famousPlaceSchema';
import type { Flyover } from '../schema/mapOutputSchemas';
import { keepOnlyOnTheCard } from './cardMemory';
import type { CityDistricts } from './cityDistricts';
import { MovingParts } from './movingParts';
import { FamousBuilder, type BuiltPlace, type FamousPart, type HighWall } from './famousBuilder';
import { isInsidePolygon } from './geometry';
import type { GrownTrees, TreeSpot } from './grownTrees';
import { paintedMaterial } from './landmarkMeshes';
import { describeStation, type DescribedStation, type MetroStation, type StationSign } from './metroStationShape';
import { toWorld, type WorldPoint } from './projection';
import { describeRailwayStation, type DescribedRailwayStation, type RailwayStation } from './railwayStationShape';
import { STEPS_UP_AT_MOST_METRES, type RaisedGround } from './raisedGround';
import { buildSignsMesh, disposeSigns } from './signs';
import { surfaceMaterial } from './surfaces';

const settings = sceneSettings.famousPlaces;

/** One file for each kind of landmarks.json → famousPlaces, and the parts they share; each is downloaded when it is first asked for. */
const files = import.meta.glob<{ default: unknown }>('../../data/famous/*.json');
export async function readPlaceFile(name: string): Promise<unknown> {
  const read = files[`../../data/famous/${name}.json`];
  if (!read) throw new Error(`data/famous/${name}.json is missing`);
  return (await read()).default;
}

let sharedGroups: Promise<FamousGroups> | null = null;
const readSharedGroups = () => (sharedGroups ??= readPlaceFile('shared').then((contents) => parseDataFile('data/famous/shared.json', famousGroupsSchema, contents).groups));

const STATION_FILE = 'metro-station';
const RAILWAY_FILE = 'railway-station';
export const lampMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
export const clearMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: settings.clearOpacity, depthWrite: false });

/** Stations are full of lamps: after dark everything in them shines a little in its own colour. */
export const stationMaterial = surfaceMaterial('plaster', { vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0 }, { shinesInItsColour: true });
/** `litShare` is 0 by day and 1 at night. */
export function lightStations(litShare: number): void {
  stationMaterial.emissiveIntensity = litShare * settings.stationGlowAtNight;
}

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
  /** Each has a picture of its own. */
  boards: THREE.Mesh[];
  moving: MovingParts;
  /** Only a metro station has it. */
  station: DescribedStation | null;
  railwayStation: DescribedRailwayStation | null;
  /** Seen from above, on the map, where the grown trees are not drawn. */
  treeCards: THREE.Mesh | null;
}

interface Place extends WorldPoint {
  name: string;
  /** Of data/famous/. */
  kind: string;
  /** What its simple shape goes by (landmarkMeshes.ts). */
  simpleName: string;
  station?: MetroStation;
  railwayStation?: RailwayStation;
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
    simpleName: kind,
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
    /** The metro's viaducts that come this close to a spot. */
    private readonly viaductsNear: (spot: WorldPoint, withinMetres: number) => Flyover[],
  ) {}

  /** From now on these are built too when the player comes near. */
  addStations(stations: MetroStation[], railwayStations: RailwayStation[]): void {
    for (const railwayStation of railwayStations) {
      if (this.places.some(({ simpleName }) => simpleName === railwayStation.key)) continue;
      const { key: simpleName, name, x, z, reachMetres } = railwayStation;
      this.places.push({ name, kind: RAILWAY_FILE, simpleName, railwayStation, x, z, headingDegrees: 0, reachMetres, standing: null, retryAt: 0 });
    }
    for (const station of stations) {
      if (this.places.some(({ simpleName }) => simpleName === station.key)) continue;
      const { key: simpleName, name, x, z, headingDegrees } = station;
      this.places.push({ name, kind: STATION_FILE, simpleName, station, x, z, headingDegrees, reachMetres: landmarks.metroStations.lengthMetres / 2, standing: null, retryAt: 0 });
    }
  }

  /** Whoever starts inside one must find its floor there. */
  beReadyAt(start: WorldPoint): void {
    for (const place of this.places) if (this.metresFrom(place, start) < 0 && !place.standing) waitForAtStartup(this.build(place));
  }

  /** To the edge of its ground; below 0 on it. */
  private metresFrom(place: Place, { x, z }: WorldPoint): number {
    return Math.hypot(place.x - x, place.z - z) - place.reachMetres;
  }

  /** Call every frame. */
  update(spot: WorldPoint, isSeenFromAbove: boolean, secondsPassed: number): void {
    for (const place of this.places) {
      const metres = this.metresFrom(place, spot);
      const { standing } = place;
      if (standing === null) {
        if (metres < (place.station || place.railwayStation ? settings.stationsBuiltWithinMetres : settings.builtWithinMetres) && performance.now() > place.retryAt) void this.build(place);
        continue;
      }
      if (standing === 'under way') continue;
      if (metres > settings.forgottenBeyondMetres) {
        this.forget(place, standing);
        continue;
      }
      standing.moving.update(secondsPassed, metres < settings.fineWithinMetres);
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
    group.name = `famous place ${place.name}`;
    try {
      const { x, z, reachMetres } = place;
      const box = { minX: x - reachMetres, maxX: x + reachMetres, minZ: z - reachMetres, maxZ: z + reachMetres };
      const [contents, shared] = await Promise.all([readPlaceFile(place.kind), readSharedGroups(), this.districts.whenReady(box)]);
      const described = parseDataFile(`data/famous/${place.kind}.json`, famousPlaceSchema, contents);
      const station = place.station ? describeStation(place.station, described.things, this.viaductsNear(place, reachMetres), this.ground) : null;
      const railwayStation = place.railwayStation ? describeRailwayStation(place.railwayStation, (alongX, alongZ) => this.ground.dryLandAt(alongX, alongZ)) : null;
      const withSigns = station ?? railwayStation;
      const parts: FamousPart[] = withSigns?.parts ?? [{ things: described.things, from: new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(90 - place.headingDegrees)).setPosition(x, this.ground.heightAt(x, z), z) }];
      this.scene.add(group);
      const fineParts: THREE.Mesh[] = [];
      const built = await new FamousBuilder(place.name, { ...shared, ...described.groups }, withSigns?.colours).build(parts, nextFrame, ({ shape, isFine, isLit, isClear }) => {
        const mesh = new THREE.Mesh(shape, isLit ? lampMaterial : isClear ? clearMaterial : withSigns ? stationMaterial : paintedMaterial);
        mesh.matrixAutoUpdate = false;
        mesh.castShadow = !isFine && !isClear;
        mesh.receiveShadow = true;
        if (isFine) fineParts.push(mesh);
        keepOnlyOnTheCard([mesh]);
        group.add(mesh);
      });
      const boards = withSigns ? this.hangSigns(withSigns.signs, group, fineParts) : [];
      const cards = await this.trees.farCards(built.trees);
      if (cards) {
        cards.mesh.visible = false;
        group.add(cards.mesh);
      }
      this.ground.addFloors(built.floors);
      place.standing = { ...built, group, fineParts, boards, station, railwayStation, moving: new MovingParts(built.doors, built.escalators, group), treeCards: cards?.mesh ?? null };
      this.whenTreesChange();
    } catch (error) {
      console.error(`${place.name} failed to load; its simple shape stays`, error);
      this.scene.remove(group);
      place.standing = null;
      place.retryAt = performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000;
    }
  }

  /** The big ones outside are seen from afar, the many inside only from close by. */
  private hangSigns(signs: StationSign[], group: THREE.Group, fineParts: THREE.Mesh[]): THREE.Mesh[] {
    const isBig = ({ widthMetres }: StationSign) => widthMetres >= landmarks.metroStations.bigSignsFromMetres;
    return ([[signs.filter(isBig), false], [signs.filter((sign) => !isBig(sign)), true]] as const).flatMap(([some, isFine]) => {
      const mesh = buildSignsMesh(some, () => 0);
      if (!mesh) return [];
      mesh.geometry.computeBoundingSphere();
      if (isFine) fineParts.push(mesh);
      group.add(mesh);
      return [mesh];
    });
  }

  private forget(place: Place, standing: Standing): void {
    this.scene.remove(standing.group);
    for (const part of standing.group.children) if (part instanceof THREE.Mesh) part.geometry.dispose();
    for (const board of standing.boards) disposeSigns(board);
    standing.moving.dispose();
    this.ground.removeFloors(standing.floors);
    place.standing = null;
    this.whenTreesChange();
  }

  private standingPlaces(): Standing[] {
    return this.places.flatMap(({ standing }) => (standing && standing !== 'under way' ? [standing] : []));
  }

  /** Those whose simple shape must not be drawn. */
  builtNames(): ReadonlySet<string> {
    return new Set(this.places.filter(({ standing }) => standing && standing !== 'under way').map(({ simpleName }) => simpleName));
  }

  treeSpots(): TreeSpot[] {
    return this.standingPlaces().flatMap(({ trees }) => trees);
  }

  private wallsAround({ x, z }: WorldPoint, reachMetres: number): HighWall[] {
    return this.standingPlaces().flatMap(({ walls, moving }) => [...walls.filter((wall) => x > wall.minX - reachMetres && x < wall.maxX + reachMetres && z > wall.minZ - reachMetres && z < wall.maxZ + reachMetres), ...moving.wallsAround({ x, z }, reachMetres)]);
  }

  /** The metro station whose ground somebody is on, or this close to. */
  stationNear(spot: WorldPoint, withinMetres: number): { station: DescribedStation; moving: MovingParts } | null {
    let nearest: { station: DescribedStation; moving: MovingParts; metres: number } | null = null;
    for (const place of this.places) {
      const { standing } = place;
      if (!standing || standing === 'under way' || !standing.station) continue;
      const metres = this.metresFrom(place, spot);
      if (metres < withinMetres && metres < (nearest?.metres ?? Infinity)) nearest = { station: standing.station, moving: standing.moving, metres };
    }
    return nearest;
  }

  /** The railway station somebody is at, if any. */
  railwayStationNear(spot: WorldPoint, withinMetres: number): DescribedRailwayStation | null {
    for (const place of this.places) {
      const { standing } = place;
      if (standing && standing !== 'under way' && standing.railwayStation && this.metresFrom(place, spot) < withinMetres) return standing.railwayStation;
    }
    return null;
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
