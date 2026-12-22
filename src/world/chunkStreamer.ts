// Keeps only the chunks near the camera in memory. This is what lets the map grow
// later without every player loading all of it.

import * as THREE from 'three';
import { chunkSchema, type Building, type ChunkData, type MapManifest } from '../schema/mapOutputSchemas';
import { buildBuildingsGroup, doorBulbSpots } from './buildingMeshes';
import { buildRoadsMesh, buildTreesGroup, buildWaterTanksMesh } from './meshBuilders';
import { buildRoadDetailsGroup } from './roadDetails';
import { buildFencesGroup, buildRoadsideThingsMesh } from './roadside';
import { buildStillPeopleGroup } from '../npcs/stillPeople';
import { buildDoorBulbLightMesh, buildParkedVehiclesGroup, buildPolesMesh, buildShedsMesh, buildStreetLampsGroup, buildWiresLines } from './streetFurniture';
import type { RaisedGround } from './raisedGround';
import { chunkGridPosition, chunkKeyAt } from './projection';

export class ChunkStreamer {
  private readonly existingKeys: Set<string>;
  private readonly loadedChunks = new Map<string, THREE.Group>();
  // The map data of each loaded chunk, e.g. for the player to bump into buildings.
  private readonly loadedChunkData = new Map<string, ChunkData>();
  private readonly parkedVehicleGroups = new Map<string, THREE.Group>();
  private readonly chunksBeingFetched = new Set<string>();
  private wantedKeys = new Set<string>();

  /** `takenVehicleIds`: parked vehicles the player has taken, which no longer belong in their chunk. */
  constructor(
    private readonly scene: THREE.Scene,
    manifest: MapManifest,
    private readonly takenVehicleIds: ReadonlySet<string>,
    private readonly raisedGround: RaisedGround,
  ) {
    this.existingKeys = new Set(manifest.chunkKeys);
  }

  get loadedCount(): number {
    return this.loadedChunks.size;
  }

  /** How much of what the camera needs is on screen, 0 to 1. For the loading screen. */
  get loadedShare(): number {
    if (this.wantedKeys.size === 0) return 0;
    let loadedWantedCount = 0;
    for (const key of this.wantedKeys) if (this.loadedChunks.has(key)) loadedWantedCount += 1;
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
      if (!this.loadedChunks.has(key) && !this.chunksBeingFetched.has(key)) void this.load(key);
    }
    for (const key of [...this.loadedChunks.keys()]) {
      if (!wanted.has(key)) this.unload(key);
    }
  }

  private async load(key: string): Promise<void> {
    this.chunksBeingFetched.add(key);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}chunks/${key}.json`);
      // Checked against the schema so a broken map file fails loudly here, not as odd drawing later.
      const chunk = chunkSchema.parse(await response.json());
      // The camera may have moved on while this was downloading.
      if (!this.wantedKeys.has(key)) return;

      const group = new THREE.Group();
      group.name = `chunk ${key}`;
      // Everything stands on the ground, which is not level on the banks of the raised roads.
      const groundHeightAt = this.raisedGround.heightAt;
      group.add(buildRoadsMesh(chunk.roads, this.raisedGround));
      const roadDetails = buildRoadDetailsGroup(chunk.roadDetails, groundHeightAt);
      if (roadDetails) group.add(roadDetails);
      const buildings = buildBuildingsGroup(chunk.buildings, groundHeightAt);
      if (buildings) group.add(buildings);
      const waterTanks = buildWaterTanksMesh(chunk.buildings, groundHeightAt);
      if (waterTanks) group.add(waterTanks);
      const trees = buildTreesGroup(chunk.trees, groundHeightAt);
      if (trees) group.add(trees);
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
      const stillPeople = buildStillPeopleGroup(chunk.stillPeople, groundHeightAt);
      if (stillPeople) group.add(stillPeople);
      this.addParkedVehicles(key, group, chunk);

      this.scene.add(group);
      this.loadedChunks.set(key, group);
      this.loadedChunkData.set(key, chunk);
    } catch (error) {
      console.error(`Chunk ${key} failed to load`, error);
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
  }
}
