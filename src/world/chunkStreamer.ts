// Keeps only the chunks near the camera in memory. This is what lets the map grow
// later without every player loading all of it.

import * as THREE from 'three';
import { chunkSchema, type Building, type ChunkData, type MapManifest } from '../schema/mapOutputSchemas';
import { buildBuildingsGroup, doorBulbSpots } from './buildingMeshes';
import { buildCloseUpDetailsMesh } from './closeUpDetails';
import { buildRoadsMesh, buildTreesGroup, buildWaterTanksMesh, shapeCanopiesFor, shapeWaterTanksFor } from './meshBuilders';
import { buildLitterGroup } from './nalaMeshes';
import { buildRoadDetails } from './roadDetails';
import { buildRoadDustMesh, type RoadSurface } from './roadDust';
import { buildFencesGroup, buildRoadsideThingsMesh } from './roadside';
import { buildStillPeopleGroup } from '../npcs/stillPeople';
import { buildSignsMesh, disposeSigns } from './signs';
import { buildDoorBulbLightMesh, buildParkedVehiclesGroup, buildPolesMesh, buildShedsMesh, buildStreetLampsGroup, buildWiresLines } from './streetFurniture';
import type { RaisedGround } from './raisedGround';
import { distanceToSegment, pointsFromFlat } from './geometry';
import { buildPavementsMesh } from './pavements';
import { chunkGridPosition, chunkKeyAt, type WorldPoint } from './projection';
import { buildingStyles, scene as sceneSettings, streetStyles } from '../config/worldConfig';

/** Whether a spot lies on one of a chunk's roads: what lies there lies on the road's surface, a few centimetres above the ground. */
function isOnARoad(chunk: ChunkData, x: number, z: number): boolean {
  return chunk.roads.some((road) => {
    const line = pointsFromFlat(road.points);
    return line.some((start, index) => index + 1 < line.length && distanceToSegment(x, z, start, line[index + 1]) <= road.widthMetres / 2);
  });
}

export class ChunkStreamer {
  private readonly existingKeys: Set<string>;
  private readonly paving: WorldPoint[][];
  private readonly loadedChunks = new Map<string, THREE.Group>();
  // The map data of each loaded chunk, e.g. for the player to bump into buildings.
  private readonly loadedChunkData = new Map<string, ChunkData>();
  private readonly parkedVehicleGroups = new Map<string, THREE.Group>();
  // Ledges, pipes, awnings and the like: too small to see from far off, so only shown on the nearest chunks.
  private readonly closeUpDetails = new Map<string, THREE.Group>();
  private readonly treeCanopies = new Map<string, THREE.InstancedMesh>();
  private readonly waterTanks = new Map<string, THREE.InstancedMesh>();
  private readonly signs = new Map<string, THREE.Mesh>();
  private readonly chunksBeingFetched = new Set<string>();
  // Chunks that failed to load, with the clock time (ms) before which they are not asked for again.
  private readonly failedChunksRetryAt = new Map<string, number>();
  private wantedKeys = new Set<string>();

  /** `takenVehicleIds`: parked vehicles the player has taken, which no longer belong in their chunk. */
  constructor(
    private readonly scene: THREE.Scene,
    manifest: MapManifest,
    private readonly takenVehicleIds: ReadonlySet<string>,
    private readonly raisedGround: RaisedGround,
    private readonly roadSurfaces: RoadSurface[],
  ) {
    this.existingKeys = new Set(manifest.chunkKeys);
    this.paving = manifest.areas.filter((area) => area.kind === 'paved').map((area) => pointsFromFlat(area.outline));
  }

  get loadedCount(): number {
    return this.loadedChunks.size;
  }

  /** How much of what the camera needs is on screen, 0 to 1. For the loading screen. */
  get loadedShare(): number {
    if (this.wantedKeys.size === 0) return 0;
    let loadedWantedCount = 0;
    // A chunk that failed counts as done: one broken file must not hold the player on the loading screen.
    for (const key of this.wantedKeys) if (this.loadedChunks.has(key) || this.failedChunksRetryAt.has(key)) loadedWantedCount += 1;
    return loadedWantedCount / this.wantedKeys.size;
  }

  /** The buildings in the chunk at `point` and the eight around it, chunk by chunk: what can block a camera near there. */
  buildingsNear(point: THREE.Vector3): Building[][] {
    const { column, row } = chunkGridPosition(chunkKeyAt(point.x, point.z));
    const near: Building[][] = [];
    for (let columnOffset = -1; columnOffset <= 1; columnOffset++) {
      for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
        const chunk = this.loadedChunkData.get(`${column + columnOffset}_${row + rowOffset}`);
        if (chunk) near.push(chunk.buildings);
      }
    }
    return near;
  }

  private addParkedVehicles(key: string, chunkGroup: THREE.Group, chunk: ChunkData): void {
    const stillParked = chunk.parkedVehicles.filter((vehicle) => !this.takenVehicleIds.has(vehicle.id));
    const vehicles = buildParkedVehiclesGroup(stillParked, this.raisedGround.heightAt);
    if (!vehicles) return;
    chunkGroup.add(vehicles);
    this.parkedVehicleGroups.set(key, vehicles);
  }

  /** Redraws a chunk's parked vehicles, e.g. after the player takes one of them. */
  refreshParkedVehicles(chunk: ChunkData): void {
    const chunkGroup = this.loadedChunks.get(chunk.key);
    if (!chunkGroup) return;
    const old = this.parkedVehicleGroups.get(chunk.key);
    if (old) {
      chunkGroup.remove(old);
      // The joined shape was made for this chunk alone, so it goes with it.
      old.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      this.parkedVehicleGroups.delete(chunk.key);
    }
    this.addParkedVehicles(chunk.key, chunkGroup, chunk);
  }

  /** The map data of every chunk currently loaded. */
  get loadedChunksData(): Iterable<ChunkData> {
    return this.loadedChunkData.values();
  }

  /** Call often (every frame is fine): it only does work when the wanted set changes. */
  update(centre: THREE.Vector3, radiusInChunks: number): void {
    const { column: centreColumn, row: centreRow } = chunkGridPosition(chunkKeyAt(centre.x, centre.z));
    const wanted = new Set<string>();
    for (let column = centreColumn - radiusInChunks; column <= centreColumn + radiusInChunks; column++) {
      for (let row = centreRow - radiusInChunks; row <= centreRow + radiusInChunks; row++) {
        const key = `${column}_${row}`;
        if (this.existingKeys.has(key)) wanted.add(key);
      }
    }
    this.wantedKeys = wanted;

    for (const key of wanted) {
      if (this.loadedChunks.has(key) || this.chunksBeingFetched.has(key)) continue;
      // Without this wait a chunk that cannot load (no signal, a broken file) would be asked for again every frame.
      if ((this.failedChunksRetryAt.get(key) ?? 0) > performance.now()) continue;
      void this.load(key);
    }
    for (const key of [...this.loadedChunks.keys()]) {
      if (!wanted.has(key)) this.unload(key);
    }
    const chunksAway = (key: string) => {
      const { column, row } = chunkGridPosition(key);
      return Math.max(Math.abs(column - centreColumn), Math.abs(row - centreRow));
    };
    for (const [key, details] of this.closeUpDetails) details.visible = chunksAway(key) <= buildingStyles.closeUpDetails.visibleWithinChunks;
    for (const [key, canopies] of this.treeCanopies) shapeCanopiesFor(canopies, chunksAway(key) > streetStyles.trees.farBeyondChunks);
    for (const [key, tanks] of this.waterTanks) shapeWaterTanksFor(tanks, chunksAway(key) > buildingStyles.waterTank.farBeyondChunks);
  }

  private async load(key: string): Promise<void> {
    this.chunksBeingFetched.add(key);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}chunks/${key}.json`);
      if (!response.ok) throw new Error(`The server answered ${response.status}`);
      // Checked against the schema so a broken map file fails loudly here, not as odd drawing later.
      const chunk = chunkSchema.parse(await response.json());
      // The camera may have moved on while this was downloading.
      if (!this.wantedKeys.has(key)) return;

      const group = new THREE.Group();
      group.name = `chunk ${key}`;
      // Everything stands on the ground, which is not level on the banks of the raised roads.
      const groundHeightAt = this.raisedGround.heightAt;
      group.add(buildRoadsMesh(chunk.roads, this.roadSurfaces, this.raisedGround));
      const roadDetails = buildRoadDetails(chunk.roadDetails, groundHeightAt);
      for (const mesh of roadDetails.standing) group.add(mesh);
      const pavements = buildPavementsMesh(chunk, groundHeightAt);
      if (pavements) group.add(pavements);
      const buildings = buildBuildingsGroup(chunk.buildings, groundHeightAt);
      if (buildings) group.add(buildings);
      // Shown only near the player: what sticks out of the walls, dust, rubble, bumps and holes on the roads, and people in their shops.
      const closeUpDetails = buildLitterGroup(chunk.streetMess, (x, z) => groundHeightAt(x, z) + (isOnARoad(chunk, x, z) ? streetStyles.surfaceHeightsMetres.road : 0));
      const houseDetails = buildCloseUpDetailsMesh(chunk.buildings, groundHeightAt);
      if (houseDetails) closeUpDetails.add(houseDetails);
      const roadDust = buildRoadDustMesh(chunk.roads, this.roadSurfaces, this.paving, this.raisedGround);
      if (roadDust) closeUpDetails.add(roadDust);
      for (const mesh of roadDetails.flat) closeUpDetails.add(mesh);
      group.add(closeUpDetails);
      this.closeUpDetails.set(key, closeUpDetails);
      const waterTanks = buildWaterTanksMesh(chunk.buildings, groundHeightAt);
      if (waterTanks) {
        group.add(waterTanks);
        this.waterTanks.set(key, waterTanks);
      }
      const trees = buildTreesGroup(chunk.trees, groundHeightAt);
      if (trees) {
        group.add(trees.group);
        this.treeCanopies.set(key, trees.canopies);
      }
      const poles = buildPolesMesh(chunk.poles, groundHeightAt);
      if (poles) group.add(poles);
      const streetLamps = buildStreetLampsGroup(chunk.poles, groundHeightAt);
      if (streetLamps) group.add(streetLamps);
      const doorBulbLight = buildDoorBulbLightMesh(doorBulbSpots(chunk.buildings), groundHeightAt);
      if (doorBulbLight) group.add(doorBulbLight);
      const wires = buildWiresLines(chunk.wires, groundHeightAt);
      if (wires) group.add(wires);
      const sheds = buildShedsMesh(chunk.sheds, groundHeightAt);
      if (sheds) group.add(sheds);
      const fences = buildFencesGroup(chunk.fences, groundHeightAt);
      if (fences) group.add(fences);
      const roadsideThings = buildRoadsideThingsMesh(chunk.roadsideThings, groundHeightAt);
      if (roadsideThings) group.add(roadsideThings);
      const signs = buildSignsMesh(chunk.signs, groundHeightAt);
      if (signs) {
        group.add(signs);
        this.signs.set(key, signs);
      }
      const stillPeople = buildStillPeopleGroup(chunk.stillPeople, groundHeightAt);
      if (stillPeople) closeUpDetails.add(stillPeople);
      this.addParkedVehicles(key, group, chunk);

      this.scene.add(group);
      this.loadedChunks.set(key, group);
      this.loadedChunkData.set(key, chunk);
      this.failedChunksRetryAt.delete(key);
    } catch (error) {
      console.error(`Chunk ${key} failed to load`, error);
      this.failedChunksRetryAt.set(key, performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000);
    } finally {
      this.chunksBeingFetched.delete(key);
    }
  }

  private unload(key: string): void {
    const group = this.loadedChunks.get(key)!;
    this.scene.remove(group);
    // Only geometries belong to the chunk. Materials and the shapes used for instances are shared, so they stay.
    group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
      else if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) object.geometry.dispose();
    });
    this.loadedChunks.delete(key);
    this.loadedChunkData.delete(key);
    this.parkedVehicleGroups.delete(key);
    this.closeUpDetails.delete(key);
    this.treeCanopies.delete(key);
    this.waterTanks.delete(key);
    // The one thing with a material of its own: the picture with this chunk's writing.
    const signs = this.signs.get(key);
    if (signs) disposeSigns(signs);
    this.signs.delete(key);
  }
}
