// The simple city round the detailed map, read tile by tile (public/outer/) as the player gets near: the houses
// and roads of the streets round them (for the ChunkStreamer to build), water and parks, and far away a plain box for
// every house, so that the city does not end where the streets do.

import * as THREE from 'three';
import { gameFileAddress } from '../config/gameFiles';
import { buildingStyles, colourHex, scene as sceneSettings, streetStyles } from '../config/worldConfig';
import type { Area, ChunkData, RoadPiece, WaterLine } from '../schema/mapOutputSchemas';
import { outerIndexSchema, outerOverviewSchema, outerTileSchema, type OuterChunk, type OuterIndex, type OuterOverview, type OuterTile } from '../schema/outerSchemas';
import { distanceToSegment, isInsidePolygon, metresToLine, pointsFromFlat } from './geometry';
import { boxAlongLongestWall } from './houseBoxes';
import { isWithin, type Bounds } from './mapBounds';
import { buildAreasMesh } from './meshBuilders';
import { unpackChunk, unpackHouse, unpackRoads } from './outerChunk';
import { cornerOfTile, tileKeyAt, tileKeyOfChunk, tileSizeMetres, toMetres, unpackLine } from './outerPlaces';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';

const settings = sceneSettings.outerCity;

/** The far houses of one chunk among those of its tile. `kept`: where they belong, while they are out of sight. */
interface HousesOfChunk {
  first: number;
  count: number;
  kept: Float32Array | null;
}

interface LoadedTile {
  tile: OuterTile;
  corner: WorldPoint;
  chunks: Map<string, OuterChunk>;
  areas: Area[];
  waterLines: WaterLine[];
}

interface ShownTile {
  group: THREE.Group;
  farHouses: THREE.InstancedMesh | null;
  housesByChunk: Map<string, HousesOfChunk>;
}

/** One metre each way and standing on the ground, without the bottom nobody sees. The roof is darker than the walls, or a row of boxes would be one flat patch. */
function farHouseShape(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const facing = box.getAttribute('normal');
  const shades = Array.from({ length: facing.count }, (_, corner) => (facing.getY(corner) > 0 ? settings.farRoofBrightness : 1)).flatMap((shade) => [shade, shade, shade]);
  box.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  const withoutBottom = [...box.getIndex()!.array].filter((corner) => facing.getY(corner) >= 0);
  box.setIndex(withoutBottom);
  box.clearGroups();
  return box;
}
const farHouseGeometry = farHouseShape();
const farHouseMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

export class OuterCity {
  private readonly tileKeys: Set<string>;
  private readonly tiles = new Map<string, Promise<LoadedTile>>();
  /** Those of `tiles` that have arrived. */
  private readonly arrived = new Map<string, LoadedTile>();
  private readonly shown = new Map<string, ShownTile | 'under way'>();
  private readonly retryAt = new Map<string, number>();
  private wantedTiles = new Set<string>();
  /** Chunks whose streets stand: no boxes there. */
  private builtChunks: ReadonlySet<string> = new Set();
  private overviewAnswer: Promise<OuterOverview> | null = null;

  static async load(scene: THREE.Scene, detailedBounds: Bounds, raisedGround: RaisedGround): Promise<OuterCity> {
    const index = outerIndexSchema.parse(await (await fetch(gameFileAddress('outer/index.json'))).json());
    return new OuterCity(index, scene, detailedBounds, raisedGround);
  }

  private constructor(
    private readonly index: OuterIndex,
    private readonly scene: THREE.Scene,
    private readonly detailedBounds: Bounds,
    private readonly raisedGround: RaisedGround,
  ) {
    this.tileKeys = new Set(index.tileKeys);
  }

  /** How far the player can go. */
  get bounds(): Bounds {
    return this.index.bounds;
  }

  hasTile(tileKey: string): boolean {
    return this.tileKeys.has(tileKey);
  }

  hasChunk(chunkKey: string): boolean {
    return this.hasTile(tileKeyOfChunk(chunkKey));
  }

  async readTile(tileKey: string): Promise<LoadedTile> {
    const response = await fetch(gameFileAddress(`outer/${tileKey}.json`));
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    const tile = outerTileSchema.parse(await response.json());
    const corner = cornerOfTile(tileKey);
    return {
      tile,
      corner,
      chunks: new Map(tile.chunks.map((chunk) => [chunk.key, chunk])),
      areas: tile.areas.map(({ kind, outline }) => ({ kind, outline: unpackLine(outline, corner) })),
      waterLines: tile.waterLines.map(({ width, isNala, line }) => ({ widthMetres: toMetres(width), points: unpackLine(line, corner), ...(isNala ? { isNala } : {}) })),
    };
  }

  private tileFor(tileKey: string): Promise<LoadedTile> {
    let answer = this.tiles.get(tileKey);
    if (!answer) {
      answer = this.readTile(tileKey);
      this.tiles.set(tileKey, answer);
      answer.then(
        (loaded) => {
          if (this.tiles.get(tileKey) === answer) this.arrived.set(tileKey, loaded);
        },
        // Asked for anew the next time; whoever waits for it now hears of the failure.
        () => this.tiles.delete(tileKey),
      );
    }
    return answer;
  }

  /** The map data of a chunk, or null where the outer city has nothing in it. */
  async chunk(chunkKey: string): Promise<ChunkData | null> {
    const { tile, chunks } = await this.tileFor(tileKeyOfChunk(chunkKey));
    const packed = chunks.get(chunkKey);
    return packed ? unpackChunk(packed, tile) : null;
  }

  /** Only what a flat map shows of a tile. */
  async flatTile(tileKey: string): Promise<{ roads: RoadPiece[]; buildings: Array<{ footprint: number[] }> }> {
    const { tile, corner } = await (this.tiles.get(tileKey) ?? this.readTile(tileKey));
    return {
      roads: tile.chunks.flatMap((chunk) => unpackRoads(chunk.roads, tile, corner)),
      buildings: tile.chunks.flatMap((chunk) => chunk.houses.map((house) => ({ footprint: unpackLine(house, corner, 3) }))),
    };
  }

  /** The bigger roads, the parks and the water of the whole city. */
  overview(): Promise<OuterOverview> {
    this.overviewAnswer ??= fetch(gameFileAddress('outer/overview.json'))
      .then(async (response) => outerOverviewSchema.parse(await response.json()))
      .catch((error) => {
        this.overviewAnswer = null;
        throw error;
      });
    return this.overviewAnswer;
  }

  /** Call every frame. `builtChunks`: where the streets themselves are to be seen. */
  update(spot: WorldPoint, withinMetres: number, builtChunks: ReadonlySet<string>): void {
    const wanted = new Set<string>();
    for (let x = spot.x - withinMetres; x < spot.x + withinMetres + tileSizeMetres; x += tileSizeMetres) {
      for (let z = spot.z - withinMetres; z < spot.z + withinMetres + tileSizeMetres; z += tileSizeMetres) {
        const key = tileKeyAt(x, z);
        const corner = cornerOfTile(key);
        const metresAway = Math.hypot(Math.max(corner.x - spot.x, 0, spot.x - corner.x - tileSizeMetres), Math.max(corner.z - spot.z, 0, spot.z - corner.z - tileSizeMetres));
        if (this.hasTile(key) && metresAway < withinMetres) wanted.add(key);
      }
    }
    this.wantedTiles = wanted;
    for (const key of wanted) {
      if (this.shown.has(key) || (this.retryAt.get(key) ?? 0) > performance.now()) continue;
      this.shown.set(key, 'under way');
      void this.show(key);
    }
    for (const [key, shown] of this.shown) {
      if (wanted.has(key) || shown === 'under way') continue;
      this.scene.remove(shown.group);
      shown.group.traverse((part) => {
        if (part instanceof THREE.InstancedMesh) part.dispose();
        else if (part instanceof THREE.Mesh) part.geometry.dispose();
      });
      this.shown.delete(key);
      this.tiles.delete(key);
      this.arrived.delete(key);
    }

    if (builtChunks.size === this.builtChunks.size && [...builtChunks].every((key) => this.builtChunks.has(key))) return;
    const changed = [...builtChunks].filter((key) => !this.builtChunks.has(key)).concat([...this.builtChunks].filter((key) => !builtChunks.has(key)));
    this.builtChunks = new Set(builtChunks);
    for (const chunkKey of changed) {
      const shown = this.shown.get(tileKeyOfChunk(chunkKey));
      if (shown && shown !== 'under way') this.showOrHideHouses(shown, chunkKey);
    }
  }

  private async show(tileKey: string): Promise<void> {
    try {
      const loaded = await this.tileFor(tileKey);
      const group = new THREE.Group();
      group.name = `outer tile ${tileKey}`;
      if (loaded.areas.length + loaded.waterLines.length > 0) group.add(buildAreasMesh(loaded.areas, loaded.waterLines, this.raisedGround));
      const { farHouses, housesByChunk } = await this.buildFarHouses(loaded);
      if (farHouses) group.add(farHouses);
      if (!this.wantedTiles.has(tileKey)) {
        farHouses?.dispose();
        this.shown.delete(tileKey);
        this.tiles.delete(tileKey);
        this.arrived.delete(tileKey);
        return;
      }
      const shown = { group, farHouses, housesByChunk };
      for (const chunkKey of housesByChunk.keys()) this.showOrHideHouses(shown, chunkKey);
      this.scene.add(group);
      this.shown.set(tileKey, shown);
    } catch (error) {
      console.error(`Outer tile ${tileKey} failed to load`, error);
      this.shown.delete(tileKey);
      this.retryAt.set(tileKey, performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000);
    }
  }

  private async buildFarHouses({ tile, corner }: LoadedTile): Promise<Pick<ShownTile, 'farHouses' | 'housesByChunk'>> {
    const housesByChunk = new Map<string, HousesOfChunk>();
    const houseCount = tile.chunks.reduce((sum, chunk) => sum + chunk.houses.length + chunk.detailedHouses.length / 7, 0);
    if (houseCount === 0) return { farHouses: null, housesByChunk };
    const farHouses = new THREE.InstancedMesh(farHouseGeometry, farHouseMaterial, houseCount);
    farHouses.receiveShadow = false;
    const placement = new THREE.Matrix4();
    const size = new THREE.Vector3();
    const colour = new THREE.Color();
    const { floorHeightMetres } = buildingStyles;
    let house = 0;
    const addHouse = ({ x, z }: WorldPoint, lengthMetres: number, widthMetres: number, headingDegrees: number, floors: number, wallColour: string) => {
      // Its foot is a little in the ground, which may slope under it.
      const footMetres = this.raisedGround.heightAt(x, z) - settings.farHouseSinksMetres;
      size.set(lengthMetres, floors * floorHeightMetres + settings.farHouseSinksMetres, widthMetres);
      placement.makeRotationY(THREE.MathUtils.degToRad(90 - headingDegrees)).scale(size).setPosition(x, footMetres, z);
      farHouses.setMatrixAt(house, placement);
      farHouses.setColorAt(house, colour.set(colourHex(wallColour)));
      house += 1;
    };
    let housesSinceBreath = 0;
    for (const chunk of tile.chunks) {
      const first = house;
      for (const packed of chunk.houses) {
        const { floors, footprint, wallColour } = unpackHouse(packed, corner);
        const { middle, lengthMetres, widthMetres, headingDegrees } = boxAlongLongestWall(footprint);
        addHouse(middle, lengthMetres, widthMetres, headingDegrees, floors, wallColour);
      }
      for (let index = 0; index < chunk.detailedHouses.length; index += 7) {
        const [x, z, length, width, headingDegrees, floors, wallColour] = chunk.detailedHouses.slice(index, index + 7);
        addHouse({ x: corner.x + toMetres(x), z: corner.z + toMetres(z) }, toMetres(length), toMetres(width), headingDegrees, floors, tile.colours[wallColour]);
      }
      if (house > first) housesByChunk.set(chunk.key, { first, count: house - first, kept: null });
      housesSinceBreath += house - first;
      // Thousands of houses in one frame would be a jerk.
      if (housesSinceBreath < settings.farHousesPerFrame) continue;
      housesSinceBreath = 0;
      await nextFrame();
    }
    farHouses.computeBoundingSphere();
    return { farHouses, housesByChunk };
  }

  /** Makes the boxes of a chunk as small as nothing while its streets stand, and puts them back after. */
  private showOrHideHouses({ farHouses, housesByChunk }: ShownTile, chunkKey: string): void {
    const houses = housesByChunk.get(chunkKey);
    if (!farHouses || !houses) return;
    const isHidden = this.builtChunks.has(chunkKey);
    if (isHidden === (houses.kept !== null)) return;
    const { array } = farHouses.instanceMatrix;
    const [from, to] = [houses.first * 16, (houses.first + houses.count) * 16];
    if (isHidden) {
      houses.kept = (array as Float32Array).slice(from, to);
      array.fill(0, from, to);
    } else {
      array.set(houses.kept!, from);
      houses.kept = null;
    }
    farHouses.instanceMatrix.addUpdateRange(from, to - from);
    farHouses.instanceMatrix.needsUpdate = true;
  }

  /** Parks and water of the tiles within reach of a spot. */
  areasNear(spot: WorldPoint, reachMetres: number): Pick<LoadedTile, 'areas' | 'waterLines'> {
    const keys = new Set([-reachMetres, reachMetres].flatMap((east) => [-reachMetres, reachMetres].map((south) => tileKeyAt(spot.x + east, spot.z + south))));
    const near = [...keys].flatMap((key) => this.arrived.get(key) ?? []);
    return { areas: near.flatMap((loaded) => loaded.areas), waterLines: near.flatMap((loaded) => loaded.waterLines) };
  }

  /**
   * How deep the water is here; 0 on dry land and on a road over the water (`roadsNear`: only asked for in the water). It gets deeper
   * bit by bit away from the bank and the road, so whoever falls in can always wade out again.
   */
  waterDepthAt(spot: WorldPoint, roadsNear: () => RoadPiece[]): number {
    if (isWithin(this.detailedBounds, spot)) return 0;
    const loaded = this.arrived.get(tileKeyAt(spot.x, spot.z));
    if (!loaded) return 0;
    let metresFromDryLand = 0;
    for (const { kind, outline } of loaded.areas) {
      if (kind !== 'water') continue;
      const corners = pointsFromFlat(outline);
      if (!isInsidePolygon(spot.x, spot.z, corners)) continue;
      const banks = corners.map((start, index) => ({ start, end: corners[(index + 1) % corners.length] })).filter(({ start, end }) => !this.isWhereATileEnds(start, end, loaded.corner));
      metresFromDryLand = Math.max(metresFromDryLand, Math.min(...banks.map(({ start, end }) => distanceToSegment(spot.x, spot.z, start, end))));
    }
    for (const { widthMetres, points } of loaded.waterLines) metresFromDryLand = Math.max(metresFromDryLand, widthMetres / 2 - metresToLine(spot, points));
    if (metresFromDryLand <= 0) return 0;
    for (const { kind, widthMetres, points } of roadsNear()) {
      const roadWithDustMetres = widthMetres + streetStyles.roadSurface.shoulder.extraWidthMetres[kind];
      metresFromDryLand = Math.min(metresFromDryLand, metresToLine(spot, points) - roadWithDustMetres / 2);
    }
    return Math.min(settings.water.deepestMetres, Math.max(0, metresFromDryLand) * settings.water.deeperPerMetre);
  }

  /** Water that goes on in the next tile has a straight cut there, not a bank. */
  private isWhereATileEnds(start: WorldPoint, end: WorldPoint, corner: WorldPoint): boolean {
    const { minX, maxX, minZ, maxZ } = this.detailedBounds;
    const ROUNDING_METRES = 0.11;
    const isAlong = (one: number, other: number, cuts: number[]) => cuts.some((cut) => Math.abs(one - cut) < ROUNDING_METRES && Math.abs(other - cut) < ROUNDING_METRES);
    return isAlong(start.x, end.x, [corner.x, corner.x + tileSizeMetres, minX, maxX]) || isAlong(start.z, end.z, [corner.z, corner.z + tileSizeMetres, minZ, maxZ]);
  }
}
