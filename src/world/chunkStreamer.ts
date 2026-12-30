// Keeps only the chunks near the camera in memory. This is what lets the map grow
// later without every player loading all of it.

import { gameFileAddress } from '../config/gameFiles';
import * as THREE from 'three';
import { chunkSchema, type Building, type ChunkData, type MapManifest } from '../schema/mapOutputSchemas';
import { boxedPartsOf, hideBehindHouses, hidingWallsOf, Skyline, type BoxedPart, type HidingWalls } from './behindHouses';
import { buildBuildingsGroup, doorBulbSpots } from './buildingMeshes';
import { buildCloseUpDetailsMesh } from './closeUpDetails';
import { type CrossPaint, buildRoadsMesh, buildTreesGroup, buildWaterTanksMesh, shapeCanopiesFor, shapeWaterTanksFor } from './meshBuilders';
import { buildLitterGroup, heapModel } from './nalaMeshes';
import { nearOnlyIn, type NearOnly } from './nearOnly';
import { chunkIsWholeIn, chunkReachesInto, type Bounds } from './mapBounds';
import { emptyChunk, joinChunks } from './outerChunk';
import type { OuterCity } from './outerCity';
import { buildRoadDetails } from './roadDetails';
import { buildRoadDustMesh, surfacesOfRoads, type RoadSurface } from './roadDust';
import { buildFencesGroup, buildRoadsideThingsMesh } from './roadside';
import { buildStillPeopleGroup } from '../npcs/stillPeople';
import { buildHandmadeFronts, disposeHandmadeWall } from './handmadeFronts';
import { buildSignsMesh, disposeSigns } from './signs';
import { buildDoorBulbLightMesh, buildParkedVehicles, buildPolesMesh, buildShedsMesh, buildStreetLampsGroup, buildWiresLines, type ParkedSpot, type ParkedVehicles } from './streetFurniture';
import type { RaisedGround } from './raisedGround';
import { keepOnlyOnTheCard } from './cardMemory';
import { distanceToSegment, pointsFromFlat } from './geometry';
import { buildPavementsMesh } from './pavements';
import { chunkGridPosition, chunkKeyAt, type WorldPoint } from './projection';
import { buildingStyles, mapArea, scene as sceneSettings, streetStyles } from '../config/worldConfig';
import { joinShadowsOf } from './shadowShapes';
import { freeInstanceSurfaces } from './surfaces';
import { GrownTrees, type TreeSpot } from './grownTrees';
import { isOnARoad } from './steps';
import { StandIns, type ModelPart, type StandIn } from './standIns';
import { vehicleShape } from './vehicleModels';

const { standIns: standInRules, trees: treeStyle } = streetStyles;
const WHOLE_MAP = 'whole map';
/** Works out where everything in a group is, this once: its own updateMatrixWorld does nothing (see warmUp). */
const placeOnce = (group: THREE.Group) => THREE.Group.prototype.updateMatrixWorld.call(group, true);
// Out of sight below everything. Not a game decision.
const UNDERGROUND_METRES = 3000;
const vehicleTypes = Object.keys(streetStyles.vehicles);

/** What a vehicle's picture is taken of. */
function partsToPhotograph(type: string): ModelPart[] {
  const { paintedParts, otherParts, glassParts } = vehicleShape(type);
  const parts: ModelPart[] = [];
  if (paintedParts) parts.push({ geometry: paintedParts, isTinted: true });
  for (const geometry of [otherParts, glassParts]) if (geometry) parts.push({ geometry, isTinted: false });
  return parts;
}

export class ChunkStreamer {
  private readonly detailedKeys: Set<string>;
  private readonly detailedBounds: Bounds;
  private readonly paving: WorldPoint[][];
  private readonly loadedChunks = new Map<string, THREE.Group>();
  // The map data of each loaded chunk, e.g. for the player to bump into buildings.
  private readonly loadedChunkData = new Map<string, ChunkData>();
  private readonly parkedVehicles = new Map<string, ParkedVehicles>();
  private readonly farVehicles: StandIns;
  // Ledges, pipes, awnings and the like: too small to see from far off, so only shown on the nearest chunks.
  private readonly closeUpDetails = new Map<string, THREE.Group>();
  private readonly treeCanopies = new Map<string, THREE.InstancedMesh>();
  private readonly treeSpots = new Map<string, TreeSpot[]>();
  /** What is only drawn near the player, by chunk; under WHOLE_MAP what belongs to no chunk. */
  private readonly nearOnly = new Map<string, NearOnly[]>();
  private readonly farHeaps: StandIns;
  private readonly simpleTrees = new Map<string, THREE.Group>();
  readonly grownTrees: GrownTrees;
  /** Trees that belong to no chunk: those of the famous places. */
  treesBeside: () => TreeSpot[] = () => [];
  // What is near and what is far is only worked out again after the player has moved a little, or something came or went.
  private readonly lookedFrom = new THREE.Vector3(Infinity, 0, 0);
  private wasSeenFromAbove = false;
  private readonly waterTanks = new Map<string, THREE.InstancedMesh>();
  private readonly signs = new Map<string, THREE.Mesh>();
  private readonly handmadeWalls = new Map<string, THREE.Mesh>();
  private readonly hidingWalls = new Map<string, HidingWalls>();
  private readonly boxedParts = new Map<string, BoxedPart[]>();
  private readonly skyline = new Skyline();
  /** Goes up whenever other streets are shown than before: then what is behind houses is worked out anew. */
  private streetsVersion = 0;
  private isHidingBehindHouses = false;
  private readonly chunksBeingFetched = new Set<string>();
  // Chunks that failed to load, with the clock time (ms) before which they are not asked for again.
  private readonly failedChunksRetryAt = new Map<string, number>();
  /** Everything to be loaded: what is shown and a ring round it that is built out of sight, before the player gets there. */
  private wantedKeys = new Set<string>();
  private shownKeys = new Set<string>();
  /** Built, but still on their way to the graphics card: drawn once far under the ground, or the first look at them would stutter. */
  private readonly warmingUp = new Map<string, { framesLeft: number; culled: THREE.Object3D[] }>();
  /** Set by the frame loop; before anything is drawn nothing reaches the graphics card either. */
  isBeingDrawn = false;
  /** While playing, streets are built one at a time; behind the loading screen as fast as they come. */
  private buildsOneAtATime = false;
  /** Settled when the street being built now is done. */
  private lastBuild: Promise<void> = Promise.resolve();

  /** `takenVehicleIds`: parked vehicles the player has taken, which no longer belong in their chunk. */
  constructor(
    renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    manifest: MapManifest,
    private readonly takenVehicleIds: ReadonlySet<string>,
    private readonly raisedGround: RaisedGround,
    private readonly roadSurfaces: RoadSurface[],
    private readonly crossPaints: CrossPaint[],
    private readonly outerCity: OuterCity,
  ) {
    this.detailedKeys = new Set(manifest.chunkKeys);
    this.detailedBounds = manifest.bounds;
    this.farVehicles = new StandIns(renderer, vehicleTypes.map(partsToPhotograph), standInRules.vehicles.picturePixels, 'car-paint');
    this.farHeaps = new StandIns(renderer, [heapModel], standInRules.heaps.picturePixels, 'rubbish');
    this.grownTrees = new GrownTrees(renderer, () => this.lookAgain());
    outerCity.trees = this.grownTrees;
    scene.add(this.farVehicles.mesh, this.farHeaps.mesh, this.grownTrees.group);
    this.paving = manifest.areas.filter((area) => area.kind === 'paved').map((area) => pointsFromFlat(area.outline));
  }

  /** The chunks whose streets are to be seen. */
  get builtKeys(): ReadonlySet<string> {
    return new Set([...this.shownKeys].filter((key) => this.loadedChunks.has(key) && !this.warmingUp.has(key)));
  }

  /** How much of what the camera needs is on screen, 0 to 1. For the loading screen. */
  get loadedShare(): number {
    if (this.wantedKeys.size === 0) return 0;
    let loadedWantedCount = 0;
    // A chunk that failed counts as done: one broken file must not hold the player on the loading screen.
    for (const key of this.wantedKeys) if ((this.loadedChunks.has(key) && !this.warmingUp.has(key)) || this.failedChunksRetryAt.has(key)) loadedWantedCount += 1;
    return loadedWantedCount / this.wantedKeys.size;
  }

  /** Whether what is shown has reached the graphics card as well. */
  get isWarm(): boolean {
    return this.isAllShown && [...this.shownKeys].every((key) => !this.warmingUp.has(key));
  }

  /** Whether everything that should be seen is there; the ring round it may still be under way. */
  get isAllShown(): boolean {
    return this.shownKeys.size > 0 && [...this.shownKeys].every((key) => this.loadedChunks.has(key) || this.failedChunksRetryAt.has(key));
  }

  /** Adds something that belongs to no chunk, such as the nala; its small things are drawn only near the player as well. */
  addWholeMapThing(group: THREE.Group): void {
    this.scene.add(group);
    this.nearOnly.set(WHOLE_MAP, [...(this.nearOnly.get(WHOLE_MAP) ?? []), ...nearOnlyIn(group)]);
    this.lookAgain();
  }

  lookAgain(): void {
    this.lookedFrom.x = Infinity;
  }

  /**
   * Near `spot` the parked vehicles and trees are real shapes, further away cards with a picture of them.
   * `isSeenFromAbove`: on the map, where a standing card would show its edge, everything keeps a shape.
   */
  drawNearAndFar(spot: THREE.Vector3, isSeenFromAbove: boolean): void {
    if (spot.distanceTo(this.lookedFrom) < treeStyle.grown.lookAgainAfterMetres && isSeenFromAbove === this.wasSeenFromAbove) return;
    this.lookedFrom.copy(spot);
    this.wasSeenFromAbove = isSeenFromAbove;

    const { fromLengths, fromAtLeastMetres } = standInRules.vehicles;
    const isNear = (vehicle: ParkedSpot) => isSeenFromAbove || Math.hypot(vehicle.x - spot.x, vehicle.z - spot.z) < Math.max(fromAtLeastMetres, vehicle.lengthMetres * fromLengths);
    const farVehicles: StandIn[] = [];
    for (const [key, parked] of this.parkedVehicles) {
      if (!this.shownKeys.has(key)) continue;
      parked.drawOnly(isNear);
      for (const vehicle of parked.spots) {
        if (isNear(vehicle)) continue;
        // As vehicleTurnOnGround() turns the real one.
        const turnRadians = THREE.MathUtils.degToRad(90 - vehicle.headingDegrees);
        farVehicles.push({ model: vehicleTypes.indexOf(vehicle.type), x: vehicle.x, y: vehicle.y, z: vehicle.z, turnRadians, scale: 1, tint: vehicle.colour });
      }
    }
    this.farVehicles.show(farVehicles);

    const farHeaps: StandIn[] = [];
    for (const [key, things] of this.nearOnly) {
      if (key !== WHOLE_MAP && !this.shownKeys.has(key)) continue;
      for (const thing of things) {
        thing.showNear(isSeenFromAbove ? null : spot);
        if (!isSeenFromAbove && thing.cardsFor) for (const card of thing.cardsFor(spot)) if (Math.hypot(card.x - spot.x, card.z - spot.z) < standInRules.heaps.withinMetres) farHeaps.push(card);
      }
    }
    this.farHeaps.show(farHeaps);

    const isDrawingAll = this.grownTrees.update(spot, [...this.treeSpots].flatMap(([key, spots]) => (this.shownKeys.has(key) ? spots : [])).concat(this.treesBeside()), isSeenFromAbove);
    for (const trees of this.simpleTrees.values()) trees.visible = !isDrawingAll;
  }

  /** Leaves out what stands behind houses, seen from the camera. null = nothing is left out (the map, seen from above). */
  hideWhatIsBehindHouses(eyes: THREE.Vector3 | null): void {
    if (!eyes) {
      if (this.isHidingBehindHouses) for (const parts of this.boxedParts.values()) for (const { part } of parts) hideBehindHouses(part, false);
      this.isHidingBehindHouses = false;
      this.streetsVersion += 1;
      return;
    }
    if (!this.skyline.hasToLook(eyes, this.streetsVersion)) return;
    const isInPlace = ([key]: [string, unknown]) => this.shownKeys.has(key) && !this.warmingUp.has(key);
    const walls = [...this.hidingWalls].filter(isInPlace).map(([, hidingWalls]) => hidingWalls);
    this.skyline.lookFrom(eyes, walls, this.streetsVersion);
    this.isHidingBehindHouses = true;
    for (const [, parts] of [...this.boxedParts].filter(isInPlace)) for (const { part, box } of parts) hideBehindHouses(part, this.skyline.hides(box));
  }

  /** The buildings near `point`, chunk by chunk: what can block a camera near there. */
  buildingsNear(point: WorldPoint): Building[][] {
    return this.chunksNear(point).map((chunk) => chunk.buildings);
  }

  /** The map data of the chunk at `point` and the eight around it. */
  chunksNear(point: WorldPoint): ChunkData[] {
    const { column, row } = chunkGridPosition(chunkKeyAt(point.x, point.z));
    const near: ChunkData[] = [];
    for (let columnOffset = -1; columnOffset <= 1; columnOffset++) {
      for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
        const chunk = this.loadedChunkData.get(`${column + columnOffset}_${row + rowOffset}`);
        if (chunk) near.push(chunk);
      }
    }
    return near;
  }

  private addParkedVehicles(key: string, chunkGroup: THREE.Group, chunk: ChunkData): void {
    const stillParked = chunk.parkedVehicles.filter((vehicle) => !this.takenVehicleIds.has(vehicle.id));
    const vehicles = buildParkedVehicles(stillParked, this.raisedGround.heightAt);
    if (!vehicles) return;
    chunkGroup.add(vehicles.group);
    this.parkedVehicles.set(key, vehicles);
  }

  /** Redraws a chunk's parked vehicles, e.g. after the player takes one of them. */
  refreshParkedVehicles(chunk: ChunkData): void {
    const chunkGroup = this.loadedChunks.get(chunk.key);
    if (!chunkGroup) return;
    const old = this.parkedVehicles.get(chunk.key)?.group;
    if (old) {
      chunkGroup.remove(old);
      // The joined shape was made for this chunk alone, so it goes with it.
      old.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      this.parkedVehicles.delete(chunk.key);
    }
    this.addParkedVehicles(chunk.key, chunkGroup, chunk);
    placeOnce(chunkGroup);
    // Only the new ones are measured: the page no longer has the shapes of the rest.
    const vehicles = this.parkedVehicles.get(chunk.key)?.group;
    const goneParts = new Set<THREE.Object3D>();
    old?.traverse((part) => goneParts.add(part));
    this.boxedParts.set(chunk.key, [...(this.boxedParts.get(chunk.key) ?? []).filter(({ part }) => !goneParts.has(part)), ...(vehicles ? boxedPartsOf(vehicles) : [])]);
    this.streetsVersion += 1;
    this.lookAgain();
  }

  /** Also of those made ready out of sight: for what must reach every copy, such as a vehicle that was taken. */
  get allLoadedChunksData(): Iterable<ChunkData> {
    return this.loadedChunkData.values();
  }

  /** The map data of every chunk that is shown. */
  get loadedChunksData(): Iterable<ChunkData> {
    return [...this.loadedChunkData].flatMap(([key, chunk]) => (this.shownKeys.has(key) ? [chunk] : []));
  }

  /**
   * Call every frame. `spareChunks`: how wide a ring beyond that is made ready out of sight.
   * `isPlaying`: then streets are built one at a time, so that no frame has to build several.
   */
  update(centre: THREE.Vector3, radiusInChunks: number, spareChunks = 0, isPlaying = false): void {
    this.buildsOneAtATime = isPlaying;
    const { column: centreColumn, row: centreRow } = chunkGridPosition(chunkKeyAt(centre.x, centre.z));
    const wanted = new Set<string>();
    const shown = new Set<string>();
    const reach = radiusInChunks + spareChunks;
    for (let column = centreColumn - reach; column <= centreColumn + reach; column++) {
      for (let row = centreRow - reach; row <= centreRow + reach; row++) {
        const key = `${column}_${row}`;
        if (!this.detailedKeys.has(key) && !this.outerCity.hasChunk(key)) continue;
        wanted.add(key);
        if (Math.max(Math.abs(column - centreColumn), Math.abs(row - centreRow)) <= radiusInChunks) shown.add(key);
      }
    }
    this.wantedKeys = wanted;
    if (shown.size !== this.shownKeys.size || [...shown].some((key) => !this.shownKeys.has(key))) {
      this.lookAgain();
      this.streetsVersion += 1;
    }
    this.shownKeys = shown;
    this.finishWarmingUp();
    for (const [key, group] of this.loadedChunks) group.visible = shown.has(key) || this.warmingUp.has(key);

    const chunksAway = (key: string) => {
      const { column, row } = chunkGridPosition(key);
      return Math.max(Math.abs(column - centreColumn), Math.abs(row - centreRow));
    };
    // The nearest first: they are what everybody looks at.
    const missing = [...wanted].filter((key) => !this.loadedChunks.has(key) && !this.chunksBeingFetched.has(key)).sort((one, other) => chunksAway(one) - chunksAway(other));
    for (const key of missing) {
      // Without this wait a chunk that cannot load (no signal, a broken file) would be asked for again every frame.
      if ((this.failedChunksRetryAt.get(key) ?? 0) > performance.now()) continue;
      void this.load(key);
    }
    for (const key of [...this.loadedChunks.keys()]) {
      if (!wanted.has(key)) this.unload(key);
    }
    for (const [key, details] of this.closeUpDetails) details.visible = this.warmingUp.has(key) || chunksAway(key) <= buildingStyles.closeUpDetails.visibleWithinChunks;
    for (const [key, canopies] of this.treeCanopies) shapeCanopiesFor(canopies, chunksAway(key) > streetStyles.trees.farBeyondChunks);
    for (const [key, tanks] of this.waterTanks) shapeWaterTanksFor(tanks, chunksAway(key) > buildingStyles.waterTank.farBeyondChunks);
  }

  /** Resolves when it is this street's turn; it must call what it gets when it is done, or no other street is ever built. */
  private async waitForTurnToBuild(): Promise<() => void> {
    const before = this.lastBuild;
    let done = () => {};
    this.lastBuild = new Promise((resolve) => (done = resolve));
    await before;
    await this.takeABreath();
    return done;
  }

  /** While playing, lets a few frames be drawn before going on: a whole street in one frame can be seen as a jerk. */
  private async takeABreath(): Promise<void> {
    if (!this.buildsOneAtATime) return;
    for (let frame = 0; frame < sceneSettings.chunkLoading.framesBetweenParts; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
  }

  /** Sends a new chunk to the graphics card at once: it is drawn for a moment, wherever the camera looks, but deep under the ground. */
  private warmUp(key: string, group: THREE.Group): void {
    const culled: THREE.Object3D[] = [];
    group.traverse((part) => {
      if (!part.frustumCulled) return;
      part.frustumCulled = false;
      culled.push(part);
    });
    group.position.y = -UNDERGROUND_METRES;
    group.updateMatrixWorld(true);
    // Nothing in a street ever moves, and working out thousands of places anew every frame takes time.
    group.updateMatrixWorld = () => {};
    this.warmingUp.set(key, { framesLeft: 2, culled });
  }

  private finishWarmingUp(): void {
    if (!this.isBeingDrawn) return;
    for (const [key, warming] of this.warmingUp) {
      warming.framesLeft -= 1;
      if (warming.framesLeft > 0) continue;
      for (const part of warming.culled) part.frustumCulled = true;
      const group = this.loadedChunks.get(key);
      if (group) {
        group.position.y = 0;
        placeOnce(group);
      }
      this.warmingUp.delete(key);
      this.streetsVersion += 1;
    }
  }

  /** What is on a chunk: of the detailed map, of the simple city round it, or, on the border, of both. */
  private async readChunk(key: string): Promise<ChunkData> {
    const outer = chunkIsWholeIn(key, mapArea.chunkSizeMetres, this.detailedBounds) || !this.outerCity.hasChunk(key) ? null : this.outerCity.chunk(key);
    if (!this.detailedKeys.has(key)) return (await outer) ?? emptyChunk(key);
    const [response, outerChunk] = await Promise.all([fetch(gameFileAddress(`chunks/${key}.json`)), outer]);
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    // Checked against the schema so a broken map file fails loudly here, not as odd drawing later.
    const detailed = chunkSchema.parse(await response.json());
    return outerChunk ? joinChunks(detailed, outerChunk) : detailed;
  }

  private async load(key: string): Promise<void> {
    this.chunksBeingFetched.add(key);
    let doneBuilding = () => {};
    try {
      const chunk = await this.readChunk(key);
      // Streets of the outer city go without the small things on the walls and the dust on the road: there are too many of them to be worth it.
      const isDetailed = chunkReachesInto(key, mapArea.chunkSizeMetres, this.detailedBounds);
      if (this.buildsOneAtATime) doneBuilding = await this.waitForTurnToBuild();
      // The camera may have moved on while this was downloading.
      if (!this.wantedKeys.has(key)) return;

      const group = new THREE.Group();
      group.name = `chunk ${key}`;
      // Everything stands on the ground, which is not level on the banks of the raised roads.
      const groundHeightAt = this.raisedGround.heightAt;
      const roads = buildRoadsMesh(chunk.roads, [...this.roadSurfaces, ...surfacesOfRoads(chunk.roads)], this.crossPaints.filter(({ x, z }) => chunkKeyAt(x, z) === key), this.raisedGround);
      group.add(roads);
      await this.takeABreath();
      const roadDetails = buildRoadDetails(chunk.roadDetails, groundHeightAt);
      for (const mesh of roadDetails.standing) group.add(mesh);
      await this.takeABreath();
      const pavements = buildPavementsMesh(chunk, groundHeightAt);
      if (pavements) group.add(pavements);
      const buildings = buildBuildingsGroup(chunk.buildings, groundHeightAt);
      if (buildings) group.add(buildings);
      await this.takeABreath();
      // Shown only near the player: what sticks out of the walls, dust, rubble, bumps and holes on the roads, and people in their shops.
      const closeUpDetails = buildLitterGroup(chunk.streetMess, (x, z) => groundHeightAt(x, z) + (isOnARoad(chunk, x, z) ? streetStyles.surfaceHeightsMetres.road : 0));
      await this.takeABreath();
      const houseDetails = isDetailed ? buildCloseUpDetailsMesh(chunk.buildings, groundHeightAt) : null;
      if (houseDetails) closeUpDetails.add(houseDetails);
      await this.takeABreath();
      const roadDust = isDetailed ? buildRoadDustMesh(chunk.roads, this.roadSurfaces, this.paving, this.raisedGround) : null;
      if (roadDust) closeUpDetails.add(roadDust);
      for (const mesh of roadDetails.flat) closeUpDetails.add(mesh);
      group.add(closeUpDetails);
      this.closeUpDetails.set(key, closeUpDetails);
      await this.takeABreath();
      const waterTanks = buildWaterTanksMesh(chunk.buildings, groundHeightAt);
      if (waterTanks) {
        group.add(waterTanks);
        this.waterTanks.set(key, waterTanks);
      }
      const trees = buildTreesGroup(chunk.trees, groundHeightAt);
      if (trees) {
        group.add(trees.group);
        this.treeCanopies.set(key, trees.canopies);
        this.treeSpots.set(key, trees.spots);
        this.simpleTrees.set(key, trees.group);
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
      await this.takeABreath();
      const signs = buildSignsMesh(chunk.signs, groundHeightAt);
      if (signs) {
        group.add(signs);
        this.signs.set(key, signs);
      }
      const handmade = buildHandmadeFronts(chunk.buildings, groundHeightAt);
      for (const mesh of [...handmade.rooms, ...handmade.things]) group.add(mesh);
      if (handmade.wall) {
        group.add(handmade.wall);
        this.handmadeWalls.set(key, handmade.wall);
      }
      await this.takeABreath();
      const stillPeople = buildStillPeopleGroup(chunk.stillPeople, groundHeightAt);
      if (stillPeople) closeUpDetails.add(stillPeople);
      this.addParkedVehicles(key, group, chunk);

      await this.takeABreath();
      const shadows = joinShadowsOf([buildings, poles, streetLamps, sheds, waterTanks, roadsideThings].filter((part) => part !== null));
      if (shadows) group.add(shadows);
      await this.takeABreath();
      group.updateMatrixWorld(true);
      this.boxedParts.set(key, boxedPartsOf(group));
      this.hidingWalls.set(key, hidingWallsOf(chunk.buildings, groundHeightAt));
      keepOnlyOnTheCard([roads, pavements, buildings, houseDetails, roadDust, shadows, handmade.wall, ...handmade.rooms, ...handmade.things]);

      this.scene.add(group);
      this.loadedChunks.set(key, group);
      this.loadedChunkData.set(key, chunk);
      this.nearOnly.set(key, nearOnlyIn(group));
      this.warmUp(key, group);
      this.failedChunksRetryAt.delete(key);
      this.lookAgain();
    } catch (error) {
      console.error(`Chunk ${key} failed to load`, error);
      this.failedChunksRetryAt.set(key, performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000);
    } finally {
      doneBuilding();
      this.chunksBeingFetched.delete(key);
    }
  }

  /** After the graphics card was reset: it has lost the streets, and the page no longer has them either. */
  buildAllAgain(): void {
    for (const key of [...this.loadedChunks.keys()]) this.unload(key);
  }

  private unload(key: string): void {
    const group = this.loadedChunks.get(key)!;
    this.scene.remove(group);
    // Only geometries belong to the chunk. Materials and the shapes used for instances are shared, so they stay.
    group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        freeInstanceSurfaces(object);
        object.dispose();
      }
      else if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) object.geometry.dispose();
    });
    this.loadedChunks.delete(key);
    this.loadedChunkData.delete(key);
    this.parkedVehicles.delete(key);
    this.lookAgain();
    this.closeUpDetails.delete(key);
    this.boxedParts.delete(key);
    this.hidingWalls.delete(key);
    this.streetsVersion += 1;
    this.treeCanopies.delete(key);
    this.treeSpots.delete(key);
    this.simpleTrees.delete(key);
    this.nearOnly.delete(key);
    this.warmingUp.delete(key);
    this.waterTanks.delete(key);
    // The things with a material of their own: the picture with this chunk's writing, and that of its handmade walls.
    const signs = this.signs.get(key);
    if (signs) disposeSigns(signs);
    this.signs.delete(key);
    const handmadeWall = this.handmadeWalls.get(key);
    if (handmadeWall) disposeHandmadeWall(handmadeWall);
    this.handmadeWalls.delete(key);
  }
}
