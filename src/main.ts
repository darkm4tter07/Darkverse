// The game: a title screen and a main menu, then walk around the real neighbourhood as
// your own character, or get into any vehicle and drive it, with a chase camera and a
// mini-map. People walk the galis; quest characters wait to be talked to (E). Esc opens the
// pause menu (map, quests, inventory, settings). Money, XP, items and quest progress are
// saved in the browser. Opening the page with a #lat,lon,... link starts on the map.
// Settings and every word on screen come from data/config/ (see src/config/worldConfig.ts);
// quests from data/story/.

import { gameFileAddress } from './config/gameFiles';
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { cameraLook, character, traffic as trafficRules, colourHex, driving, drivingProfileOf, fillIn, generationRules, landmarks, palettes, placeNames, progression, scene as sceneSettings, screens, sky as skySettings, streetStyles, vehicleNameOf, npcSpawns, streetAnimals } from './config/worldConfig';
import { Conversation, dialogueFor } from './game/conversation';
import { GameState } from './game/gameState';
import { graphicsNow, keepSmooth, startSmoothAgain } from './game/frameRateKeeper';
import { rememberThisBuild, whenNewerBuildIsOut } from './game/gameUpdates';
import { startupShare } from './game/startupWork';
import { isTouchScreen, pickNextControl } from './game/controlPreferences';
import { pickNextTheme, showTheme } from './game/themePreference';
import { regionFrom, roadNameNear } from './world/placeNames';
import { graphicsLevel, pickNextGraphicsLevel, shadowsAreOn, edgeSamplesAtPageLoad, toggleShadows, loweredGraphics } from './game/graphicsPreferences';
import { continueGraphicsTrial } from './game/graphicsTrial';
import { Crowd, type Person } from './npcs/crowd';
import { PlatformPeople } from './npcs/platformPeople';
import { StationPeople } from './npcs/stationPeople';
import { emptyRoadNetwork, joinNetwork, readRoadNetwork } from './npcs/roadNetwork';
import { loadAnimals } from './npcs/animalDrawing';
import { StreetAnimals } from './npcs/streetAnimals';
import { isOverhead, isSameLevel, Traffic } from './npcs/traffic';
import { buildCharacterFigure, type CharacterFigure } from './player/characterModel';
import { drawPeople, loadPeople } from './player/peopleDrawing';
import { openCharacterCreator } from './player/characterCreator';
import { loadCharacterLooks, saveCharacterLooks, type CharacterLooks } from './player/characterLooks';
import { circleAround, CollisionWorld } from './player/collision';
import { DrivableVehicle } from './player/drivableVehicle';
import { paceShareOnSlope } from './player/slopePace';
import { TrainRide } from './player/trainRide';
import { FollowCamera, type Head } from './player/followCamera';
import { soundHorn, soundThud, startEngine, stopEngine, updateEngine } from './player/vehicleSounds';
import { PlayerInput } from './player/playerInput';
import { outerIndexSchema, outerTrainsSchema, unpackTraffic, type OuterDistrict } from './schema/outerSchemas';
import { manifestSchema, walkingNetworkSchema, type ChunkData, type ParkedVehicle, type Region } from './schema/mapOutputSchemas';
import type { MapViewId, MenuAction, MenuPageId, PauseTabId } from './schema/screenSchemas';
import type { Quest } from './schema/storySchemas';
import { QuestCast, type QuestCharacter } from './story/questCast';
import { quests } from './story/quests';
import { withKeycaps } from './ui/dom';
import { onGoToCoordinates, readViewFromAddress, showLocation, writeViewToAddress } from './ui/locationPanel';
import { FullMap } from './ui/fullMap';
import { MiniMap } from './ui/miniMap';
import { handlePauseKey, hidePauseMenu, showPauseMenu, type PauseCallbacks } from './ui/pauseMenu';
import { exportSaveFile, pickSaveFile } from './ui/saveFiles';
import { handleMenuKey, hideLoadingScreen, hideMenu, hideTitleScreen, hideTitleUpdate, showLoadingProgress, showLoadingScreen, showMenu, showTitleScreen, type LastSave } from './ui/startScreens';
import { announce, hideDialogue, hideQuestComplete, notify, offerUpdate, showDialogue, showObjective, showObjectiveDistance, showQuestComplete, showPlace, showSpeed, showStats, showTrainLine } from './ui/storyScreens';
import { ChunkStreamer } from './world/chunkStreamer';
import { isWithin, partsWithin } from './world/mapBounds';
import { boxRound, CityDistricts } from './world/cityDistricts';
import { OuterCity } from './world/outerCity';
import { buildAreasMesh, buildPavedGroundMesh, buildBanksMeshes, buildWaterGroup, crossPaintsOf, type CrossPaint } from './world/meshBuilders';
import { TrafficSignals } from './world/trafficSignals';
import { HeightNet, netOver } from './world/heightNet';
import { LandSheet } from './world/landSheet';
import { Waterways } from './world/waterways';
import { toWorld, type WorldPoint } from './world/projection';
import { Aeroplanes } from './world/aeroplanes';
import { Birds } from './world/birds';
import { buildSkyDome } from './world/skyPicture';
import { keepShadowsFromBehindHouses } from './world/behindHouses';
import { showShadowShapesOnlyInShadows } from './world/shadowShapes';
import { Sky } from './world/sky';
import { lightTheNight } from './world/nightLights';
import { buildLitterGroup, buildNalaGroup } from './world/nalaMeshes';
import { NalaShape, type Ground } from './world/nalaShape';
import { pavementHeightAt } from './world/pavements';
import { stepHeightAt } from './world/steps';
import { RaisedGround } from './world/raisedGround';
import { roadSurfacesOf } from './world/roadDust';
import { Flyovers } from './world/flyovers';
import { Trains } from './world/trains';
import { chimeOfDoors, rollWheels } from './world/trainSounds';
import { withoutWhatIsUnderBridges } from './world/underBridges';
import { FamousPlaces } from './world/famousPlaces';
import { beepOfGate } from './world/gateSound';
import type { StationForPeople } from './world/metroStationShape';
import type { WaitingSpot } from './world/railwayStationShape';
import type { MovingParts } from './world/movingParts';
import { buildFootbridge, FootbridgeWalkways } from './world/footbridges';
import { directionOfHeading, headingDifference, headingAndTiltBetween, offsetForHeadingAndTilt } from './world/viewAngles';
import { CameraPicture } from './world/cameraPicture';
import { drawRearView } from './world/rearView';
import { giveGroundDepth, setShadowDepth, surfacesAreRich, wetTheStreets } from './world/surfaces';
import { Surroundings } from './world/surroundings';

const { camera: mapCameraSettings, sun: sunSettings, fog: fogSettings, ambientLight, chunkLoading } = sceneSettings;
const { movement, text } = character;
const { metroStations: metroRules } = landmarks;
const { ride: rideRules, doors: trainDoorRules } = landmarks.trains.closeUp;
const colourOf = (colourName: string) => new THREE.Color(colourHex(colourName));

// ---------------------------------------------------------------------------
// Renderer, scene, light
// ---------------------------------------------------------------------------

showTheme();
const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
// Roads and parks lie a few cm apart: an ordinary depth buffer would make them flicker when seen from far away. The reversed
// kind is as exact as the logarithmic one and lets the graphics card skip whatever is hidden behind a wall, which is most of a
// street; three takes the logarithmic one where a card cannot do it.
// On a laptop with two graphics chips powerPreference asks the browser for the strong one; not every browser listens.
// Sharpness and smooth edges come from the player's Graphics level (Settings → Graphics).
const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false, logarithmicDepthBuffer: true, reversedDepthBuffer: true });
renderer.setPixelRatio(graphicsNow().pixelRatio);
// Always ready; whether shadows are actually drawn is the sun's castShadow (Settings → Shadows).
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// Drawn anew only every so many frames on slower computers (see the frame loop).
renderer.shadowMap.autoUpdate = false;
showShadowShapesOnlyInShadows(renderer);
keepShadowsFromBehindHouses(renderer);
// After the graphics card was reset three makes a new shadow map.
canvas.addEventListener('webglcontextrestored', () => {
  renderer.shadowMap.autoUpdate = false;
  showShadowShapesOnlyInShadows(renderer);
  keepShadowsFromBehindHouses(renderer);
  chunkStreamer.buildAllAgain();
});
let framesDrawn = 0;
/** Nothing is drawn before the first streets and their drawing programs are there: worked out one by one while drawing, they held a slow computer at 2 frames a second for 40 seconds. */
let firstPrograms: 'waiting' | 'under way' | 'ready' = 'waiting';
const shadowsDrawnFrom = new THREE.Vector3(Infinity, 0, 0);
// Its numbers are for the whole frame, not for the last of the camera's steps.
renderer.info.autoReset = false;
const cameraPicture = new CameraPicture(renderer, edgeSamplesAtPageLoad);
const surroundings = new Surroundings(renderer);

const scene = new THREE.Scene();
// The starting colours; from here on the sky changes them with the hour and the weather (sky.json).
const skyBackground = colourOf(sceneSettings.skyColour);
const haze = new THREE.Fog(colourOf(fogSettings.colour), fogSettings.startMetres, fogSettings.endMetres);
scene.background = skyBackground;
scene.fog = haze;

const camera = new THREE.PerspectiveCamera(mapCameraSettings.fieldOfViewDegrees, 1, mapCameraSettings.nearMetres, mapCameraSettings.farMetres);

const skyGlow = new THREE.HemisphereLight(colourOf(ambientLight.skyColour), colourOf(ambientLight.groundColour), ambientLight.intensity);
scene.add(skyGlow);
const sun = new THREE.DirectionalLight(colourOf(sunSettings.colour), sunSettings.intensity);
sun.castShadow = shadowsAreOn();
const shadowMapSize = sunSettings.shadowMapSize * graphicsLevel().shadowSharpnessShare;
sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
scene.add(sun, sun.target);

// For testing a moment of the day: ?hour=21 or ?weather=rain in the address (see sky.json).
const addressOptions = new URLSearchParams(location.search);
const skyAbove = new Sky(scene, sun, skyGlow, haze, skyBackground, {
  fixedHour: addressOptions.has('hour') ? Number(addressOptions.get('hour')) % 24 : null,
  fixedWeatherId: addressOptions.get('weather'),
});
const aeroplanes = new Aeroplanes(scene);
// Above the Low graphics level the camera draws the sky itself (cameraPicture.ts).
if (!surfacesAreRich) scene.add(buildSkyDome(renderer.capabilities.reversedDepthBuffer));
const clockLine = document.querySelector<HTMLDivElement>('#clock')!;

// The title is up while the map loads; it only lets the player through once the world is ready.
document.title = screens.gameName;
let isWorldReady = false;
showTitleScreen(() => {
  if (isWorldReady) openMenu('main');
});

// Asked for first and waited for below, so the map downloads at the same time.
const peopleAndAnimalsAreLoaded = Promise.all([loadPeople(), loadAnimals()]);
const walkingNetworkAnswer = fetch(gameFileAddress('chunks/walking-network.json'));
const cityIndexAnswer = fetch(gameFileAddress('outer/index.json'));
const manifest = manifestSchema.parse(await (await fetch(gameFileAddress('chunks/manifest.json'))).json());
// The nala is dug into the ground: the one place in the map that isn't at street level.
const nalaShape = manifest.nala ? new NalaShape(manifest.nala) : null;
// The canals run on past the edge of the detailed map; there the city round it has them.
const detailedAreas = { areas: manifest.areas, nala: manifest.nala, waterLines: manifest.waterLines.flatMap((waterLine) => partsWithin(waterLine.points, manifest.bounds).map((points) => ({ ...waterLine, points }))) };

const cityIndex = outerIndexSchema.parse(await (await cityIndexAnswer).json());
const cityDistricts = new CityDistricts(cityIndex.districtKeys);
/** What the detailed map lies in; the districts further off are joined on as the player gets near them. */
const homeDistricts = await cityDistricts.readFirst(manifest.bounds);
const roadFlyovers = [...manifest.flyovers, ...homeDistricts.flatMap(({ flyovers }) => flyovers)];
const { netEveryMetres, waterLevel } = generationRules.terrain;
const [landNet, waterLevelNet] = [netEveryMetres, waterLevel.netEveryMetres].map((stepMetres) => new HeightNet(netOver(cityIndex.bounds, stepMetres)));
const waterways = new Waterways(landNet, waterLevelNet, manifest.nala);
function joinLand({ land }: OuterDistrict): void {
  landNet.join(land.terrain);
  waterLevelNet.join(land.waterLevels);
  waterways.join(land);
}
homeDistricts.forEach(joinLand);
// The hills and slopes of the land, the canals cut into it, the banks a few roads stand on, and the flyovers.
const homeViaducts = [...manifest.viaducts, ...homeDistricts.flatMap(({ viaducts }) => viaducts)];
const raisedGround = new RaisedGround(landNet, manifest.raisedRoads, [...roadFlyovers, ...homeViaducts, ...manifest.footbridges.flatMap((footbridge) => footbridge.decks)], {
  longestOnBanksMetres: streetStyles.raisedGround.longestFlatPieceMetres,
  longestOnLandMetres: streetStyles.land.longestPieceMetres,
  shortestOnLandMetres: streetStyles.land.shortestPieceMetres,
  longestOnWaterBanksMetres: streetStyles.land.waterBankPieceMetres,
  errorMetres: streetStyles.land.errorMetres,
}, waterways);
if (manifest.nala) manifest.nala = withoutWhatIsUnderBridges(manifest.nala, raisedGround);
/** The simple city round the detailed map. */
const outerCity = new OuterCity(renderer, cityIndex, scene, raisedGround, cityDistricts);
const landSheet = new LandSheet(outerCity.bounds, nalaShape?.outline() ?? null, raisedGround, (box) => cityDistricts.isReady(box));
scene.add(landSheet.group);
const allFlyovers = [new Flyovers(roadFlyovers, raisedGround), new Flyovers(homeViaducts, raisedGround, 'railway')];
scene.add(...allFlyovers.map(({ group }) => group));
let trains: Trains | null = null;
fetch(gameFileAddress('outer/trains.json'))
  .then(async (answer) => {
    trains = new Trains(outerTrainsSchema.parse(await answer.json()).paths);
    scene.add(trains.group);
  })
  // The city is whole without them.
  .catch((error) => console.error('The trains failed to load', error));
const footbridgeWalkways = new FootbridgeWalkways(manifest.footbridges, raisedGround);
const ceilingAbove = (spot: { x: number; y: number; z: number }) => Math.min(footbridgeWalkways.ceilingAbove(spot), famousPlaces.ceilingAbove(spot));
const footbridges = manifest.footbridges.map((footbridge) => buildFootbridge(footbridge, raisedGround));
for (const { group } of footbridges) scene.add(group);
for (const banks of buildBanksMeshes(raisedGround)) scene.add(banks);

const birds = new Birds(scene, raisedGround.heightAt);

// Any deck at all, but no unevenness of the land. Not a game decision.
const ON_BRIDGE_FROM_METRES = 0.05;
/** The ground under a spot: down in the nala, on the land or a raised road, or on a flyover if the spot has a height (y) up there. */
function groundAt(spot: { x: number; z: number; y?: number }): Ground {
  const heightMetres = raisedGround.heightAt(spot.x, spot.z, spot.y);
  // Up on a bridge nobody is in the water below.
  const isUpOnBridge = spot.y !== undefined && heightMetres > raisedGround.heightAt(spot.x, spot.z) + ON_BRIDGE_FROM_METRES;
  if (isUpOnBridge) return { heightMetres, waterDepthMetres: 0 };
  if (nalaShape?.isInside(spot.x, spot.z)) {
    const inNala = nalaShape.groundAt(spot.x, spot.z);
    return { ...inNala, heightMetres: inNala.heightMetres + nalaShape.landUnder(spot.x, spot.z, raisedGround.dryGroundAt) };
  }
  const water = raisedGround.waterAt(spot.x, spot.z);
  return { heightMetres, waterDepthMetres: water ? Math.max(0, water.levelMetres - heightMetres) : 0 };
}
// Parks and water are few, so they're always shown.
scene.add(buildAreasMesh(manifest.areas, raisedGround), buildWaterGroup(manifest.areas, detailedAreas.waterLines, raisedGround));
scene.add(buildPavedGroundMesh(manifest.areas, raisedGround));
// Parked vehicles the player has taken from the map: they're drivable vehicles now, so
// their chunks stop drawing them (and stop treating their old spot as solid).
const takenVehicleIds = new Set<string>();
const walkingNetwork = walkingNetworkSchema.parse(await (await walkingNetworkAnswer).json());
/** The roads traffic drives on, all over the city: the detailed map's and the bigger ones outside. */
const cityRoads = emptyRoadNetwork();
const crossPaints: CrossPaint[] = [];
function joinRoads({ traffic: packedRoads }: OuterDistrict): void {
  const roads = unpackTraffic(packedRoads);
  joinNetwork(cityRoads, readRoadNetwork(roads, generationRules.drivableRoadKinds, trafficRules.oneWay));
  crossPaints.push(...crossPaintsOf(roads));
}
homeDistricts.forEach(joinRoads);
const chunkStreamer = new ChunkStreamer(renderer, scene, manifest, takenVehicleIds, raisedGround, roadSurfacesOf(walkingNetwork), crossPaints, outerCity);
if (manifest.nala && nalaShape) chunkStreamer.addWholeMapThing(buildNalaGroup(nalaShape, manifest.nala, raisedGround.dryGroundAt));
// The dump yards' kachra lies on open ground, wherever that ground is.
chunkStreamer.addWholeMapThing(buildLitterGroup(manifest.groundLitter, raisedGround.heightAt));

await peopleAndAnimalsAreLoaded;
// The people: the crowd wandering the walking network, and the quest characters standing where their quest files say.
// People keep off the main roads; traffic keeps off the footpaths (generation-rules.json).
const crowd = new Crowd(scene, readRoadNetwork(walkingNetwork, generationRules.pedestrianRoadKinds), manifest.buildingCount, footingAt);
const traffic = new Traffic(scene, cityRoads, takenVehicleIds, raisedGround.heightAt, crowd, manifest.groundLitter);
const trafficSignals = new TrafficSignals(traffic.signalClock, raisedGround.heightAt);
scene.add(trafficSignals.group);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
cityDistricts.join = async (district) => {
  joinLand(district);
  raisedGround.addDecks([...district.flyovers, ...district.viaducts]);
  // Each of these takes a while: not all in one frame.
  await nextFrame();
  joinRoads(district);
  traffic.learnRoads();
  trafficSignals.learnJunctions();
  for (const [flyovers, carries] of [[district.flyovers, 'road'], [district.viaducts, 'railway']] as const) {
    if (flyovers.length === 0) continue;
    await nextFrame();
    const built = new Flyovers(flyovers, raisedGround, carries);
    allFlyovers.push(built);
    scene.add(built.group);
  }
};
const animals = new StreetAnimals(scene, readRoadNetwork(walkingNetwork, generationRules.pedestrianRoadKinds), surfaceAt, (circle) => collisionWorld.resolve(circle, circle.radius, chunkStreamer.chunksNear(circle), [], Infinity, 0, movement.stepUpMetres));
const questCast = new QuestCast(scene, quests, raisedGround.heightAt);
const gameState = new GameState(quests);
gameState.loadFromBrowser();
// The clock carries on from the save, unless ?hour is holding it still for a test.
if (gameState.place && !addressOptions.has('hour')) skyAbove.hour = gameState.place.hourOfDay;

// ---------------------------------------------------------------------------
// Screen elements
// ---------------------------------------------------------------------------

const interactPrompt = document.querySelector<HTMLDivElement>('#interact-prompt')!;
const staminaBar = document.querySelector<HTMLDivElement>('#stamina-bar')!;
const staminaFill = document.querySelector<HTMLDivElement>('#stamina-fill')!;
const inventoryButton = document.querySelector<HTMLButtonElement>('#inventory-button')!;
const pauseButton = document.querySelector<HTMLButtonElement>('#pause-button')!;
// The two round buttons only show an icon, so their names are for screen readers and tooltips.
inventoryButton.ariaLabel = inventoryButton.title = screens.hud.inventoryButton;
pauseButton.ariaLabel = pauseButton.title = screens.hud.pauseButton;
document.querySelector<HTMLDivElement>('#rotate-phone')!.textContent = screens.hud.rotatePhone;
// Phones that allow it (Android) go full screen on the first touch; iPhone Safari has no such function, so the call is skipped there.
if (window.matchMedia('(pointer: coarse)').matches) {
  window.addEventListener('pointerup', () => void document.documentElement.requestFullscreen?.().catch(() => {}), { once: true });
}
const miniMapCanvas = document.querySelector<HTMLCanvasElement>('#mini-map')!;
miniMapCanvas.title = screens.hud.miniMapButton;
const miniMap = new MiniMap(miniMapCanvas, (spot, reachMetres) => {
  const outer = outerCity.areasNear(spot, reachMetres);
  return { nala: detailedAreas.nala, areas: [...detailedAreas.areas, ...outer.areas], waterLines: [...detailedAreas.waterLines, ...outer.waterLines] };
});
const fullMap = new FullMap(document.querySelector<HTMLCanvasElement>('#full-map')!, manifest, detailedAreas, outerCity);
const input = new PlayerInput(canvas, document.querySelector<HTMLDivElement>('#touch-controls')!);

// ---------------------------------------------------------------------------
// The player
// ---------------------------------------------------------------------------

/** Not a game decision. */
const LAND_ROUND_START_METRES = 300;
const spawn = toWorld(character.spawn.lat, character.spawn.lon);
// For testing another part of the map: ?at=28.4875,77.3125 in the address starts the player there (this visit only; it isn't saved).
const [testLat, testLon] = (addressOptions.get('at') ?? '').split(',').map(Number);
// A test visit (?at or ?hour in the address) must not overwrite where the player really was.
const isTestVisit = addressOptions.has('at') || addressOptions.has('hour');
const startAt = Number.isFinite(testLat) && Number.isFinite(testLon) ? toWorld(testLat, testLon) : (gameState.place ?? spawn);
// The ground where the player and the vehicles they left stand has to be there before they are put on it.
await Promise.all([startAt, ...(gameState.vehicles?.leftAt ?? [])].map((spot) => cityDistricts.whenReady(boxRound(spot, LAND_ROUND_START_METRES))));
const player = {
  position: new THREE.Vector3(startAt.x, playerHeightOn(groundAt(startAt)), startAt.z),
  headingDegrees: gameState.place?.headingDegrees ?? character.spawn.headingDegrees,
  // Grows as the player walks; the figure's arms and legs swing with it.
  stridePhase: 0,
  /** How fast they are going on foot right now, and how hard arms and legs are swinging for it. */
  metresPerSecond: 0,
  effortShown: 0,
  // A jump: how far the feet are off the ground, and how fast they are going up (negative = coming down).
  airMetres: 0,
  upwardMetresPerSecond: 0,
  /** Whether they want to be crouched, and how far down they are right now (0 to 1). */
  isCrouching: false,
  crouchedShare: 0,
  /** How far the eyes are from standing height (0) to just over the water (1). */
  eyesSwimmingShare: 0,
  // Sprint stamina: 1 = full, 0 = empty. Out of breath ("winded") means jogging until it refills enough.
  stamina: 1,
  isWinded: false,
};
let looks: CharacterLooks | null = loadCharacterLooks();
let figure: CharacterFigure | null = null;

/** Draws the player with these looks; null takes the figure away (no character yet). */
function showFigure(newLooks: CharacterLooks | null): void {
  if (figure) {
    figure.group.removeFromParent();
    figure = null;
  }
  if (!newLooks) return;
  figure = buildCharacterFigure(newLooks);
  seatOrStandFigure();
}

/** On the driver's seat of the vehicle the player is in, or else on their feet in the street. */
function seatOrStandFigure(): void {
  if (!figure) return;
  if (currentVehicle) currentVehicle.seatDriver(figure);
  else {
    figure.setPose(null);
    scene.add(figure.group);
  }
}

const famousPlaces = new FamousPlaces(scene, raisedGround, cityDistricts, chunkStreamer.grownTrees, () => chunkStreamer.lookAgain(), (spot, withinMetres) => allFlyovers.flatMap((flyovers) => flyovers.railwaysNear(spot, withinMetres)));
outerCity.whenStationsArrive = (stations, railwayStations) => famousPlaces.addStations(stations, railwayStations);
chunkStreamer.treesBeside = () => famousPlaces.treeSpots();
const stationPeople = new StationPeople(scene);
const platformPeople = new PlatformPeople(scene);
const collisionWorld = new CollisionWorld(manifest, takenVehicleIds, nalaShape, outerCity.bounds);

/** Water this deep is swum in; anything shallower is waded through on the bed. */
function isDeepEnoughToSwim(ground: Ground): boolean {
  return ground.waterDepthMetres > movement.water.swimWhenDeeperThanMetres;
}

/** How high the player's figure belongs on this ground: feet on it, or, swimming, lying just under the water's surface. */
function playerHeightOn(ground: Ground): number {
  if (!isDeepEnoughToSwim(ground)) return ground.heightMetres;
  return ground.heightMetres + ground.waterDepthMetres - movement.water.bodyBelowSurfaceMetres;
}

/** Moves the player up or down towards where they belong, a little each frame: wading in or starting to swim is a glide, not a jump. */
function settlePlayerHeight(secondsPassed: number): void {
  const furthestThisFrame = movement.water.settleMetresPerSecond * secondsPassed;
  const ground = groundAt(player.position);
  // Up onto a pavement in one easy step; wading and swimming know nothing of pavements.
  const wantedHeight = ground.waterDepthMetres > 0 ? playerHeightOn(ground) : footingAt(player.position.x, player.position.z, player.position.y);
  const stillToGo = wantedHeight - player.position.y;
  player.position.y += THREE.MathUtils.clamp(stillToGo, -furthestThisFrame, furthestThisFrame);
}

/** Puts the player somewhere at once (a loaded save, stepping out of a vehicle), already at the right height. */
function putPlayerAt(spot: { x: number; z: number; y?: number }): void {
  player.position.set(spot.x, playerHeightOn(groundAt(spot)), spot.z);
}

/** How high somebody on foot stands: on the ground, up on a pavement, a slab or a low heap, or on a flyover if they are up there. */
function footingAt(x: number, z: number, standingAt?: number): number {
  const heightMetres = raisedGround.heightAt(x, z, standingAt);
  if (standingAt !== undefined && raisedGround.isUpOnDeck({ x, y: standingAt, z })) return heightMetres;
  const stepMetres = stepHeightAt({ x, z }, collisionWorld.stepsNear({ x, z }, 0, chunkStreamer.loadedChunksData).filter((step) => step.jumpedOverAtMetres === null));
  return heightMetres + (stepMetres > 0 ? stepMetres + streetStyles.surfaceHeightsMetres.road : 0);
}

/** How high what is drawn at a spot is: the pavement there, or else the road, which lies a little above the bare ground. */
function surfaceAt(x: number, z: number): number {
  const pavementMetres = pavementHeightAt({ x, z }, chunkStreamer.loadedChunksData);
  return raisedGround.heightAt(x, z) + (pavementMetres || streetStyles.surfaceHeightsMetres.road);
}

/** Whether something at a spot and height is up on a flyover, with room for others to pass underneath. */
const isUpOnFlyover = ({ x, y, z }: { x: number; y: number; z: number }) => isOverhead(y, raisedGround.heightAt(x, z));

/** The columns, stairs and low ramps of a footbridge, for whoever is on the ground beside them. */
const footbridgeSolidsBeside = (position: { x: number; y: number; z: number }) => (isUpOnFlyover(position) ? [] : footbridgeWalkways.outlinesNear(position));

/** The low walls along the road of a flyover or a bridge, for whoever is up there. */
const flyoverWallsBeside = (position: { x: number; y: number; z: number }) => allFlyovers.flatMap((flyovers) => flyovers.wallsNear(position, FLYOVER_WALLS_WITHIN_METRES));
/** What stands beside the railway and under the power lines. */
const landmarksBeside = (position: { x: number; y: number; z: number }) => (isUpOnFlyover(position) ? [] : outerCity.solidsNear(position, FLYOVER_WALLS_WITHIN_METRES));

/** Where the player gets to on foot when they want to stand at a spot: between the railings of a footbridge, or around whatever is solid on the ground. */
function whereOnFoot(wanted: { x: number; z: number }): { x: number; z: number } {
  // In steps no longer than the player is wide: at a low frame rate one long sprinting step would land past a railing.
  const { x, y, z } = player.position;
  const stepCount = Math.max(1, Math.ceil(Math.hypot(wanted.x - x, wanted.z - z) / movement.collisionRadiusMetres));
  let onFootbridge: { x: number; z: number } | null = { x, z };
  for (let step = 0; step < stepCount && onFootbridge; step++) {
    const nextStep = { x: onFootbridge.x + (wanted.x - x) / stepCount, z: onFootbridge.z + (wanted.z - z) / stepCount };
    onFootbridge = footbridgeWalkways.walk({ ...onFootbridge, y }, nextStep, movement.collisionRadiusMetres);
  }
  if (onFootbridge) return onFootbridge;
  const clearsMetres = player.airMetres > 0 ? player.airMetres + movement.jump.legsUpMetres : 0;
  // Whoever jumps high enough gets over the low wall of a flyover, as over a fence.
  const walls = clearsMetres > streetStyles.flyovers.parapet.heightMetres ? [] : flyoverWallsBeside(player.position);
  const inTheWay = [...freeVehicleOutlines(y), ...peopleOutlines(), ...footbridgeSolidsBeside(player.position), ...landmarksBeside(player.position), ...famousPlaces.wallsForFeet({ x, y: y + clearsMetres, z }, FAMOUS_WALLS_WITHIN_METRES), ...(trains?.outlinesNear(player.position) ?? []), ...walls];
  const stepsUpMetres = pavementHeightAt(player.position, chunkStreamer.loadedChunksData) + Math.max(movement.stepUpMetres, clearsMetres);
  if (!raisedGround.isUpOnDeck(player.position)) return collisionWorld.resolve(wanted, movement.collisionRadiusMetres, chunkStreamer.loadedChunksData, inTheWay, Infinity, clearsMetres, stepsUpMetres);
  // The walls are thin, so again in small steps.
  let onDeck = { x, z };
  for (let step = 0; step < stepCount; step++) onDeck = collisionWorld.resolve({ x: onDeck.x + (wanted.x - x) / stepCount, z: onDeck.z + (wanted.z - z) / stepCount }, movement.collisionRadiusMetres, null, inTheWay);
  return onDeck;
}

// Further than any vehicle is long. Not game decisions.
const SIGNAL_POLES_WITHIN_METRES = 15;
const FLYOVER_WALLS_WITHIN_METRES = 15;
const FAMOUS_WALLS_WITHIN_METRES = 3;
/** Outlines of everyone standing or walking nearby, the quest props and the traffic, for bumping into. */
function peopleOutlines() {
  const inStation = [...stationPeople.outlines(player.position), ...platformPeople.outlines(player.position)];
  // People, animals and quest characters keep to the ground: up on a flyover the player passes over them.
  const onTheGround = isUpOnFlyover(player.position) ? [] : [...crowd.outlines(), ...questCast.outlines(), ...animals.outlines()];
  return [...onTheGround, ...inStation, ...traffic.outlines(player.position.y), ...(isUpOnFlyover(player.position) ? [] : trafficSignals.outlinesNear(player.position, SIGNAL_POLES_WITHIN_METRES))];
}
const NOBODY_WAITS: WaitingSpot[] = [];
/** The metro station whose passengers are out: the one the player is at. */
function stationHere(): { forPeople: StationForPeople; moving: MovingParts } | null {
  const here = isPlaying() || mode === 'talk' ? famousPlaces.stationNear(player.position, metroRules.people.withinMetres) : null;
  return here && { forPeople: here.station.forPeople, moving: here.moving };
}
const followCamera = new FollowCamera(camera, player.headingDegrees);

// Vehicles that can move: the one waiting at the start, plus any the player has taken from
// the map. They stay where the player leaves them; the save remembers where.
const startingSpot = toWorld(driving.startingVehicle.parkedAt.lat, driving.startingVehicle.parkedAt.lon);
const freeVehicles: DrivableVehicle[] = [
  new DrivableVehicle('starting-vehicle', driving.startingVehicle.type, driving.startingVehicle.colour, startingSpot, driving.startingVehicle.parkedAt.headingDegrees, raisedGround.heightAt),
];
for (const vehicle of freeVehicles) scene.add(vehicle.group);
let currentVehicle: DrivableVehicle | null = null;
restoreSavedVehicles();

/** Outlines of the free vehicles, except `except`, for something standing at `heightMetres` to bump into. */
function freeVehicleOutlines(heightMetres: number, except: DrivableVehicle | null = null) {
  return freeVehicles.filter((vehicle) => vehicle !== except && isSameLevel(vehicle.position.y, heightMetres)).map((vehicle) => vehicle.outline);
}

/** A vehicle the player is standing next to: a free one, or one still parked in a loaded chunk. */
type ReachableVehicle = { free: DrivableVehicle } | { parked: ParkedVehicle; chunk: ChunkData };

function reachableVehicle(): ReachableVehicle | null {
  // "Next to" = within reach of the vehicle's edge, roughly: its half-length plus the reach.
  const isClose = (spot: { x: number; z: number }, type: string) =>
    Math.hypot(spot.x - player.position.x, spot.z - player.position.z) <= driving.enterReachMetres + streetStyles.vehicles[type].lengthMetres / 2;
  const free = freeVehicles.find((vehicle) => !vehicle.isSunk && isSameLevel(vehicle.position.y, player.position.y) && isClose(vehicle.position, vehicle.type));
  if (free) return { free };
  // The map parks vehicles on the ground only.
  if (isUpOnFlyover(player.position)) return null;
  for (const chunk of chunkStreamer.loadedChunksData) {
    const parked = chunk.parkedVehicles.find((vehicle) => !takenVehicleIds.has(vehicle.id) && isClose(vehicle, vehicle.type));
    if (parked) return { parked, chunk };
  }
  return null;
}

/** Turns a parked vehicle from the map into a free one the player can drive. */
function takeParkedVehicle(parked: ParkedVehicle, chunk: ChunkData): DrivableVehicle {
  takenVehicleIds.add(parked.id);
  collisionWorld.forgetChunk(chunk);
  traffic.forgetChunk(chunk);
  chunkStreamer.refreshParkedVehicles(chunk);
  return addFreeVehicle(parked.id, parked.type, parked.colour, parked, parked.headingDegrees);
}

function addFreeVehicle(id: string, type: string, colour: string, spot: WorldPoint, headingDegrees: number): DrivableVehicle {
  const vehicle = new DrivableVehicle(id, type, colour, spot, headingDegrees, raisedGround.heightAt);
  // Parked on a bank, it starts at the bank's height.
  vehicle.restOnGround(groundAt(spot));
  freeVehicles.push(vehicle);
  scene.add(vehicle.group);
  return vehicle;
}

/** Puts every vehicle where the save says: the ones the player moved where they were left, all the others back where the map has them. */
function restoreSavedVehicles(): void {
  const [startingVehicle, ...takenVehicles] = freeVehicles;
  for (const vehicle of takenVehicles) {
    scene.remove(vehicle.group);
    vehicle.dispose();
  }
  freeVehicles.length = 1;
  takenVehicleIds.clear();
  startingVehicle.position.set(startingSpot.x, raisedGround.heightAt(startingSpot.x, startingSpot.z), startingSpot.z);
  startingVehicle.headingDegrees = driving.startingVehicle.parkedAt.headingDegrees;

  for (const saved of gameState.vehicles?.leftAt ?? []) {
    // A kind of vehicle that has since been removed from street-styles.json, or a colour removed from palettes.json, can't be drawn.
    if (!streetStyles.vehicles[saved.type] || !palettes.colours[saved.colour]) continue;
    if (saved.id === startingVehicle.id) {
      startingVehicle.position.set(saved.x, saved.y ?? raisedGround.heightAt(saved.x, saved.z), saved.z);
      startingVehicle.headingDegrees = saved.headingDegrees;
    } else {
      takenVehicleIds.add(saved.id);
      addFreeVehicle(saved.id, saved.type, saved.colour, saved, saved.headingDegrees);
    }
  }
  const sunkVehicleIds = new Set((gameState.vehicles?.leftAt ?? []).filter((saved) => saved.sunk).map((saved) => saved.id));
  for (const vehicle of freeVehicles) {
    vehicle.speed = 0;
    vehicle.isSunk = sunkVehicleIds.has(vehicle.id);
    vehicle.restOnGround(groundAt(vehicle.position));
  }
  // Chunks already on screen still show (and treat as solid) the parked vehicles as they were.
  for (const chunk of chunkStreamer.allLoadedChunksData) {
    collisionWorld.forgetChunk(chunk);
    traffic.forgetChunk(chunk);
    chunkStreamer.refreshParkedVehicles(chunk);
  }
  // On a test visit the player starts on foot at the test spot, not in a vehicle somewhere else.
  currentVehicle = isTestVisit ? null : (freeVehicles.find((vehicle) => vehicle.id === gameState.vehicles?.drivingId && !vehicle.isSunk) ?? null);
}

/**
 * Sprinting drains stamina; anything else refills it. Running out leaves the player
 * winded: holding sprint only jogs until the bar is back to `sprintAgainAtShare`.
 * Returns whether the player is actually sprinting this frame.
 */
function updateStamina(secondsPassed: number, wantsToSprint: boolean, slopeAhead = 0): boolean {
  const { sprintSeconds, refillSeconds, sprintAgainAtShare } = movement.stamina;
  const isSprinting = wantsToSprint && !player.isWinded;
  if (isSprinting) {
    // Sprinting uphill is harder work; downhill costs no less than the flat.
    const timesAsTiring = 1 + Math.max(0, slopeAhead) * movement.slopes.sprintDrainPerSlope;
    player.stamina = Math.max(0, player.stamina - (secondsPassed * timesAsTiring) / sprintSeconds);
    if (player.stamina === 0) player.isWinded = true;
  } else {
    player.stamina = Math.min(1, player.stamina + secondsPassed / refillSeconds);
    if (player.isWinded && player.stamina >= sprintAgainAtShare) player.isWinded = false;
  }
  staminaFill.style.width = `${player.stamina * 100}%`;
  staminaBar.classList.toggle('is-winded', player.isWinded);
  return isSprinting;
}

/** Swings the player's arms and legs; how hard follows what they do a moment behind, so setting off and stopping are not a snap. */
function animatePlayer(effort: number, secondsPassed: number): void {
  const mostChange = (3 * secondsPassed) / movement.limbsSettleSeconds;
  player.effortShown += THREE.MathUtils.clamp(effort - player.effortShown, -mostChange, mostChange);
  figure?.animate(player.stridePhase, player.effortShown, { seconds: clock.elapsedTime, isInCompany: mode === 'talk' });
}

/** Takes off when asked to, and carries a jump on for one frame. Nobody jumps out of the water. */
function jump(secondsPassed: number, isInWater: boolean): void {
  const { heightMetres, gravityMetresPerSecondSquared } = movement.jump;
  const wantsToJump = input.takeJumpPress();
  if (wantsToJump && !isInWater && player.airMetres === 0) {
    player.upwardMetresPerSecond = Math.sqrt(2 * gravityMetresPerSecondSquared * heightMetres);
    player.isCrouching = false;
  }
  if (player.airMetres === 0 && player.upwardMetresPerSecond === 0) return;
  // Exact for steady gravity, so a jump is as high on a slow computer as on a fast one.
  player.airMetres += player.upwardMetresPerSecond * secondsPassed - (gravityMetresPerSecondSquared * secondsPassed ** 2) / 2;
  player.upwardMetresPerSecond -= gravityMetresPerSecondSquared * secondsPassed;
  if (player.airMetres <= 0) land();
  // Into the pose in the first part of the way up, out of it in the last part of the way down.
  else figure?.setJumping(Math.min(1, (player.airMetres / heightMetres) * 3));
}

function land(): void {
  player.airMetres = 0;
  player.upwardMetresPerSecond = 0;
  figure?.setJumping(0);
}

/** C bends the knees, C again straightens them; so does sprinting, and water. */
function crouch(secondsPassed: number, mustStandUp: boolean): void {
  const wasPressed = input.takeCrouchPress();
  if (wasPressed) player.isCrouching = !player.isCrouching;
  // Not in the moment they bend down: a stick still pushed all the way only stops meaning "sprint" from the next frame on.
  else if (mustStandUp) player.isCrouching = false;
  const mostChange = secondsPassed / movement.crouch.secondsToBend;
  player.crouchedShare += THREE.MathUtils.clamp(Number(player.isCrouching) - player.crouchedShare, -mostChange, mostChange);
  figure?.setCrouching(player.crouchedShare);
}

/** Upright at once: before sitting down in a vehicle, or when somewhere else starts. */
function standUp(): void {
  player.isCrouching = false;
  player.crouchedShare = 0;
  figure?.setCrouching(0);
}

/** The step under the player takes them along, whether they walk or stand. */
function rideEscalator(secondsPassed: number): void {
  const carried = player.airMetres === 0 && famousPlaces.stationNear(player.position, 0)?.moving.carries(player.position);
  if (!carried) return;
  const { x, z } = whereOnFoot({ x: player.position.x + carried.x * secondsPassed, z: player.position.z + carried.z * secondsPassed });
  player.position.set(x, player.position.y, z);
}

/** The ticket gate the player could tap their card at. */
function ticketGateNear(): MovingParts | null {
  const moving = famousPlaces.stationNear(player.position, 0)?.moving;
  moving?.makeWayFor(player.position);
  return moving?.isShutNear('card', player.position, metroRules.doors.cardWithinMetres) ? moving : null;
}

let wasSearched = false;
/** At the security check of a metro station the player holds out their arms like everybody else. */
function standToBeSearched(): void {
  const isSearched = mode === 'walk' && stationPeople.isPlayerSearched;
  if (isSearched !== wasSearched && !currentVehicle) figure?.setPose(isSearched ? 'searched' : null);
  wasSearched = isSearched;
}

// ---- In the metro ----

let trainRide: TrainRide | null = null;

/** Call once the trains have moved: whoever is in one moves with it, and so does the camera. */
function goWithTheTrain(): void {
  if (!trainRide) return;
  const carried = trainRide.carry(trains?.close ?? []);
  if (!carried) {
    // It has gone where the map has no track: the player stands in the street below.
    trainRide = null;
    putPlayerAt({ x: player.position.x, z: player.position.z });
    seatOrStandFigure();
    return;
  }
  player.position.copy(carried.position);
  player.headingDegrees = (player.headingDegrees + carried.turnedDegrees + 360) % 360;
  followCamera.carryAlong(carried.moved, carried.turnedDegrees);
}

function getIntoTrain(ride: TrainRide): void {
  land();
  standUp();
  trainRide = ride;
}

function getOutOfTrain(): void {
  trainRide?.standUp();
  trainRide = null;
  seatOrStandFigure();
}

/** Walks about in the train for one frame; returns the heading they're walking in, or null when standing or sitting. */
function walkInTrain(ride: TrainRide, secondsPassed: number): number | null {
  const { directionX, directionZ, length, effort, isRunning } = wishedWay();
  input.takeJumpPress();
  input.takeCrouchPress();
  updateStamina(secondsPassed, false);
  if (ride.seat && effort >= 0.05) {
    ride.standUp();
    figure?.setPose(null);
  }
  if (ride.seat) {
    player.headingDegrees = ride.seatHeadingDegrees;
    animatePlayer(0, secondsPassed);
    return null;
  }
  const isWalking = effort >= 0.05;
  const speed = isWalking ? Math.min((isRunning ? movement.runMetresPerSecond : movement.walkMetresPerSecond) * effort, player.metresPerSecond + movement.speedUpMetresPerSecondSquared * secondsPassed) : 0;
  const metres = isWalking ? (speed * secondsPassed) / length : 0;
  const movedMetres = ride.walk({ x: directionX * metres, z: directionZ * metres }, secondsPassed, stationPeople.standingIn(ride.train.id));
  player.position.copy(ride.position);
  player.metresPerSecond = speed;
  if (ride.isOut) getOutOfTrain();
  if (!isWalking) {
    animatePlayer(0, secondsPassed);
    return null;
  }
  return strideTowards(directionX, directionZ, movedMetres, speed, movement.strideMetres, effort * (isRunning ? 2 : 1), secondsPassed);
}

let doorsChimedFor: string | null = null;
/** What the train says: the next stop, and the notes before its doors shut. At its last stop nobody can stay in. */
function hearTheTrain({ train }: TrainRide): void {
  const { stop, nextStop, metresPerSecond } = train;
  const { text, doorChime } = rideRules;
  rollWheels(Math.min(1, (metresPerSecond * 3.6) / landmarks.trains.kinds.metro.topSpeedKmh));
  if (!stop) {
    showTrainLine(nextStop && fillIn(nextStop.isLast ? text.nextIsLast : text.nextStop, { name: nextStop.name }));
    return;
  }
  const shutsInSeconds = stop.leftSeconds - trainDoorRules.shutSeconds - trainDoorRules.movesSeconds;
  if (shutsInSeconds < doorChime.beforeTheyShutSeconds && doorsChimedFor !== stop.id) {
    doorsChimedFor = stop.id;
    chimeOfDoors();
  }
  showTrainLine(fillIn(stop.isLast ? text.atLastStop : text.atStop, { name: stop.name, seconds: Math.max(0, Math.ceil(shutsInSeconds)) }));
  const outside = stop.isLast && shutsInSeconds < 0 ? trainRide?.spotOutside : null;
  if (!outside) return;
  getOutOfTrain();
  player.position.copy(outside);
  notify(fillIn(text.putOut, { name: stop.name }));
}

/** On the platform of a metro station: which train comes next. */
function announceNextTrain(): void {
  const isInStation = mode === 'walk' && !trainRide && famousPlaces.stationNear(player.position, 0) !== null;
  const arrival = isInStation ? trains?.nextAt(player.position) : null;
  if (!arrival) {
    showTrainLine(null);
    return;
  }
  const { towards, nextStop, inSeconds } = arrival;
  const { text } = rideRules;
  const [comes, isHere] = nextStop === towards ? [text.comesForOneStop, text.isHereForOneStop] : [text.comes, text.isHere];
  showTrainLine(nextStop === null ? text.endsHere : fillIn(inSeconds > 0 ? comes : isHere, { towards, next: nextStop, seconds: Math.ceil(inSeconds) }));
}

/** Where the player wants to go on foot. "Forward" is away from the camera, like in third-person games. */
function wishedWay() {
  const wish = input.readMovement();
  // Sprint by itself, without a direction, runs the way the player is facing.
  const sprintsAhead = wish.running && wish.forward === 0 && wish.right === 0;
  const effort = sprintsAhead ? 1 : Math.min(1, Math.hypot(wish.forward, wish.right));
  const forward = directionOfHeading(sprintsAhead ? player.headingDegrees : followCamera.headingDegrees);
  const right = { x: -forward.z, z: forward.x };
  const pushedAhead = sprintsAhead ? 1 : wish.forward;
  const directionX = forward.x * pushedAhead + right.x * wish.right;
  const directionZ = forward.z * pushedAhead + right.z * wish.right;
  return { directionX, directionZ, length: Math.hypot(directionX, directionZ), effort, isRunning: wish.running };
}

/** Turns the player the way they walk and moves their legs; returns that way. `swing`: 1 walking, 2 jogging, 3 sprinting. */
function strideTowards(directionX: number, directionZ: number, movedMetres: number, speed: number, strideMetres: number, swing: number, secondsPassed: number): number {
  const walkingHeading = (Math.atan2(directionX, -directionZ) * 180) / Math.PI;
  player.stridePhase += (movedMetres / strideMetres) * Math.PI;
  const turnAllowed = movement.turnDegreesPerSecond * secondsPassed;
  player.headingDegrees = (player.headingDegrees + THREE.MathUtils.clamp(headingDifference(player.headingDegrees, walkingHeading), -turnAllowed, turnAllowed) + 360) % 360;
  // Pushing against a wall, the legs do not run on the spot.
  const gettingAnywhereShare = Math.min(1, movedMetres / Math.max(0.0001, speed * secondsPassed));
  animatePlayer(swing * gettingAnywhereShare, secondsPassed);
  return walkingHeading;
}

/** Moves the player for one frame; returns the heading they're walking in, or null when standing. */
function walk(secondsPassed: number): number | null {
  if (input.touch) input.touch.pushingRuns = !player.isCrouching;
  if (trainRide) return walkInTrain(trainRide, secondsPassed);
  rideEscalator(secondsPassed);
  const { directionX, directionZ, length, effort, isRunning } = wishedWay();
  // In the nala: wading while the water is shallow, swimming once it is deep.
  const groundHere = groundAt(player.position);
  const isInWater = groundHere.waterDepthMetres > 0;
  const isSwimming = isDeepEnoughToSwim(groundHere);
  figure?.setSwimming(isSwimming);
  jump(secondsPassed, isInWater);
  crouch(secondsPassed, isRunning || isInWater);

  const ride = effort >= 0.05 ? TrainRide.boardFrom(player.position, { x: directionX / length, z: directionZ / length }, trains?.close ?? []) : null;
  if (ride) {
    getIntoTrain(ride);
    return walkInTrain(ride, secondsPassed);
  }
  // The slope of the ramp or bank in the direction walked: rise over distance, uphill positive. Water has its own pace.
  const lookAhead = movement.slopes.lookAheadMetres;
  const slopeAhead =
    length === 0 || isInWater
      ? 0
      : (raisedGround.heightAt(player.position.x + (directionX / length) * lookAhead, player.position.z + (directionZ / length) * lookAhead, player.position.y) - raisedGround.heightAt(player.position.x, player.position.z, player.position.y)) / lookAhead;
  // Nobody sprints through water.
  const isSprinting = updateStamina(secondsPassed, isRunning && effort >= 0.05 && !isInWater, slopeAhead);

  // Even standing still, stay out of anything solid (e.g. a chunk that just loaded around the player).
  if (effort < 0.05) {
    updateStamina(secondsPassed, false);
    const settled = whereOnFoot(player.position);
    player.position.set(settled.x, player.position.y, settled.z);
    settlePlayerHeight(secondsPassed);
    player.metresPerSecond = 0;
    animatePlayer(0, secondsPassed);
    return null;
  }

  // Holding sprint: a full sprint while there's stamina, a jog once winded; otherwise a walk.
  const speedOnLand = !isRunning ? movement.walkMetresPerSecond * (player.isCrouching ? movement.crouch.speedShare : 1) : isSprinting ? movement.sprintMetresPerSecond : movement.runMetresPerSecond;
  const fullSpeed = isSwimming ? movement.water.swimMetresPerSecond : isInWater ? speedOnLand * movement.water.wadeSpeedShare : speedOnLand;
  const speed = Math.min(fullSpeed * effort * paceShareOnSlope(slopeAhead), player.metresPerSecond + movement.speedUpMetresPerSecondSquared * secondsPassed);
  const wanted = { x: player.position.x + (directionX / length) * speed * secondsPassed, z: player.position.z + (directionZ / length) * speed * secondsPassed };
  const resolved = whereOnFoot(wanted);
  const movedMetres = Math.hypot(resolved.x - player.position.x, resolved.z - player.position.z);
  player.position.set(resolved.x, player.position.y, resolved.z);
  player.metresPerSecond = speed;
  settlePlayerHeight(secondsPassed);

  // One stride is half a swing cycle (left leg forward, then right); sprinting strides are longer. A swimmer's arm stroke counts the same way.
  const strideMetres = isSwimming ? movement.water.swimStrokeMetres : isSprinting ? movement.sprintStrideMetres : movement.strideMetres;
  return strideTowards(directionX, directionZ, movedMetres, speed, strideMetres, effort * (isSprinting ? 3 : isRunning ? 2 : 1), secondsPassed);
}

/** Asked to get out while still moving: the driver is braking to a stop first. */
let isStoppingToGetOut = false;
// Whether they have let go of the throttle since asking; many press F with it still held down.
let hasLetGoOfThrottle = false;

/** Drives the current vehicle for one frame; returns the way it's going, or null when (nearly) stopped. */
function driveVehicle(vehicle: DrivableVehicle, secondsPassed: number): number | null {
  const wish = input.readMovement();
  // Pressing on after all means staying in.
  if (wish.forward <= 0.05) hasLetGoOfThrottle = true;
  else if (hasLetGoOfThrottle) isStoppingToGetOut = false;
  if (isStoppingToGetOut) wish.forward = -Math.sign(vehicle.speed);
  const movedMetres = vehicle.drive(secondsPassed, wish, collisionWorld, [...chunkStreamer.loadedChunksData], [...freeVehicleOutlines(vehicle.position.y, vehicle), ...peopleOutlines(), ...flyoverWallsBeside(vehicle.position), ...landmarksBeside(vehicle.position), ...famousPlaces.wallsForWheels(vehicle.position, FLYOVER_WALLS_WITHIN_METRES)], groundAt(vehicle.position), footbridgeWalkways);
  // The engine note follows speed (either direction) and revs while the throttle is pressed.
  // Climbing with the throttle down, the engine labours: its note rises as if the throttle were pressed harder.
  const climbingStrain = 1 + Math.max(0, vehicle.slopeAhead) * driving.slopes.engineStrainPerSlope;
  updateEngine(Math.min(1, Math.abs(vehicle.speed) / vehicle.profile.handling.topSpeedMetresPerSecond), Math.max(0, wish.forward) * climbingStrain);
  const jolt = vehicle.takeJolt();
  if (jolt > 0) soundThud(driving.bumps.thud, jolt);
  // The player goes wherever the vehicle goes. Someone pushing a thela walks in step with it.
  player.position.copy(vehicle.position);
  player.headingDegrees = vehicle.headingDegrees;
  player.stridePhase += (movedMetres / movement.strideMetres) * Math.PI;
  figure?.animate(player.stridePhase, movedMetres > 0 ? 1 : 0);
  const isMoving = Math.abs(vehicle.speed) > 0.5;
  return isMoving ? vehicle.headingDegrees : null;
}

let secondsUntilPlaceIsLookedUp = 0;
let regionNow: Region | null = null;
/** The road the place is called after, beyond the detailed map. */
let outsideRoadNow: string | null = null;
/** Names the part of town when it changes, and a vehicle just got into, in the corner of the screen. */
function lookUpPlace(secondsPassed: number): void {
  secondsUntilPlaceIsLookedUp -= secondsPassed;
  if (secondsUntilPlaceIsLookedUp > 0) return;
  secondsUntilPlaceIsLookedUp = placeNames.lookAgainSeconds;
  regionNow = regionFrom(regionNow, player.position, manifest.regions);
  const isOutside = !regionNow && !isWithin(manifest.bounds, player.position);
  outsideRoadNow = isOutside ? roadNameNear(outsideRoadNow, player.position, chunkStreamer.chunksNear(player.position).flatMap((chunk) => chunk.roads)) : null;
  const place = isOutside ? { name: outsideRoadNow ?? placeNames.outside.name, area: placeNames.outside.area } : { name: regionNow?.name ?? placeNames.neighbourhood, area: regionNow?.town ?? null };
  showPlace(place, currentVehicle ? vehicleNameOf(currentVehicle.type) : null);
}

/** Whether the picture is what the player's own eyes see; on the pause menu's map it is the map's. */
function isSeenThroughEyes(): boolean {
  return followCamera.view === 'eyes' && (isPlaying() || mode === 'talk' || (mode === 'paused' && pauseTab !== 'map'));
}

/** Where the head of whoever drives this is. */
function driverHeadIn(vehicle: DrivableVehicle): Head {
  const { spot: eyes, turn } = vehicle.driversEyes;
  // The front of a vehicle is +x and its right +z: how far each points up or down is how far the head is tipped.
  const noseUpRadians = Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(turn).y);
  const leanRadians = -Math.asin(new THREE.Vector3(0, 0, 1).applyQuaternion(turn).y);
  return { eyes, vehicleHeadingDegrees: vehicle.headingDegrees, leanRadians, noseUpRadians, fieldOfViewDegrees: vehicle.eyes.fieldOfViewDegrees };
}

const wantsLessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Where the player's head is on foot: down when crouching, up in a jump, just over the water when swimming, and rocking with the steps. */
function headOnFoot(secondsPassed: number): Head {
  const { firstPerson } = character.camera;
  const forward = directionOfHeading(followCamera.headingDegrees);
  const eyes = player.position.clone();
  const sprintShare = THREE.MathUtils.smoothstep(player.metresPerSecond, movement.walkMetresPerSecond, movement.sprintMetresPerSecond);
  const isSwimming = !trainRide && isDeepEnoughToSwim(groundAt(player.position));
  const standingUpMetres = (figure?.heightMetres ?? driving.camera.standingEyesMetres) - firstPerson.eyesBelowTopMetres + player.airMetres - player.crouchedShare * firstPerson.crouchDownMetres + sittingUpMetres();
  const swimmingUpMetres = movement.water.bodyBelowSurfaceMetres + firstPerson.aboveWaterMetres;
  // The body takes a moment to float up, and the eyes go over just as slowly, or they would dip under the water.
  const mostChange = (movement.water.settleMetresPerSecond * secondsPassed) / Math.max(0.1, standingUpMetres - swimmingUpMetres);
  player.eyesSwimmingShare += THREE.MathUtils.clamp(Number(isSwimming) - player.eyesSwimmingShare, -mostChange, mostChange);
  eyes.y += THREE.MathUtils.lerp(standingUpMetres, swimmingUpMetres, player.eyesSwimmingShare);
  if (!isSwimming) {
    if (player.airMetres === 0 && !wantsLessMotion.matches) {
      const { walking, sprinting } = firstPerson.bobMetres;
      const stepShare = Math.min(1, player.metresPerSecond / movement.walkMetresPerSecond);
      const bob = THREE.MathUtils.lerp(walking, sprinting, sprintShare) * stepShare;
      // Highest over the standing leg, lowest with the feet apart; from side to side once for every two steps.
      eyes.y += (0.5 - Math.abs(Math.sin(player.stridePhase))) * bob;
      const aside = Math.cos(player.stridePhase) * bob * 0.5;
      eyes.x += -forward.z * aside;
      eyes.z += forward.x * aside;
    }
  }
  eyes.x += forward.x * firstPerson.eyesAheadMetres;
  eyes.z += forward.z * firstPerson.eyesAheadMetres;
  return { eyes, vehicleHeadingDegrees: null, leanRadians: 0, noseUpRadians: 0, fieldOfViewDegrees: firstPerson.fieldOfViewDegrees + firstPerson.sprintWidensDegrees * sprintShare };
}

/** On a seat of a train the body is this much lower than standing. */
const sittingUpMetres = () => (trainRide?.seat && figure ? rideRules.inside.seatMetres - figure.hipHeightMetres : 0);
const ceilingOfTrain = () => player.position.y + rideRules.inside.cameraBelowMetres - trainDoorRules.floorMetres;

/** Points the camera, from behind or through the player's eyes. */
function followThePlayer(secondsPassed: number, focus: THREE.Vector3, movingHeading: number | null): void {
  const isInGame = isPlaying() || mode === 'talk' || mode === 'paused';
  const head = !isInGame ? undefined : currentVehicle ? driverHeadIn(currentVehicle) : headOnFoot(secondsPassed);
  if (head && mode === 'talk' && talkPartner && isSeenThroughEyes()) {
    const { position, figure: partnerFigure } = partnerOf(talkPartner);
    const face = new THREE.Vector3(position.x, position.y + (partnerFigure?.heightMetres ?? driving.camera.standingEyesMetres) - character.camera.firstPerson.eyesBelowTopMetres, position.z);
    followCamera.turnEyesTo(face, head.eyes, secondsPassed);
  }
  if (trainRide) followCamera.update(secondsPassed, focus, movingHeading, [], ceilingOfTrain, head, [], (from, to) => trainRide!.cameraShare(from, to));
  else followCamera.update(secondsPassed, focus, movingHeading, chunkStreamer.buildingsNear(player.position), ceilingAbove, head, [...famousPlaces.wallsForCamera(player.position, FLYOVER_WALLS_WITHIN_METRES), ...(trains?.wallsNear(player.position) ?? [])]);
  // On foot the body faces where the eyes look, also when stepping aside.
  if (mode === 'walk' && isSeenThroughEyes() && !trainRide?.seat) player.headingDegrees = followCamera.headingDegrees;
  input.letMouseLook(input.enabled && isSeenThroughEyes());
}

/** Where the figure stands (or sits) this frame. */
function placeFigure(): void {
  if (!figure) return;
  // On foot nothing of the player is in their own sight; driving, their hands and legs are.
  // With a wall of a train right behind them their head would fill the picture.
  const isInTheCamera = trainRide !== null && camera.position.distanceTo(player.position.clone().setY(camera.position.y)) < rideRules.hidesPlayerWithinMetres;
  figure.group.visible = !currentVehicle?.profile.ridersAreHidden && !(isSeenThroughEyes() && !currentVehicle) && !isInTheCamera;
  figure.lookOut(isSeenThroughEyes());
  currentVehicle?.showToDriver(isSeenThroughEyes());
  // Driving, the figure is part of the vehicle's body and goes where that goes.
  if (currentVehicle) return;
  figure.group.position.copy(player.position).setY(player.position.y + player.airMetres + sittingUpMetres());
  // The figure is built facing north; turning it by -heading points it the player's way.
  figure.group.rotation.set(0, -THREE.MathUtils.degToRad(player.headingDegrees), 0);
}

// ---------------------------------------------------------------------------
// Modes: which screen is up, and what the player is doing
// ---------------------------------------------------------------------------

type Mode = 'title' | 'menu' | 'creator' | 'loading' | 'walk' | 'drive' | 'talk' | 'paused' | 'questComplete';
/** Here the drawing can wait until it is ready. A first visitor is in the character creator within seconds. */
const modesBeforeTheStreet: Mode[] = ['title', 'menu', 'creator', 'loading'];
let mode: Mode = 'title';
const isPlaying = () => mode === 'walk' || mode === 'drive' || mode === 'talk';

// The camera of the pause menu's Map tab: drag to pan, scroll to zoom.
const mapControls = new MapControls(camera, canvas);
mapControls.enableDamping = true;
mapControls.minDistance = mapCameraSettings.minDistanceMetres;
mapControls.maxDistance = mapCameraSettings.maxDistanceMetres;
// Stops short of the horizon so the camera can look down a gali without going underground.
mapControls.maxPolarAngle = THREE.MathUtils.degToRad(mapCameraSettings.maxTiltDegrees);
mapControls.enabled = false;

function setMode(newMode: Mode): void {
  mode = newMode;
  // Getting into a vehicle, talking or pausing in the middle of a jump must not leave the player hanging there.
  if (newMode !== 'walk') land();
  if (newMode === 'drive' || newMode === 'loading' || newMode === 'creator') standUp();
  // style.css shows and hides the HUD parts by this.
  document.body.dataset.mode = newMode;
  input.enabled = newMode === 'walk' || newMode === 'drive';
  if (newMode === 'walk' || newMode === 'drive') input.touch?.setVehicle(newMode === 'drive' && currentVehicle ? currentVehicle.type : null);
  if (!input.enabled) {
    // Menus and the talk box are clicked with the mouse.
    input.letMouseLook(false);
    showPrompt(null);
    input.touch?.offerButtons({});
  }
  resizeToWindow();
  if (newMode !== 'paused') {
    mapControls.enabled = false;
    fullMap.visible = false;
    delete document.body.dataset.pauseTab;
    delete document.body.dataset.mapView;
  }
}

/** The "[F] Drive" / "[E] Talk" line at the bottom. Null hides it. */
let promptLineShown: string | null = null;
function showPrompt(line: string | null): void {
  // Called every frame, so only touch the page when the line changes.
  if (line !== promptLineShown) {
    promptLineShown = line;
    interactPrompt.hidden = line === null;
    interactPrompt.replaceChildren(withKeycaps(line ?? ''));
  }
}

function followVehicle(vehicle: DrivableVehicle): void {
  followCamera.goBehindTheVehicle(vehicle.headingDegrees, { lengthMetres: streetStyles.vehicles[vehicle.type].lengthMetres, heightMetres: vehicle.heightMetres, eyesTiltDegrees: vehicle.eyes.tiltDegrees });
}

function getInto(vehicle: DrivableVehicle): void {
  currentVehicle = vehicle;
  figure?.setSwimming(false);
  startEngine(vehicle.profile.engine);
  seatOrStandFigure();
  setMode('drive');
  followVehicle(vehicle);
  // Saved at once: after a crash the player is not back in, or out of, a vehicle from a minute ago.
  saveGame();
}

function getOut(vehicle: DrivableVehicle): void {
  const spot = vehicle.findExitSpot(collisionWorld, movement.collisionRadiusMetres, [...chunkStreamer.loadedChunksData], [...freeVehicleOutlines(vehicle.position.y, vehicle), ...peopleOutlines(), ...footbridgeSolidsBeside(vehicle.position), ...flyoverWallsBeside(vehicle.position), ...landmarksBeside(vehicle.position), ...famousPlaces.wallsForWheels(vehicle.position, FLYOVER_WALLS_WITHIN_METRES)], footbridgeWalkways);
  currentVehicle = null;
  isStoppingToGetOut = false;
  stopEngine();
  vehicle.speed = 0;
  putPlayerAt(spot);
  vehicle.emptySeat();
  seatOrStandFigure();
  startWalking();
  saveGame();
}

function startWalking(): void {
  setMode('walk');
  followCamera.goBehindThePlayer(player.headingDegrees);
  followCamera.snapTo(player.position, chunkStreamer.buildingsNear(player.position), ceilingAbove);
}

/** Into the game, behind the player or the vehicle they're sitting in. */
function startPlaying(): void {
  if (!currentVehicle) {
    startWalking();
    return;
  }
  startEngine(currentVehicle.profile.engine);
  setMode('drive');
  followVehicle(currentVehicle);
}

// ---------------------------------------------------------------------------
// Talking and quests
// ---------------------------------------------------------------------------

/** Someone the player can talk to: a quest character (with real dialogue) or a passer-by (small talk). */
type TalkPartner = { questCharacter: QuestCharacter } | { person: Person };
let talkPartner: TalkPartner | null = null;
// Set when a conversation finishes a quest; the banner comes up once the talking is over.
let finishedQuest: Quest | null = null;

function nearestTalkPartner(): TalkPartner | null {
  // Nobody to talk to stands up on a flyover, and those below are out of earshot.
  if (isUpOnFlyover(player.position)) return null;
  // Quest characters first: they matter more than a passer-by who happens to be closer.
  const questCharacter = questCast.nearestTo(player.position, progression.talkReachMetres);
  if (questCharacter) return { questCharacter };
  const person = crowd.nearestTo(player.position, progression.talkReachMetres);
  return person ? { person } : null;
}

function partnerOf(partner: TalkPartner): QuestCharacter | Person {
  return 'questCharacter' in partner ? partner.questCharacter : partner.person;
}

function startTalking(partner: TalkPartner): void {
  talkPartner = partner;
  const someone = partnerOf(partner);
  someone.isTalking = true;
  // Turn to face them, as they turn to face the player.
  player.headingDegrees = (Math.atan2(someone.position.x - player.position.x, -(someone.position.z - player.position.z)) * 180) / Math.PI;
  setMode('talk');

  if ('person' in partner) {
    showDialogue({ speakerName: partner.person.name, text: crowd.smallTalkOf(partner.person), choices: [progression.text.goodbye] }, stopTalking);
    return;
  }
  const { quest, characterId } = partner.questCharacter;
  const dialogueId = dialogueFor(quest, characterId, gameState);
  if (!dialogueId) {
    // Every character should end with a no-conditions conversation (the checker warns otherwise); just in case.
    stopTalking();
    return;
  }
  showConversationLine(new Conversation(quest, dialogueId, gameState, looks?.name ?? ''));
}

function showConversationLine(conversation: Conversation): void {
  const line = conversation.current();
  if (!line) {
    stopTalking();
    return;
  }
  showDialogue(line, (choiceIndex) => {
    const events = conversation.choose(choiceIndex);
    if (events.length > 0) {
      announce(events);
      for (const event of events) if (event.kind === 'questDone') finishedQuest = event.quest;
      // Progress is saved the moment it changes, not just on the timer.
      saveGame();
    }
    refreshStoryHud();
    showConversationLine(conversation);
  });
}

function stopTalking(): void {
  hideDialogue();
  if (talkPartner) partnerOf(talkPartner).isTalking = false;
  talkPartner = null;
  if (!finishedQuest) {
    setMode('walk');
    return;
  }
  setMode('questComplete');
  showQuestComplete(finishedQuest, gameState, closeQuestComplete);
  finishedQuest = null;
}

function closeQuestComplete(): void {
  hideQuestComplete();
  setMode('walk');
}

/** Money and level, the objective, and the marker over whoever the objective points to. */
let questTarget: QuestCharacter | null = null;
function refreshStoryHud(): void {
  showStats(gameState);
  const objective = gameState.currentObjective();
  showObjective(objective ? { questTitle: objective.quest.title, objective: objective.objective } : null);
  questTarget = objective ? (questCast.find(objective.quest.id, objective.targetCharacterId) ?? null) : null;
  questCast.markTarget(questTarget);
}

/** Who this quest wants the player to go to next; null when it isn't in progress. */
function nextCharacterOf(quest: Quest): QuestCharacter | null {
  const progress = gameState.questProgress.get(quest.id);
  const step = typeof progress === 'number' ? quest.steps[progress] : undefined;
  return step ? (questCast.find(quest.id, step.target) ?? null) : null;
}

function metresFromPlayer(spot: { x: number; z: number }): number {
  return Math.hypot(spot.x - player.position.x, spot.z - player.position.z);
}

function saveGame(): void {
  if (!isTestVisit) {
    // Nobody can start again in the middle of a train.
    const { x, y, z } = trainRide?.boardedAt ?? player.position;
    gameState.place = { x, y, z, headingDegrees: player.headingDegrees, hourOfDay: skyAbove.hour };
    gameState.vehicles = {
      leftAt: freeVehicles.map(({ id, type, colour, position, headingDegrees, isSunk }) => ({ id, type, colour, x: position.x, y: position.y, z: position.z, headingDegrees, sunk: isSunk })),
      drivingId: currentVehicle?.id ?? null,
    };
  }
  gameState.saveInBrowser();
}

/** Puts the player, the vehicles and the clock where the save says; a save with no place means the spawn and the starting hour. */
function goToSavedPlace(): void {
  const place = gameState.place;
  isStoppingToGetOut = false;
  trainRide = null;
  restoreSavedVehicles();
  putPlayerAt(place ?? spawn);
  regionNow = null;
  player.eyesSwimmingShare = 0;
  player.headingDegrees = place?.headingDegrees ?? character.spawn.headingDegrees;
  if (!addressOptions.has('hour')) skyAbove.hour = place?.hourOfDay ?? skySettings.dayNight.startHour;
}

let secondsSinceSave = 0;
function autosave(secondsPassed: number): void {
  secondsSinceSave += secondsPassed;
  if (secondsSinceSave < progression.autosaveSeconds) return;
  secondsSinceSave = 0;
  saveGame();
}
// Closing or hiding the tab saves too, so the last minute isn't lost. Nothing to save before there's a character.
document.addEventListener('visibilitychange', () => {
  const isHidden = document.visibilityState === 'hidden';
  // Played on in another tab meanwhile: this one must not write its older game over that, and starts again from the newer one.
  if (gameState.wasSavedInAnotherTab()) {
    if (!isHidden) location.reload();
  } else if (isHidden && looks) saveGame();
});
whenNewerBuildIsOut(() =>
  offerUpdate(() => {
    if (looks) saveGame();
    location.reload();
  }),
);

// ---------------------------------------------------------------------------
// The main menu, the character creator and the loading screen
// ---------------------------------------------------------------------------

let menuPage: MenuPageId = 'main';

function lastSaveSummary(): LastSave | null {
  if (!looks) return null;
  const { level, money, xpIntoLevel, savedAt } = gameState;
  return { playerName: looks.name, level, money, xpIntoLevel, activeQuestTitle: gameState.activeQuests[0]?.title ?? null, savedAt };
}

function openMenu(page: MenuPageId): void {
  menuPage = page;
  hideTitleScreen();
  setMode('menu');
  showMenu(page, lastSaveSummary(), runMenuAction);
}

/** Back to the page this one was opened from. */
function leaveMenuPage(): void {
  openMenu(menuPage === 'controls' ? 'settings' : 'main');
}

/** The settings rows that step through the phone controls (touch-controls.json). */
const CONTROL_ROWS = { nextWalkWith: 'walkWith', nextSprintWith: 'sprintWith', nextSteerWith: 'steerWith', nextButtonSize: 'buttonSize' } as const;

/** What each row does, on the main menu and on the pause menu's Settings and Controls tabs. */
function runMenuAction(action: MenuAction): void {
  if (action === 'continue') startLoading();
  // Starting over with a character already here asks first, because it erases them.
  else if (action === 'newGame') looks ? openMenu('confirmNewGame') : openCreator(true);
  else if (action === 'eraseAndStart') openCreator(true);
  else if (action === 'settings') openMenu('settings');
  else if (action === 'controls') openMenu('controls');
  else if (action === 'credits') openMenu('credits');
  else if (action === 'back') leaveMenuPage();
  else if (action === 'changeLooks') openCreator(false);
  else if (action === 'exportSave') {
    // So the file holds this moment, not the last autosave.
    saveGame();
    exportSaveFile(gameState);
  }
  else if (action === 'importSave') pickSaveFile(loadPickedSave, () => notify(progression.text.importFailed));
  else if (action in CONTROL_ROWS) {
    pickNextControl(CONTROL_ROWS[action as keyof typeof CONTROL_ROWS]);
    // Draw the row again so it says the new choice.
    if (mode === 'paused') showPauseTab('controls');
    else openMenu('controls');
  } else if (action === 'nextTheme') {
    pickNextTheme();
    if (mode === 'paused') showPauseTab('settings');
    else openMenu('settings');
  } else if (action === 'toggleShadows' || action === 'nextGraphicsLevel') {
    if (action === 'toggleShadows') toggleShadows();
    else pickNextGraphicsLevel();
    sun.castShadow = shadowsAreOn();
    startSmoothAgain();
    renderer.setPixelRatio(graphicsNow().pixelRatio);
    // Draw the row again so it says the new choice.
    if (mode === 'paused') showPauseTab('settings');
    else openMenu('settings');
  } else if (action === 'quitToMenu') {
    saveGame();
    hidePauseMenu();
    openMenu('main');
  }
}

function loadPickedSave(contents: unknown): void {
  if (!gameState.loadSaveData(contents)) {
    notify(progression.text.importFailed);
    return;
  }
  goToSavedPlace();
  stopEngine();
  seatOrStandFigure();
  gameState.saveInBrowser();
  refreshStoryHud();
  notify(progression.text.saveLoaded);
  // Redraw whichever menu is up, so it shows the loaded numbers.
  if (mode === 'paused') showPauseTab(pauseTab);
  else if (mode === 'menu') openMenu(menuPage);
}

/** `isNewCharacter`: making one from scratch (a new game), not restyling the one there is. */
function openCreator(isNewCharacter: boolean): void {
  const cameFromPause = mode === 'paused';
  const isErasing = isNewCharacter && looks !== null;
  const goBack = () => (cameFromPause ? openPause('settings') : openMenu(isNewCharacter ? 'main' : 'settings'));
  hideMenu();
  hidePauseMenu();
  setMode('creator');
  followCamera.faceThePlayer(player.headingDegrees);

  openCharacterCreator(isNewCharacter || !looks ? { name: '', ...character.defaults } : looks, isNewCharacter, {
    onChange: showFigure,
    onCancel() {
      showFigure(looks);
      goBack();
    },
    onDone(chosen) {
      looks = chosen;
      saveCharacterLooks(chosen);
      if (isErasing) startOver();
      showFigure(chosen);
      if (isNewCharacter) startLoading();
      else goBack();
    },
  });
}

/** A new game over an old one: progress wiped, the player back on foot where everyone starts. */
function startOver(): void {
  gameState.reset();
  goToSavedPlace();
  gameState.saveInBrowser();
  player.stamina = 1;
  player.isWinded = false;
  refreshStoryHud();
}

let loadingStartedAt = 0;
let hasToldOfLoweredGraphics = false;
let programs: 'not started' | 'under way' | 'ready' = 'not started';
function startLoading(): void {
  hideMenu();
  setMode('loading');
  loadingStartedAt = performance.now();
  programs = 'not started';
  showLoadingScreen();
}

/** Called every frame on the loading screen; lets the player in once the streets around them are there. */
function updateLoading(): void {
  // Clock time, not game time: game time runs slow when the browser tab is in the background.
  const loadingSeconds = (performance.now() - loadingStartedAt) / 1000;
  // Never faster than minimumSeconds, so the tip can be read even when the map is already loaded.
  const { streetsShareOfBar } = screens.loading;
  const loadedShare = chunkStreamer.loadedShare * streetsShareOfBar + startupShare() * (1 - streetsShareOfBar);
  const share = Math.min(loadedShare, loadingSeconds / screens.loading.minimumSeconds);
  // The last bit of the bar is for the drawing programs, which need everything else to be there.
  if (loadedShare === 1 && programs === 'not started') {
    programs = 'under way';
    void cameraPicture.prepare(scene, camera).finally(() => (programs = 'ready'));
  }
  showLoadingProgress(programs === 'ready' ? share : Math.min(share, screens.loading.beforeLastStepShare));
  if (share < 1 || programs !== 'ready') return;
  hideLoadingScreen();
  rememberThisBuild();
  startPlaying();
  if (looks) notify(fillIn(screens.hud.welcome, { name: looks.name }));
  if (loweredGraphics && !hasToldOfLoweredGraphics) notify(fillIn(screens.hud.graphicsLowered, loweredGraphics));
  hasToldOfLoweredGraphics = true;
}

// ---------------------------------------------------------------------------
// The pause menu
// ---------------------------------------------------------------------------

const firstPauseTab = screens.pause.tabs[0].id;
let pauseTab: PauseTabId = firstPauseTab;
// Which of the Map tab's two maps is up: the flat 2D plan or the 3D world.
const { mapOpensAs } = screens.pause;
let mapView: MapViewId = mapOpensAs.fromPauseMenu;

const pauseCallbacks: PauseCallbacks = {
  onTab: showPauseTab,
  onResume: resumePlaying,
  onMapView: showMapView,
  onSettingsRow: runMenuAction,
  onShowOnMap(quest) {
    const whereToGo = nextCharacterOf(quest);
    showPauseTab('map');
    if (!whereToGo) return;
    pointMapAt(whereToGo.position, mapCameraSettings.startDistanceMetres, followCamera.headingDegrees, mapCameraSettings.startTiltDegrees);
    fullMap.centreOn(whereToGo.position);
  },
  distanceTo(quest) {
    const whereToGo = nextCharacterOf(quest);
    return whereToGo ? metresFromPlayer(whereToGo.position) : null;
  },
};

function openPause(tab: PauseTabId, mapViewToOpen: MapViewId = mapOpensAs.fromPauseMenu): void {
  if (currentVehicle) stopEngine();
  setMode('paused');
  mapView = mapViewToOpen;
  showPauseTab(tab);
}

function showPauseTab(tab: PauseTabId): void {
  // Undefined when the pause menu is only now opening.
  const tabBefore = document.body.dataset.pauseTab;
  if (tab === 'map' && tabBefore !== 'map') {
    // Coming to the Map tab starts both maps above the player, without the lens of the player's eyes.
    resizeToWindow();
    pointMapAt(player.position, mapCameraSettings.startDistanceMetres, followCamera.headingDegrees, mapCameraSettings.startTiltDegrees);
    fullMap.centreOn(player.position);
    // From another tab the choice is the pause menu's; from the game, openPause has already made it.
    if (tabBefore) mapView = mapOpensAs.fromPauseMenu;
  }
  pauseTab = tab;
  document.body.dataset.pauseTab = tab;
  document.body.dataset.mapView = mapView;
  // Only the map that is up gets the drags and the scrolling.
  mapControls.enabled = tab === 'map' && mapView === '3d';
  fullMap.visible = tab === 'map' && mapView === '2d';
  showPauseMenu(tab, mapView, gameState, pauseCallbacks);
}

/** The 2D / 3D switch on the Map tab. */
function showMapView(mapViewPicked: MapViewId): void {
  mapView = mapViewPicked;
  showPauseTab('map');
}

/** V, on the Map tab, steps to the other map. */
function stepMapView(): void {
  const viewIds = screens.pause.mapViews.map((view) => view.id);
  showMapView(viewIds[(viewIds.indexOf(mapView) + 1) % viewIds.length]);
}

function pointMapAt(target: { x: number; z: number }, distanceMetres: number, headingDegrees: number, tiltDegrees: number): void {
  mapControls.target.set(target.x, raisedGround.heightAt(target.x, target.z), target.z);
  camera.position.copy(mapControls.target).addScaledVector(offsetForHeadingAndTilt(headingDegrees, tiltDegrees), distanceMetres);
  mapControls.update();
}

function resumePlaying(): void {
  hidePauseMenu();
  // Dragging the map writes the view into the address; clearing it means a reload opens the game, not the map.
  history.replaceState(null, '', location.pathname + location.search);
  // Only a #lat,lon link gets to the pause menu without a character.
  if (looks) startPlaying();
  else openMenu('main');
}

/** Q and E step through the tabs, wrapping round at the ends. */
function stepPauseTab(step: number): void {
  const tabIds = screens.pause.tabs.map((tab) => tab.id).filter((id) => id !== 'controls' || isTouchScreen);
  showPauseTab(tabIds[(tabIds.indexOf(pauseTab) + step + tabIds.length) % tabIds.length]);
}

/** T, on the Map tab, looks straight down with north up, like a satellite photo. */
function lookStraightDown(): void {
  const distance = camera.position.distanceTo(mapControls.target);
  // A tiny step south keeps "north up"; exactly overhead, the camera has no idea which way is up.
  camera.position.set(mapControls.target.x, mapControls.target.y + distance, mapControls.target.z + 0.01);
  mapControls.update();
}

// Clicking leaves the button focused, and then Enter or Space would press it again; blur stops that.
inventoryButton.addEventListener('click', () => {
  inventoryButton.blur();
  openPause('inventory');
});
pauseButton.addEventListener('click', () => {
  pauseButton.blur();
  openPause(firstPauseTab);
});
// The mini-map is a button too: it opens the full map.
miniMapCanvas.addEventListener('click', () => {
  if (mode === 'walk' || mode === 'drive') openPause('map', mapOpensAs.fromGame);
});

window.addEventListener('keydown', (event) => {
  // Typing in a text box must not move the player. A slider keeps the focus after a drag, and must not swallow the game's keys.
  if (event.target instanceof HTMLInputElement && event.target.type !== 'range') return;
  const key = event.key.toLowerCase();
  if (mode === 'title') {
    if ((key === 'enter' || key === ' ') && isWorldReady) openMenu('main');
  } else if (mode === 'menu') {
    if (key === 'escape') leaveMenuPage();
    else handleMenuKey(event);
  } else if (mode === 'paused') {
    // M and I close the tab they opened, the way they do in most games.
    if (key === 'escape' || (key === 'm' && pauseTab === 'map') || (key === 'i' && pauseTab === 'inventory')) resumePlaying();
    else if (key === 'q') stepPauseTab(-1);
    else if (key === 'e') stepPauseTab(1);
    else if (key === 't' && pauseTab === 'map' && mapView === '3d') lookStraightDown();
    else if (key === 'v' && pauseTab === 'map') stepMapView();
    else handlePauseKey(event);
  } else if (mode === 'talk') {
    if (key === 'escape') stopTalking();
  } else if (mode === 'questComplete') {
    if (key === 'enter') {
      // Otherwise Enter would also "click" the Continue button if it has the focus.
      event.preventDefault();
      closeQuestComplete();
    }
  } else if (mode === 'walk' || mode === 'drive') {
    if (key === 'escape') openPause(firstPauseTab);
    else if (key === 'm') openPause('map', mapOpensAs.fromGame);
    else if (key === 'i') openPause('inventory');
  }
});

// Pasted coordinates move the map there (the box is only on the Map tab).
onGoToCoordinates((target) => {
  if (mode !== 'paused' || pauseTab !== 'map' || mapView !== '3d') return;
  const { headingDegrees, tiltDegrees } = headingAndTiltBetween(camera.position, mapControls.target);
  pointMapAt(target, camera.position.distanceTo(mapControls.target), headingDegrees, tiltDegrees);
});
mapControls.addEventListener('end', () => {
  writeViewToAddress({ target: mapControls.target, distanceMetres: camera.position.distanceTo(mapControls.target), ...headingAndTiltBetween(camera.position, mapControls.target) });
});

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

showFigure(looks);
refreshStoryHud();
famousPlaces.beReadyAt(player.position);
followCamera.goBehindThePlayer(player.headingDegrees);
followCamera.snapTo(player.position, chunkStreamer.buildingsNear(player.position), ceilingAbove);
isWorldReady = true;
hideTitleUpdate();

// A #lat,lon,... link skips the title and opens the map there, so comparison links keep working.
const savedView = readViewFromAddress();
if (savedView) {
  hideTitleScreen();
  openPause('map');
  pointMapAt(
    savedView.target,
    savedView.distanceMetres,
    savedView.headingDegrees ?? mapCameraSettings.startHeadingDegrees,
    savedView.tiltDegrees ?? mapCameraSettings.startTiltDegrees,
  );
}

// ---------------------------------------------------------------------------
// Every frame
// ---------------------------------------------------------------------------

function resizeToWindow(): void {
  // The page's own size, not the window's: an iPhone gives the window of a home screen app too little height (style.css).
  const { clientWidth: width, clientHeight: height } = document.body;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  // The driver's view has a wider lens; every other one, the maps too, starts from the usual.
  camera.fov = mapCameraSettings.fieldOfViewDegrees;
  // In the creator the panel covers the right side, so the picture is slid over to keep the figure in view.
  if (mode === 'creator') camera.setViewOffset(width, height, width * character.creatorViewShiftShare, 0, width, height);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
// Watches the page itself: turning a phone, its new size can come later than the window's own notice.
new ResizeObserver(resizeToWindow).observe(document.body);
// Esc takes the mouse back from the game without the key reaching the page, so losing the mouse is what pauses.
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && input.isMouseWanted && isPlaying()) openPause(firstPauseTab);
});
resizeToWindow();

const clock = new THREE.Clock();
// Only while developing: lets the browser console read how much is being drawn (renderer.info), and what the people and the traffic are up to.
if (import.meta.env.DEV) Object.assign(window, { darkverseDistricts: cityDistricts, darkverseTrains: () => trains, darkverseRenderer: renderer, darkverseCrowd: crowd, darkverseTraffic: traffic, darkverseAnimals: animals, darkverseCamera: camera, darkverseFollowCamera: followCamera, darkversePlayer: player, darkverseSky: skyAbove, darkverseBirds: birds, darkverseChunks: chunkStreamer, darkverseVehicles: freeVehicles, darkverseFlyovers: allFlyovers, darkverseFamous: famousPlaces, darkverseGround: raisedGround, darkverseStation: stationPeople, darkversePlatforms: platformPeople });
// Only while developing: every few seconds the device tells the dev server how it is doing (see vite.config.ts).
if (import.meta.env.DEV) {
  // How long a fixed amount of plain arithmetic takes: compares this device's raw speed with another's.
  const sumStartedAt = performance.now();
  let sum = 0;
  for (let step = 0; step < 20_000_000; step++) sum += Math.sqrt(step);
  const arithmeticMilliseconds = Math.round(performance.now() - sumStartedAt);
  window.setInterval(() => {
    const report = {
      readout: frameTimes,
      mode,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      canvasPixels: `${canvas.width}x${canvas.height}`,
      pixelRatio: window.devicePixelRatio,
      touch: window.matchMedia('(pointer: coarse)').matches,
      arithmeticMilliseconds,
      sum,
      browser: navigator.userAgent,
    };
    void fetch('/device-report', { method: 'POST', body: JSON.stringify(report) });
  }, 5000);
}

const frameRateLine = document.querySelector<HTMLDivElement>('#frame-rate')!;
const frameRate = screens.hud.frameRate;
frameRateLine.hidden = !frameRate.show;
/** The last readout with all its parts, for the report above. */
let frameTimes = '';
let framesSinceReadout = 0;
let secondsSinceReadout = 0;
// Where each frame's time went since the last readout. "game" is everything that isn't the mini-map or drawing; traffic and people are parts of it.
const millisecondsSpent = { game: 0, traffic: 0, people: 0, miniMap: 0, draw: 0 };

let isFirstFrame = true;
renderer.setAnimationLoop(() => {
  const frameStartedAt = performance.now();
  let miniMapMillisecondsThisFrame = 0;
  const realSecondsPassed = clock.getDelta();
  // A long pause (e.g. a background tab) shouldn't fling the player across the map.
  const secondsPassed = Math.min(realSecondsPassed, 0.1);

  framesSinceReadout += 1;
  secondsSinceReadout += realSecondsPassed;
  if (frameRate.show && secondsSinceReadout >= frameRate.refreshEverySeconds) {
    const perFrame = (milliseconds: number) => (milliseconds / framesSinceReadout).toFixed(1);
    const framesPerSecond = Math.round(framesSinceReadout / secondsSinceReadout);
    frameRateLine.textContent = fillIn(frameRate.text, { framesPerSecond });
    frameTimes = fillIn(frameRate.detailText, {
      framesPerSecond,
      gameMilliseconds: perFrame(millisecondsSpent.game),
      trafficMilliseconds: perFrame(millisecondsSpent.traffic),
      peopleMilliseconds: perFrame(millisecondsSpent.people),
      miniMapMilliseconds: perFrame(millisecondsSpent.miniMap),
      drawMilliseconds: perFrame(millisecondsSpent.draw),
    });
    framesSinceReadout = 0;
    secondsSinceReadout = 0;
    millisecondsSpent.game = millisecondsSpent.traffic = millisecondsSpent.people = millisecondsSpent.miniMap = millisecondsSpent.draw = 0;
  }
  // Before anybody else moves: whoever is in a train goes where it goes.
  if (trains) trains.playersTrainId = trainRide?.train.id ?? null;
  trains?.update(mode === 'paused' && pauseTab === 'map' ? mapControls.target : player.position, mode === 'paused' ? 0 : secondsPassed);
  goWithTheTrain();
  if (trainRide && mode === 'walk') hearTheTrain(trainRide);
  else {
    rollWheels(null);
    announceNextTrain();
  }
  let focus: THREE.Vector3;
  let viewDistance: number;

  if (mode === 'paused' && pauseTab === 'map') {
    // Moving the map about, the spot looked at stays on the ground, which rises and falls; the camera goes along.
    const groundRoseMetres = raisedGround.heightAt(mapControls.target.x, mapControls.target.z) - mapControls.target.y;
    mapControls.target.y += groundRoseMetres;
    camera.position.y += groundRoseMetres;
    mapControls.update();
    focus = mapControls.target;
    viewDistance = camera.position.distanceTo(mapControls.target);
    const radiusInChunks = THREE.MathUtils.clamp(
      Math.ceil((viewDistance * chunkLoading.radiusPerViewDistance) / manifest.chunkSizeMetres),
      chunkLoading.radiusChunks.min,
      chunkLoading.radiusChunks.max,
    );
    chunkStreamer.update(focus, radiusInChunks);
  } else {
    let movingHeading: number | null = null;
    if (mode === 'walk') {
      movingHeading = walk(secondsPassed);
      // Next to someone: offer to talk (E). Next to a vehicle: offer to get in (F). Talking wins the line; on a phone each has its own button.
      const partner = trainRide ? null : nearestTalkPartner();
      const reachable = trainRide ? null : reachableVehicle();
      const gate = partner || trainRide ? null : ticketGateNear();
      const seat = trainRide && !trainRide.seat ? trainRide.freeSeatNear((wanted) => stationPeople.isSeatTaken(trainRide!.train.id, trainRide!.car, wanted)) : null;
      const { text: rideText } = rideRules;
      const type = reachable ? ('free' in reachable ? reachable.free.type : reachable.parked.type) : null;
      if (partner) showPrompt(fillIn(progression.text.talkPrompt, { name: partnerOf(partner).name }));
      else if (stationPeople.isPlayerSearched) showPrompt(metroRules.people.search.playerPrompt);
      else if (gate) showPrompt(metroRules.doors.cardPrompt);
      else if (trainRide) showPrompt(trainRide.seat ? rideText.standPrompt : seat ? rideText.sitPrompt : null);
      else showPrompt(type ? fillIn(drivingProfileOf(type).enterPrompt, { name: vehicleNameOf(type) }) : null);
      input.touch?.offerButtons({ talk: partner ? progression.text.talkButton : gate ? metroRules.doors.cardButton : trainRide?.seat ? rideText.standButton : seat ? rideText.sitButton : undefined, vehicle: type ? driving.text.enterButton : undefined });
      // Both presses are used up every frame, so one made with nobody around doesn't fire later.
      const wantsToTalk = input.takeTalkPress();
      const wantsToGetIn = input.takeActionPress();
      input.takeHornPress();
      if (input.takeViewPress()) followCamera.nextView();
      if (wantsToTalk && partner) startTalking(partner);
      else if (wantsToTalk && gate) {
        gate.open('card', player.position, metroRules.doors.cardWithinMetres);
        beepOfGate();
      } else if (wantsToTalk && trainRide?.seat) {
        trainRide.standUp();
        figure?.setPose(null);
      } else if (wantsToTalk && trainRide && seat) {
        trainRide.sitDown(seat);
        player.position.copy(trainRide.position);
        figure?.setPose('resting');
      }
      else if (wantsToGetIn && reachable) getInto('free' in reachable ? reachable.free : takeParkedVehicle(reachable.parked, reachable.chunk));
    } else if (mode === 'drive' && currentVehicle) {
      movingHeading = driveVehicle(currentVehicle, secondsPassed);
      const wantsToHonk = input.takeHornPress();
      if (input.takeViewPress()) followCamera.nextView();
      const wantsToGetOut = input.takeActionPress();
      input.takeTalkPress();
      input.takeJumpPress();
      input.takeCrouchPress();
      if (currentVehicle.takeSinkingNews()) {
        notify(fillIn(driving.text.sunkNotice, { name: vehicleNameOf(currentVehicle.type) }));
        stopEngine();
      }
      if (currentVehicle.isSunk) {
        // The engine has drowned in the nala. The vehicle rolls on a little, deeper in; once it has stopped the driver is out, swimming.
        if (movingHeading === null || wantsToGetOut) getOut(currentVehicle);
      } else {
        showPrompt(driving.text.exitPrompt);
        input.touch?.offerButtons({ vehicle: driving.text.exitButton, horn: driving.text.hornButton });
        if (wantsToHonk) {
          soundHorn(currentVehicle.profile.horn);
          traffic.hearHorn({ x: currentVehicle.position.x, z: currentVehicle.position.z, headingDegrees: currentVehicle.headingDegrees });
          if (!isUpOnFlyover(currentVehicle.position)) animals.hearHorn({ x: currentVehicle.position.x, z: currentVehicle.position.z, headingDegrees: currentVehicle.headingDegrees });
        }
        if (wantsToGetOut) {
          isStoppingToGetOut = true;
          hasLetGoOfThrottle = false;
        }
        if (isStoppingToGetOut && Math.abs(currentVehicle.speed) < driving.gettingOut.belowMetresPerSecond) getOut(currentVehicle);
      }
    } else {
      animatePlayer(0, secondsPassed);
    }
    if (mode === 'walk' || mode === 'drive') followCamera.applyChanges(input.takeCameraChanges());
    // Behind the title and the main menu the camera slowly circles the player.
    if (mode === 'title' || mode === 'menu') followCamera.applyChanges({ turnDegrees: screens.title.cameraTurnDegreesPerSecond * secondsPassed, tiltDegrees: 0, zoomFactor: 1 });
    // In a vehicle the camera follows some of the body's bounce, so a breaker taken fast shakes the view.
    const cameraFocus = mode === 'drive' && currentVehicle ? player.position.clone().setY(player.position.y + currentVehicle.rideHeightMetres * driving.bumps.cameraShakeShare) : player.position.clone().setY(player.position.y + player.airMetres - player.crouchedShare * movement.crouch.cameraDownMetres);
    followThePlayer(secondsPassed, cameraFocus, movingHeading);
    showSpeed(mode === 'drive' && currentVehicle ? currentVehicle.speed : null);
    currentVehicle?.showNumbers(secondsPassed, graphicsNow().camera.mirrors);
    if (isPlaying()) lookUpPlace(secondsPassed);
    if (isPlaying()) continueGraphicsTrial(secondsPassed);
    chunkStreamer.update(player.position, character.camera.chunkRadius, graphicsLevel().spareChunks, isPlaying());
    focus = player.position;
    viewDistance = camera.position.distanceTo(player.position);
    if (mode === 'loading') updateLoading();
    if (isPlaying()) {
      const miniMapStartedAt = performance.now();
      miniMap.draw(player.position, player.headingDegrees, followCamera.headingDegrees, chunkStreamer.loadedChunksData, questTarget ? [questTarget.position] : []);
      miniMapMillisecondsThisFrame = performance.now() - miniMapStartedAt;
      showObjectiveDistance(questTarget ? metresFromPlayer(questTarget.position) : null);
    }
  }
  cityDistricts.update(focus);
  famousPlaces.update(focus, focus === mapControls.target, mode === 'paused' ? 0 : secondsPassed);
  outerCity.update(focus, graphicsLevel().farHousesWithinMetres, chunkStreamer.builtKeys, famousPlaces.builtNames());
  landSheet.update(focus, graphicsLevel().farHousesWithinMetres, isPlaying());
  trafficSignals.update(focus);
  const loadedChunks = [...chunkStreamer.loadedChunksData];
  // The colony stands still while the pause menu is up.
  if (mode !== 'paused') {
    const playerCircles = currentVehicle ? currentVehicle.circles : [{ x: player.position.x, z: player.position.z, radius: movement.collisionRadiusMetres }];
    const circlesWithHeight = (vehicle: DrivableVehicle) => vehicle.circles.map((circle) => ({ ...circle, heightMetres: vehicle.position.y }));
    const questCharactersStanding = questCast.outlines().map(circleAround);
    const animalCircles = animals.circles();
    const vehiclesStanding = freeVehicles.filter((vehicle) => vehicle !== currentVehicle);
    const standingCircles = [...vehiclesStanding.flatMap(circlesWithHeight), ...questCharactersStanding];
    const playerOnTheMove = currentVehicle?.onTheMove();
    const playerVelocity = playerOnTheMove ? { x: playerOnTheMove.travelX * playerOnTheMove.metresPerSecond, z: playerOnTheMove.travelZ * playerOnTheMove.metresPerSecond } : { x: 0, z: 0 };
    const trafficStartedAt = performance.now();
    traffic.update(secondsPassed, { player: player.position, playerHeightMetres: player.position.y, hourOfDay: skyAbove.hour, playerCircles, playerVelocity, peopleCircles: crowd.circles(), shownHands: crowd.shownHands(), standingCircles, animalCircles, onHonk: (horn) => animals.hearHorn(horn), chunks: loadedChunks, stepsNear: (spot, reachMetres) => collisionWorld.stepsNear(spot, reachMetres, loadedChunks), canHonk: isPlaying() });
    const peopleStartedAt = performance.now();
    millisecondsSpent.traffic += peopleStartedAt - trafficStartedAt;
    // People step aside for traffic and for the player's vehicle, and can't walk through any vehicle.
    // People are all on the ground, so what is up on a flyover is nothing to them.
    const vehicleOnGround = currentVehicle && !isUpOnFlyover(currentVehicle.position) ? currentVehicle : null;
    const playerVehicleCircles = vehicleOnGround ? playerCircles : [];
    // People look at the player's vehicle before crossing too; whether to stop for a held-out hand is up to the player.
    const vehiclesOnTheMove = [...traffic.vehiclesOnTheMove(), ...(vehicleOnGround ? [vehicleOnGround.onTheMove()] : [])];
    const standingVehicles = [...traffic.standingVehicleCircles(), ...vehiclesStanding.filter((vehicle) => !isUpOnFlyover(vehicle.position)).flatMap((vehicle) => vehicle.circles)];
    const solidForAnimals = [...traffic.vehicleCircles(), ...vehiclesStanding.filter((vehicle) => !isUpOnFlyover(vehicle.position)).flatMap((vehicle) => vehicle.circles), ...questCharactersStanding, ...playerVehicleCircles];
    const solidForPeople = { fixed: () => traffic.parkedCircles(loadedChunks, player.position, npcSpawns.activeWithinMetres + npcSpawns.crowd.noticeSolidThingsWithinMetres), standingVehicles, moving: [...solidForAnimals, ...animalCircles] };
    crowd.update(secondsPassed, player.position, skyAbove.hour, [...traffic.drivingVehicleCircles(), ...playerVehicleCircles], vehiclesOnTheMove, solidForPeople, () => loadedChunks.flatMap((chunk) => chunk.stillPeople));
    animals.update(secondsPassed, player.position, skyAbove.hour, vehiclesOnTheMove, isPlaying(), solidForAnimals);
    millisecondsSpent.people += performance.now() - peopleStartedAt;
    stationPeople.update(secondsPassed, stationHere(), { x: player.position.x, y: player.position.y, z: player.position.z, isOnFoot: mode === 'walk' && !trainRide, seat: trainRide?.seat ? { trainId: trainRide.train.id, car: trainRide.car, number: trainRide.seat.number } : null }, skyAbove.hour, trains?.close ?? []);
    platformPeople.update(secondsPassed, famousPlaces.railwayStationNear(player.position, landmarks.railwayStations.people.withinMetres)?.waiting ?? NOBODY_WAITS, player.position, skyAbove.hour);
    standToBeSearched();
    questCast.update(player.position, clock.elapsedTime);
  }
  if (isPlaying()) autosave(secondsPassed);
  // Behind the title and the menu nobody should watch the streets being put together (style.css).
  if (document.body.dataset.world !== 'ready' && ((firstPrograms === 'ready' && chunkStreamer.isWarm) || !modesBeforeTheStreet.includes(mode))) document.body.dataset.world = 'ready';

  // Free vehicles nobody is driving get nudged clear if a newly loaded chunk overlaps them.
  for (const vehicle of freeVehicles) {
    if (vehicle === currentVehicle) continue;
    // No chunk reaches up onto a footbridge; there the push would only make a vehicle left askew creep along the railing.
    if (!footbridgeWalkways.isOn(vehicle.position)) vehicle.pushOutOfObstacles(collisionWorld, loadedChunks, [...freeVehicleOutlines(vehicle.position.y, vehicle), ...flyoverWallsBeside(vehicle.position), ...landmarksBeside(vehicle.position), ...famousPlaces.wallsForWheels(vehicle.position, FLYOVER_WALLS_WITHIN_METRES)], footbridgeWalkways);
    // One left in the nala goes on sinking after its driver has swum away.
    vehicle.settleOnGround(secondsPassed, groundAt(vehicle.position));
    vehicle.straightenUp(secondsPassed, collisionWorld, loadedChunks);
    vehicle.syncModel();
  }
  placeFigure();

  // The shadow area follows what's being looked at; covering the whole map at once would make shadows blurry.
  const shadowReach = THREE.MathUtils.clamp(viewDistance, sunSettings.shadowReachMetres.min, sunSettings.shadowReachMetres.max);
  // The game clock stands still with the colony while the pause menu is up.
  const skySecondsPassed = mode === 'paused' ? 0 : secondsPassed;
  skyAbove.update(skySecondsPassed, camera);
  const { daylight } = skyAbove;
  wetTheStreets(daylight.rainShare, skySecondsPassed, isFirstFrame);
  isFirstFrame = false;
  surroundings.update(scene, daylight.skyColour, daylight.hazeColour, sun, skyGlow, daylight.sunDirection, skySecondsPassed);
  lightTheNight(skyAbove.sunDegreesUp, skyAbove.hour);
  birds.update(skySecondsPassed, player.position, skyAbove.hour, daylight.rainShare);
  aeroplanes.update(skySecondsPassed, player.position, skyAbove.sunDegreesUp);
  const clockText = fillIn(screens.hud.clock, { time: skyAbove.clockText, weather: skyAbove.weatherName });
  if (clockLine.textContent !== clockText) clockLine.textContent = clockText;

  Object.assign(sun.shadow.camera, { left: -shadowReach, right: shadowReach, top: shadowReach, bottom: -shadowReach, far: shadowReach + skyAbove.lightOffset.length() * 2 });
  sun.shadow.camera.updateProjectionMatrix();
  setShadowDepth(sun.shadow.camera.far, renderer.capabilities.reversedDepthBuffer);
  // In dots, not metres: seen from far away one dot of the shadow picture covers more ground.
  sun.shadow.normalBias = (sunSettings.shadowNormalBiasDots * shadowReach * 2) / shadowMapSize;
  sun.position.copy(focus).add(skyAbove.lightOffset);
  sun.target.position.copy(focus);
  chunkStreamer.drawNearAndFar(focus, focus === mapControls.target);
  chunkStreamer.hideWhatIsBehindHouses(focus === mapControls.target ? null : camera.position);

  showLocation(focus, chunkStreamer.loadedShare);
  const drawStartedAt = performance.now();
  // The 2D map covers the whole screen, so the 3D world behind it isn't drawn at all.
  if (fullMap.visible) fullMap.draw(player.position, player.headingDegrees, questTarget ? [questTarget.position] : []);
  else {
    drawPeople(scene, camera);
    // From high up on the map more of them are in view.
    const flyoversWithinMetres = Math.max(streetStyles.flyovers.shownWithinMetres, focus === mapControls.target ? Math.min(viewDistance * chunkLoading.radiusPerViewDistance, graphicsLevel().farHousesWithinMetres) : 0);
    for (const flyovers of allFlyovers) flyovers.update(focus, flyoversWithinMetres, isPlaying());
    // Straight from above nothing but tin would be seen; behind the player the camera stays under the roof (followCamera.ts).
    const isRoofInTheWay = followCamera.view === 'top' && footbridgeWalkways.hasFloorAt(player.position);
    for (const footbridge of footbridges) {
      footbridge.group.visible = footbridge.isNear(focus);
      footbridge.roofs.visible = !isRoofInTheWay;
    }
    if (firstPrograms === 'waiting' && chunkStreamer.isAllShown && startupShare() === 1) {
      firstPrograms = 'under way';
      void cameraPicture.prepare(scene, camera).finally(() => (firstPrograms = 'ready'));
    }
    const isDrawing = firstPrograms === 'ready' || !modesBeforeTheStreet.includes(mode);
    chunkStreamer.isBeingDrawn = isDrawing;
    renderer.info.reset();
    giveGroundDepth(graphicsNow().groundDepth);
    // Driving fast, a shadow left where it was would trail behind the vehicle and jump after it.
    if (framesDrawn++ % graphicsNow().shadowsEveryFrames === 0 || shadowsDrawnFrom.distanceTo(focus) > sunSettings.shadowsAnewAfterMetres) {
      renderer.shadowMap.needsUpdate = true;
      shadowsDrawnFrom.copy(focus);
    }
    if (document.body.dataset.world === 'ready' && mode !== 'loading' && chunkStreamer.isAllShown && keepSmooth(realSecondsPassed)) renderer.setPixelRatio(graphicsNow().pixelRatio);
    const going = directionOfHeading(player.headingDegrees);
    const playerSpeed = currentVehicle?.speed ?? 0;
    if (isDrawing) cameraPicture.draw(scene, camera, graphicsNow().camera, daylight, skySecondsPassed, traffic.vehiclesToBlur(), { speedX: going.x * playerSpeed, speedZ: going.z * playerSpeed });
    if (isDrawing && currentVehicle?.showsMirrors && graphicsNow().camera.mirrors) drawRearView(renderer, scene, currentVehicle.group, streetStyles.vehicles[currentVehicle.type].lengthMetres);
  }
  millisecondsSpent.draw += performance.now() - drawStartedAt;
  millisecondsSpent.miniMap += miniMapMillisecondsThisFrame;
  millisecondsSpent.game += drawStartedAt - frameStartedAt - miniMapMillisecondsThisFrame;
});
