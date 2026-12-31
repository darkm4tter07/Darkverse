// The simple city round the detailed map, read tile by tile (public/outer/) as the player gets near: the houses
// and roads of the streets round them (for the ChunkStreamer to build), water and parks, and far away simple houses,
// roads and trees, so that the city does not end where the streets do.

import * as THREE from 'three';
import { gameFileAddress } from '../config/gameFiles';
import { landmarks, mapArea, scene as sceneSettings } from '../config/worldConfig';
import type { Area, ChunkData, RoadPiece, WaterLine } from '../schema/mapOutputSchemas';
import { outerOverviewSchema, outerTileSchema, type OuterChunk, type OuterIndex, type OuterOverview, type OuterTile } from '../schema/outerSchemas';
import { keepOnlyOnTheCard } from './cardMemory';
import { FarHouses } from './farHouses';
import { buildFarRoads } from './farRoads';
import { boxAround, rectangle, type Box } from './geometry';
import { canopyColour, type GrownTrees, type TreeSpot } from './grownTrees';
import { cellsPerTileSide, coverPictures, GroundCoverPicture, treesOfChunk, unpackCover } from './groundCover';
import { stationsInTile, type MetroStation } from './metroStationShape';
import { railwayStationsInTile, type RailwayStation } from './railwayStationShape';
import { buildLandmarks, SLEEPERS, solidsOfLandmarks } from './landmarkMeshes';
import type { CityDistricts } from './cityDistricts';
import type { Bounds } from './mapBounds';
import { buildAreasMesh, buildWaterGroup } from './meshBuilders';
import { emptyOuterChunk, unpackChunk, unpackHouse, unpackRoads } from './outerChunk';
import { chunksPerTileSide, cornerOfTile, tileKeyAt, tileKeyOfChunk, tileSizeMetres, toMetres, unpackLine } from './outerPlaces';
import { PartsByChunk } from './partsByChunk';
import type { WorldPoint } from './projection';
import type { RaisedGround } from './raisedGround';
import { groupsOf } from './roadDetails';
import { NUMBERS_PER_CARD } from './standIns';

const settings = sceneSettings.outerCity;

interface LoadedTile {
  tile: OuterTile;
  corner: WorldPoint;
  chunks: Map<string, OuterChunk>;
  /** What grows on each square (groundCover.ts). */
  cover: Uint8Array;
  /** What stands there that nobody gets through, beside the houses. */
  solids: Array<{ outline: WorldPoint[] } & Box>;
  areas: Area[];
  waterLines: WaterLine[];
}

interface ShownTile {
  group: THREE.Group;
  /** What stands in for the streets of single chunks. */
  standIns: PartsByChunk[];
}

function disposeOf(group: THREE.Group): void {
  group.traverse((part) => {
    // Its shape is shared by every tile, only its places are its own.
    if (part instanceof THREE.InstancedMesh) part.dispose();
    else if (part instanceof THREE.Mesh || part instanceof THREE.LineSegments) part.geometry.dispose();
  });
}

function isWithin(mesh: THREE.InstancedMesh, spot: WorldPoint, metres: number): boolean {
  if (!mesh.boundingSphere) mesh.computeBoundingSphere();
  const { center, radius } = mesh.boundingSphere!;
  return Math.hypot(center.x - spot.x, center.z - spot.z) < radius + metres;
}

/** What stands at the edge of a tile looks this far over it for the ground. Not a game decision. */
const LAND_BESIDE_TILE_METRES = 60;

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

  private readonly coverPicture: GroundCoverPicture;
  /** A tile has arrived, and these stand in it. */
  whenStationsArrive: ((stations: MetroStation[], railwayStations: RailwayStation[]) => void) | null = null;
  /** The far trees are cards with pictures of the grown ones, which the streets have (chunkStreamer.ts). */
  trees: GrownTrees | null = null;

  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly index: OuterIndex,
    private readonly scene: THREE.Scene,
    private readonly raisedGround: RaisedGround,
    private readonly districts: CityDistricts,
  ) {
    this.tileKeys = new Set(index.tileKeys);
    this.coverPicture = new GroundCoverPicture(renderer, index.farCover, mapArea.chunkSizeMetres);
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
      cover: unpackCover(tile.cover, cellsPerTileSide ** 2),
      solids: solidsOfLandmarks(tile, corner).map((outline) => ({ outline, ...boxAround(outline) })),
      areas: tile.areas.map(({ kind, outline }) => ({ kind, outline: unpackLine(outline, corner) })),
      waterLines: tile.waterLines.map(({ width, isNala, line }) => ({ widthMetres: toMetres(width), points: unpackLine(line, corner), ...(isNala ? { isNala } : {}) })),
    };
  }

  /** With the land under it: nothing can be put on ground whose height nobody knows. */
  private async readTileAndLand(tileKey: string): Promise<LoadedTile> {
    const { x, z } = cornerOfTile(tileKey);
    const [tile] = await Promise.all([this.readTile(tileKey), this.districts.whenReady({ minX: x - LAND_BESIDE_TILE_METRES, maxX: x + tileSizeMetres + LAND_BESIDE_TILE_METRES, minZ: z - LAND_BESIDE_TILE_METRES, maxZ: z + tileSizeMetres + LAND_BESIDE_TILE_METRES })]);
    return tile;
  }

  private tileFor(tileKey: string): Promise<LoadedTile> {
    let answer = this.tiles.get(tileKey);
    if (!answer) {
      answer = this.readTileAndLand(tileKey);
      this.tiles.set(tileKey, answer);
      answer.then(
        (loaded) => {
          if (this.tiles.get(tileKey) === answer) this.arrived.set(tileKey, loaded);
          this.whenStationsArrive?.(stationsInTile(loaded.tile), railwayStationsInTile(loaded.tile));
        },
        // Asked for anew the next time; whoever waits for it now hears of the failure.
        () => this.tiles.delete(tileKey),
      );
    }
    return answer;
  }

  /** The map data of a chunk. */
  async chunk(chunkKey: string): Promise<ChunkData> {
    const { tile, chunks, cover } = await this.tileFor(tileKeyOfChunk(chunkKey));
    return unpackChunk(chunks.get(chunkKey) ?? emptyOuterChunk(chunkKey), tile, cover);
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

  /** Call every frame. `builtChunks`: where the streets themselves are to be seen. `builtLandmarks`: the names of what stands there in full (famousPlaces.ts). */
  update(spot: WorldPoint, withinMetres: number, builtChunks: ReadonlySet<string>, builtLandmarks: ReadonlySet<string>): void {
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
    coverPictures.coverCentre.value.set(spot.x, spot.z);
    for (const { group } of this.standing()) {
      for (const part of group.children) {
        if (part.name === SLEEPERS) part.visible = isWithin(part as THREE.InstancedMesh, spot, landmarks.tracks.sleepers.shownWithinMetres);
        else if (part.name) part.visible = !builtLandmarks.has(part.name);
      }
    }
    for (const key of wanted) {
      if (this.shown.has(key) || (this.retryAt.get(key) ?? 0) > performance.now()) continue;
      this.shown.set(key, 'under way');
      void this.show(key);
    }
    for (const [key, shown] of this.shown) {
      if (wanted.has(key) || shown === 'under way') continue;
      this.scene.remove(shown.group);
      disposeOf(shown.group);
      this.coverPicture.forget(cornerOfTile(key));
      this.shown.delete(key);
      this.tiles.delete(key);
      this.arrived.delete(key);
    }

    if (builtChunks.size === this.builtChunks.size && [...builtChunks].every((key) => this.builtChunks.has(key))) return;
    const changed = [...builtChunks].filter((key) => !this.builtChunks.has(key)).concat([...this.builtChunks].filter((key) => !builtChunks.has(key)));
    this.builtChunks = new Set(builtChunks);
    for (const chunkKey of changed) {
      const shown = this.shown.get(tileKeyOfChunk(chunkKey));
      if (shown && shown !== 'under way') for (const standIns of shown.standIns) standIns.hide(chunkKey, this.builtChunks.has(chunkKey));
    }
  }

  private async show(tileKey: string): Promise<void> {
    try {
      const loaded = await this.tileFor(tileKey);
      const group = new THREE.Group();
      group.name = `outer tile ${tileKey}`;
      if (loaded.areas.length > 0) group.add(buildAreasMesh(loaded.areas, this.raisedGround));
      if (loaded.areas.length + loaded.waterLines.length > 0) group.add(buildWaterGroup(loaded.areas, loaded.waterLines, this.raisedGround));
      const heightAt = (x: number, z: number) => this.raisedGround.heightAt(x, z);
      const { children: landmarks } = buildLandmarks(loaded.tile, loaded.corner, heightAt);
      if (landmarks.length > 0) group.add(...landmarks);
      const farRoads = buildFarRoads(loaded.tile.chunks.map(({ key, roads }) => ({ key, roads: unpackRoads(roads, loaded.tile, loaded.corner) })), loaded.corner, heightAt);
      await nextFrame();
      const parts = [farRoads, await this.buildFarHouses(loaded), await this.buildFarTrees(loaded, tileKey)].filter((part) => part !== null);
      if (parts.length > 0) group.add(...parts.map(({ mesh }) => mesh));
      if (!this.wantedTiles.has(tileKey)) {
        disposeOf(group);
        this.shown.delete(tileKey);
        this.tiles.delete(tileKey);
        this.arrived.delete(tileKey);
        return;
      }
      const shown = { group, standIns: parts.map(({ parts: standIns }) => standIns) };
      for (const standIns of shown.standIns) for (const chunkKey of standIns.chunkKeys) standIns.hide(chunkKey, this.builtChunks.has(chunkKey));
      this.coverPicture.show(loaded.cover, loaded.corner);
      this.scene.add(group);
      this.shown.set(tileKey, shown);
    } catch (error) {
      console.error(`Outer tile ${tileKey} failed to load`, error);
      this.shown.delete(tileKey);
      this.retryAt.set(tileKey, performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000);
    }
  }

  private async buildFarHouses({ tile, corner }: LoadedTile) {
    const houses = new FarHouses(corner, (x, z) => this.raisedGround.heightAt(x, z));
    let housesSinceBreath = 0;
    for (const chunk of tile.chunks) {
      for (const packed of chunk.houses) {
        const { floors, outline, wallColour, roofColour } = unpackHouse(packed, corner);
        houses.add({ chunkKey: chunk.key, outline, floors, wallColour, roofColour });
      }
      for (const [x, z, length, width, headingDegrees, floors, wallColour] of groupsOf(chunk.detailedHouses, 7)) {
        houses.add({ chunkKey: chunk.key, outline: rectangle({ x: corner.x + toMetres(x), z: corner.z + toMetres(z) }, headingDegrees, toMetres(length), toMetres(width)), floors, wallColour: tile.colours[wallColour] });
      }
      housesSinceBreath += chunk.houses.length + chunk.detailedHouses.length / 7;
      // Thousands of houses in one frame would be a jerk.
      if (housesSinceBreath < settings.farHousesPerFrame) continue;
      housesSinceBreath = 0;
      await nextFrame();
    }
    const built = houses.finish();
    if (built) keepOnlyOnTheCard([built.mesh]);
    return built;
  }

  private async buildFarTrees({ tile, cover }: LoadedTile, tileKey: string) {
    const spots: TreeSpot[] = [];
    const chunks: Array<{ key: string; from: number }> = [];
    const [firstColumn, firstRow] = tile.key.split('_').map((place) => Number(place) * chunksPerTileSide);
    for (let index = 0; index < chunksPerTileSide ** 2; index++) {
      const key = `${firstColumn + (index % chunksPerTileSide)}_${firstRow + Math.floor(index / chunksPerTileSide)}`;
      chunks.push({ key, from: spots.length });
      for (const [x, z, heightMetres] of groupsOf(treesOfChunk(cover, key), 3)) spots.push({ x, y: this.raisedGround.heightAt(x, z), z, heightMetres, colour: canopyColour(heightMetres) });
    }
    const cards = await this.trees?.farCards(spots);
    if (!cards) return null;
    cards.mesh.name = `far trees ${tileKey}`;
    const parts = new PartsByChunk(cards.numbers);
    chunks.forEach(({ key, from }, index) => parts.add(key, from * NUMBERS_PER_CARD, (chunks[index + 1]?.from ?? spots.length) * NUMBERS_PER_CARD));
    return { mesh: cards.mesh, parts };
  }

  private standing(): ShownTile[] {
    return [...this.shown.values()].filter((shown) => shown !== 'under way');
  }

  /** The outlines of what stands in the way near a spot, apart from the houses: masts, towers, platforms. */
  solidsNear({ x, z }: WorldPoint, reachMetres: number): WorldPoint[][] {
    const solids = this.arrived.get(tileKeyAt(x, z))?.solids ?? [];
    return solids.filter((solid) => x > solid.minX - reachMetres && x < solid.maxX + reachMetres && z > solid.minZ - reachMetres && z < solid.maxZ + reachMetres).map(({ outline }) => outline);
  }

  /** Parks and water of the tiles within reach of a spot. */
  areasNear(spot: WorldPoint, reachMetres: number): Pick<LoadedTile, 'areas' | 'waterLines'> {
    const keys = new Set([-reachMetres, reachMetres].flatMap((east) => [-reachMetres, reachMetres].map((south) => tileKeyAt(spot.x + east, spot.z + south))));
    const near = [...keys].flatMap((key) => this.arrived.get(key) ?? []);
    return { areas: near.flatMap((loaded) => loaded.areas), waterLines: near.flatMap((loaded) => loaded.waterLines) };
  }
}
