// The game: a title screen and a main menu, then walk around the real neighbourhood as
// your own character, or get into any vehicle and drive it, with a chase camera and a
// mini-map. People walk the galis; quest characters wait to be talked to (E). Esc opens the
// pause menu (map, quests, inventory, settings). Money, XP, items and quest progress are
// saved in the browser. Opening the page with a #lat,lon,... link starts on the map.
// Settings and every word on screen come from data/config/ (see src/config/worldConfig.ts);
// quests from data/story/.

import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { character, colourHex, driving, drivingProfileOf, fillIn, generationRules, progression, scene as sceneSettings, screens, sky as skySettings, streetStyles, vehicleNameOf } from './config/worldConfig';
import { Conversation, dialogueFor } from './game/conversation';
import { GameState } from './game/gameState';
import { graphicsLevel, pickNextGraphicsLevel, shadowsAreOn, smoothEdgesAtPageLoad, toggleShadows } from './game/graphicsPreferences';
import { Crowd, type Person } from './npcs/crowd';
import { readRoadNetwork } from './npcs/roadNetwork';
import { StreetAnimals } from './npcs/streetAnimals';
import { Traffic } from './npcs/traffic';
import { buildCharacterFigure, type CharacterFigure } from './player/characterModel';
import { openCharacterCreator } from './player/characterCreator';
import { loadCharacterLooks, saveCharacterLooks, type CharacterLooks } from './player/characterLooks';
import { circleAround, CollisionWorld } from './player/collision';
import { DrivableVehicle } from './player/drivableVehicle';
import { paceShareOnSlope } from './player/slopePace';
import { FollowCamera } from './player/followCamera';
import { soundHorn, soundThud, startEngine, stopEngine, updateEngine } from './player/vehicleSounds';
import { PlayerInput } from './player/playerInput';
import { manifestSchema, walkingNetworkSchema, type ChunkData, type ParkedVehicle } from './schema/mapOutputSchemas';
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
import { handleMenuKey, hideLoadingScreen, hideMenu, hideTitleScreen, showLoadingProgress, showLoadingScreen, showMenu, showTitleScreen, type LastSave } from './ui/startScreens';
import { announce, hideDialogue, hideQuestComplete, notify, showDialogue, showObjective, showObjectiveDistance, showQuestComplete, showStats } from './ui/storyScreens';
import { ChunkStreamer } from './world/chunkStreamer';
import { buildAreasMesh, buildBanksMesh, buildGroundMesh } from './world/meshBuilders';
import { toWorld, type WorldPoint } from './world/projection';
import { Aeroplanes } from './world/aeroplanes';
import { Sky } from './world/sky';
import { lightTheNight } from './world/nightLights';
import { buildLitterGroup, buildNalaGroup } from './world/nalaMeshes';
import { NalaShape, type Ground } from './world/nalaShape';
import { RaisedGround } from './world/raisedGround';
import { directionOfHeading, headingAndTiltBetween, offsetForHeadingAndTilt } from './world/viewAngles';

const { camera: mapCameraSettings, sun: sunSettings, fog: fogSettings, ambientLight, chunkLoading } = sceneSettings;
const { movement, text } = character;
const colourOf = (colourName: string) => new THREE.Color(colourHex(colourName));

// ---------------------------------------------------------------------------
// Renderer, scene, light
// ---------------------------------------------------------------------------

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
// The log depth buffer stops roads and parks (a few cm apart) flickering when seen from far away.
// Sharpness and smooth edges come from the player's Graphics level (Settings → Graphics).
const renderer = new THREE.WebGLRenderer({ canvas, antialias: smoothEdgesAtPageLoad, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, graphicsLevel().maxPixelRatio));
// Always ready; whether shadows are actually drawn is the sun's castShadow (Settings → Shadows).
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
sun.shadow.mapSize.set(sunSettings.shadowMapSize, sunSettings.shadowMapSize);
// Pushes shadow tests slightly off each surface, which stops stripes on flat ground and water.
sun.shadow.normalBias = sunSettings.shadowNormalBias;
scene.add(sun, sun.target);

// For testing a moment of the day: ?hour=21 or ?weather=rain in the address (see sky.json).
const addressOptions = new URLSearchParams(location.search);
const skyAbove = new Sky(scene, sun, skyGlow, haze, skyBackground, {
  fixedHour: addressOptions.has('hour') ? Number(addressOptions.get('hour')) % 24 : null,
  fixedWeatherId: addressOptions.get('weather'),
});
const aeroplanes = new Aeroplanes(scene);
const clockLine = document.querySelector<HTMLDivElement>('#clock')!;

// The title is up while the map loads; it only lets the player through once the world is ready.
document.title = screens.gameName;
let isWorldReady = false;
showTitleScreen(() => {
  if (isWorldReady) openMenu('main');
});

const manifest = manifestSchema.parse(await (await fetch(`${import.meta.env.BASE_URL}chunks/manifest.json`)).json());
// The nala is dug into the ground: the one place in the map that isn't at street level.
const nalaShape = manifest.nala ? new NalaShape(manifest.nala) : null;
scene.add(buildGroundMesh(manifest.bounds, nalaShape?.outline() ?? null));
if (manifest.nala && nalaShape) scene.add(buildNalaGroup(nalaShape, manifest.nala));

// A few roads stand on a bank, higher than the ground around them.
const raisedGround = new RaisedGround(manifest.raisedRoads);
const banks = buildBanksMesh(raisedGround);
if (banks) scene.add(banks);
// The dump yards' kachra lies on open ground, wherever that ground is.
scene.add(buildLitterGroup(manifest.groundLitter, raisedGround.heightAt));

/** The ground under a spot: down in the nala, up on a raised road's bank, street level everywhere else. */
function groundAt(spot: { x: number; z: number }): Ground {
  if (nalaShape?.isInside(spot.x, spot.z)) return nalaShape.groundAt(spot.x, spot.z);
  return { heightMetres: raisedGround.heightAt(spot.x, spot.z), waterDepthMetres: 0 };
}
// Parks and water are few, so they're always shown.
scene.add(buildAreasMesh(manifest.areas, manifest.waterLines));
// Parked vehicles the player has taken from the map: they're drivable vehicles now, so
// their chunks stop drawing them (and stop treating their old spot as solid).
const takenVehicleIds = new Set<string>();
const chunkStreamer = new ChunkStreamer(scene, manifest, takenVehicleIds, raisedGround);

// The people: the crowd wandering the walking network, and the quest characters standing where their quest files say.
const walkingNetwork = walkingNetworkSchema.parse(await (await fetch(`${import.meta.env.BASE_URL}chunks/walking-network.json`)).json());
// People keep off the main roads; traffic keeps off the footpaths (generation-rules.json).
const crowd = new Crowd(scene, readRoadNetwork(walkingNetwork, generationRules.pedestrianRoadKinds), manifest.buildingCount, raisedGround.heightAt);
const traffic = new Traffic(scene, readRoadNetwork(walkingNetwork, generationRules.drivableRoadKinds), takenVehicleIds, raisedGround.heightAt);
const animals = new StreetAnimals(scene, readRoadNetwork(walkingNetwork, generationRules.pedestrianRoadKinds), raisedGround.heightAt);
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
const miniMap = new MiniMap(miniMapCanvas, manifest);
const fullMap = new FullMap(document.querySelector<HTMLCanvasElement>('#full-map')!, manifest);
const input = new PlayerInput(canvas, document.querySelector<HTMLDivElement>('#touch-controls')!);

// ---------------------------------------------------------------------------
// The player
// ---------------------------------------------------------------------------

const spawn = toWorld(character.spawn.lat, character.spawn.lon);
// For testing another part of the map: ?at=28.4875,77.3125 in the address starts the player there (this visit only; it isn't saved).
const [testLat, testLon] = (addressOptions.get('at') ?? '').split(',').map(Number);
// A test visit (?at or ?hour in the address) must not overwrite where the player really was.
const isTestVisit = addressOptions.has('at') || addressOptions.has('hour');
const startAt = Number.isFinite(testLat) && Number.isFinite(testLon) ? toWorld(testLat, testLon) : (gameState.place ?? spawn);
const player = {
  position: new THREE.Vector3(startAt.x, playerHeightOn(groundAt(startAt)), startAt.z),
  headingDegrees: gameState.place?.headingDegrees ?? character.spawn.headingDegrees,
  // Grows as the player walks; the figure's arms and legs swing with it.
  stridePhase: 0,
  // Sprint stamina: 1 = full, 0 = empty. Out of breath ("winded") means jogging until it refills enough.
  stamina: 1,
  isWinded: false,
};
let looks: CharacterLooks | null = loadCharacterLooks();
let figure: CharacterFigure | null = null;

/** Draws the player with these looks; null takes the figure away (no character yet). */
function showFigure(newLooks: CharacterLooks | null): void {
  if (figure) {
    scene.remove(figure.group);
    figure.dispose();
    figure = null;
  }
  if (!newLooks) return;
  figure = buildCharacterFigure(newLooks);
  scene.add(figure.group);
  // A new figure starts standing; put it back in the driver's pose if the player is in a vehicle.
  if (currentVehicle) figure.setPose(currentVehicle.profile.pose);
}

const collisionWorld = new CollisionWorld(manifest, takenVehicleIds);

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
  const stillToGo = playerHeightOn(groundAt(player.position)) - player.position.y;
  player.position.y += THREE.MathUtils.clamp(stillToGo, -furthestThisFrame, furthestThisFrame);
}

/** Puts the player somewhere at once (a loaded save, stepping out of a vehicle), already at the right height. */
function putPlayerAt(spot: { x: number; z: number }): void {
  player.position.set(spot.x, playerHeightOn(groundAt(spot)), spot.z);
}

/** Outlines of everyone standing or walking nearby, the quest props and the traffic, for bumping into. */
function peopleOutlines() {
  return [...crowd.outlines(), ...questCast.outlines(), ...traffic.outlines(), ...animals.outlines()];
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

/** Outlines of the free vehicles, except `except`, for things to bump into. */
function freeVehicleOutlines(except: DrivableVehicle | null = null) {
  return freeVehicles.filter((vehicle) => vehicle !== except).map((vehicle) => vehicle.outline);
}

/** A vehicle the player is standing next to: a free one, or one still parked in a loaded chunk. */
type ReachableVehicle = { free: DrivableVehicle } | { parked: ParkedVehicle; chunk: ChunkData };

function reachableVehicle(): ReachableVehicle | null {
  // "Next to" = within reach of the vehicle's edge, roughly: its half-length plus the reach.
  const isClose = (spot: { x: number; z: number }, type: string) =>
    Math.hypot(spot.x - player.position.x, spot.z - player.position.z) <= driving.enterReachMetres + streetStyles.vehicles[type].lengthMetres / 2;
  const free = freeVehicles.find((vehicle) => !vehicle.isSunk && isClose(vehicle.position, vehicle.type));
  if (free) return { free };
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
  startingVehicle.position.set(startingSpot.x, 0, startingSpot.z);
  startingVehicle.headingDegrees = driving.startingVehicle.parkedAt.headingDegrees;

  for (const saved of gameState.vehicles?.leftAt ?? []) {
    // A kind of vehicle that has since been removed from street-styles.json can't be drawn.
    if (!streetStyles.vehicles[saved.type]) continue;
    if (saved.id === startingVehicle.id) {
      startingVehicle.position.set(saved.x, 0, saved.z);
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
  for (const chunk of chunkStreamer.loadedChunksData) {
    collisionWorld.forgetChunk(chunk);
    traffic.forgetChunk(chunk);
    chunkStreamer.refreshParkedVehicles(chunk);
  }
  // On a test visit the player starts on foot at the test spot, not in a vehicle somewhere else.
  currentVehicle = isTestVisit ? null : (freeVehicles.find((vehicle) => vehicle.id === gameState.vehicles?.drivingId && !vehicle.isSunk) ?? null);
}

/** The shortest turn from one compass heading to another, -180 to 180 degrees. */
function headingDifference(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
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

/** Moves the player for one frame; returns the heading they're walking in, or null when standing. */
function walk(secondsPassed: number): number | null {
  const wish = input.readMovement();
  const effort = Math.min(1, Math.hypot(wish.forward, wish.right));
  // In the nala: wading while the water is shallow, swimming once it is deep.
  const groundHere = groundAt(player.position);
  const isInWater = groundHere.waterDepthMetres > 0;
  const isSwimming = isDeepEnoughToSwim(groundHere);
  figure?.setSwimming(isSwimming);

  // "Forward" is away from the camera, like in third-person games.
  const forward = directionOfHeading(followCamera.headingDegrees);
  const right = { x: -forward.z, z: forward.x };
  const directionX = forward.x * wish.forward + right.x * wish.right;
  const directionZ = forward.z * wish.forward + right.z * wish.right;
  const length = Math.hypot(directionX, directionZ);
  // The slope of the ramp or bank in the direction walked: rise over distance, uphill positive. Water has its own pace.
  const lookAhead = movement.slopes.lookAheadMetres;
  const slopeAhead =
    length === 0 || isInWater
      ? 0
      : (raisedGround.heightAt(player.position.x + (directionX / length) * lookAhead, player.position.z + (directionZ / length) * lookAhead) - raisedGround.heightAt(player.position.x, player.position.z)) / lookAhead;
  // Nobody sprints through water.
  const isSprinting = updateStamina(secondsPassed, wish.running && effort >= 0.05 && !isInWater, slopeAhead);

  // Even standing still, stay out of anything solid (e.g. a chunk that just loaded around the player).
  if (effort < 0.05) {
    updateStamina(secondsPassed, false);
    const settled = collisionWorld.resolve(player.position, movement.collisionRadiusMetres, chunkStreamer.loadedChunksData, [...freeVehicleOutlines(), ...peopleOutlines()]);
    player.position.set(settled.x, player.position.y, settled.z);
    settlePlayerHeight(secondsPassed);
    figure?.animate(player.stridePhase, 0);
    return null;
  }

  const walkingHeading = (Math.atan2(directionX / length, -directionZ / length) * 180) / Math.PI;

  // Holding sprint: a full sprint while there's stamina, a jog once winded; otherwise a walk.
  const speedOnLand = !wish.running ? movement.walkMetresPerSecond : isSprinting ? movement.sprintMetresPerSecond : movement.runMetresPerSecond;
  const fullSpeed = isSwimming ? movement.water.swimMetresPerSecond : isInWater ? speedOnLand * movement.water.wadeSpeedShare : speedOnLand;
  const speed = fullSpeed * effort * paceShareOnSlope(slopeAhead);
  const wanted = { x: player.position.x + (directionX / length) * speed * secondsPassed, z: player.position.z + (directionZ / length) * speed * secondsPassed };
  const resolved = collisionWorld.resolve(wanted, movement.collisionRadiusMetres, chunkStreamer.loadedChunksData, [...freeVehicleOutlines(), ...peopleOutlines()]);
  const movedMetres = Math.hypot(resolved.x - player.position.x, resolved.z - player.position.z);
  player.position.set(resolved.x, player.position.y, resolved.z);
  settlePlayerHeight(secondsPassed);

  // One stride is half a swing cycle (left leg forward, then right); sprinting strides are longer. A swimmer's arm stroke counts the same way.
  const strideMetres = isSwimming ? movement.water.swimStrokeMetres : isSprinting ? movement.sprintStrideMetres : movement.strideMetres;
  player.stridePhase += (movedMetres / strideMetres) * Math.PI;
  const turnAllowed = movement.turnDegreesPerSecond * secondsPassed;
  player.headingDegrees = (player.headingDegrees + THREE.MathUtils.clamp(headingDifference(player.headingDegrees, walkingHeading), -turnAllowed, turnAllowed) + 360) % 360;
  // How hard the arms and legs swing: 1 walking, 2 jogging, 3 sprinting.
  figure?.animate(player.stridePhase, effort * (isSprinting ? 3 : wish.running ? 2 : 1));
  return walkingHeading;
}

/** Drives the current vehicle for one frame; returns the way it's going, or null when (nearly) stopped. */
function driveVehicle(vehicle: DrivableVehicle, secondsPassed: number): number | null {
  const wish = input.readMovement();
  const movedMetres = vehicle.drive(secondsPassed, wish, collisionWorld, [...chunkStreamer.loadedChunksData], [...freeVehicleOutlines(vehicle), ...peopleOutlines()], groundAt(vehicle.position));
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

/** Where the figure stands (or sits) this frame. */
function placeFigure(): void {
  if (!figure) return;
  if (currentVehicle) {
    const seat = currentVehicle.driverSeat;
    const [, seatUpMetres] = currentVehicle.profile.seat;
    // On a seat the hips rest on it, so the feet are a hip-height below; a seat at ground level means standing (pushing).
    // The seat bounces with the vehicle's body.
    figure.group.position.copy(seat).setY(seatUpMetres > 0 ? seat.y + currentVehicle.rideHeightMetres - figure.hipHeightMetres : currentVehicle.position.y);
  } else {
    figure.group.position.copy(player.position);
  }
  // The figure is built facing north; turning it by -heading points it the player's way.
  figure.group.rotation.y = -THREE.MathUtils.degToRad(player.headingDegrees);
}

// ---------------------------------------------------------------------------
// Modes: which screen is up, and what the player is doing
// ---------------------------------------------------------------------------

type Mode = 'title' | 'menu' | 'creator' | 'loading' | 'walk' | 'drive' | 'talk' | 'paused' | 'questComplete';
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
  // style.css shows and hides the HUD parts by this.
  document.body.dataset.mode = newMode;
  input.enabled = newMode === 'walk' || newMode === 'drive';
  if (!input.enabled) showPrompt(null);
  resizeToWindow();
  if (newMode !== 'paused') {
    mapControls.enabled = false;
    fullMap.visible = false;
    delete document.body.dataset.pauseTab;
    delete document.body.dataset.mapView;
  }
}

/** The "[F] Drive" / "[E] Talk" line at the bottom, plus the matching phone buttons. Null hides them. */
let promptLineShown: string | null = null;
function showPrompt(prompt: { line: string; button: string; talks?: boolean } | null): void {
  const line = prompt?.line ?? null;
  // Called every frame, so only touch the page when the line changes.
  if (line !== promptLineShown) {
    promptLineShown = line;
    interactPrompt.hidden = line === null;
    interactPrompt.replaceChildren(withKeycaps(line ?? ''));
  }
  input.showActionButton(prompt?.button ?? null, prompt?.talks ?? false);
  input.showHornButton(mode === 'drive' && currentVehicle ? driving.text.hornButton : null);
}

function getInto(vehicle: DrivableVehicle): void {
  currentVehicle = vehicle;
  figure?.setSwimming(false);
  startEngine(vehicle.profile.engine);
  figure?.setPose(vehicle.profile.pose);
  setMode('drive');
  followCamera.goBehindTheVehicle(vehicle.headingDegrees);
}

function getOut(vehicle: DrivableVehicle): void {
  const spot = vehicle.findExitSpot(collisionWorld, movement.collisionRadiusMetres, [...chunkStreamer.loadedChunksData], [...freeVehicleOutlines(vehicle), ...peopleOutlines()]);
  currentVehicle = null;
  stopEngine();
  vehicle.speed = 0;
  putPlayerAt(spot);
  figure?.setPose(null);
  startWalking();
}

function startWalking(): void {
  setMode('walk');
  followCamera.goBehindThePlayer(player.headingDegrees);
  followCamera.snapTo(player.position, chunkStreamer.buildingsNear(player.position));
}

/** Into the game, behind the player or the vehicle they're sitting in. */
function startPlaying(): void {
  if (!currentVehicle) {
    startWalking();
    return;
  }
  startEngine(currentVehicle.profile.engine);
  setMode('drive');
  followCamera.goBehindTheVehicle(currentVehicle.headingDegrees);
  followCamera.snapTo(player.position, chunkStreamer.buildingsNear(player.position));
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
    gameState.place = { x: player.position.x, z: player.position.z, headingDegrees: player.headingDegrees, hourOfDay: skyAbove.hour };
    gameState.vehicles = {
      leftAt: freeVehicles.map(({ id, type, colour, position, headingDegrees, isSunk }) => ({ id, type, colour, x: position.x, z: position.z, headingDegrees, sunk: isSunk })),
      drivingId: currentVehicle?.id ?? null,
    };
  }
  gameState.saveInBrowser();
}

/** Puts the player, the vehicles and the clock where the save says; a save with no place means the spawn and the starting hour. */
function goToSavedPlace(): void {
  const place = gameState.place;
  restoreSavedVehicles();
  putPlayerAt({ x: place?.x ?? spawn.x, z: place?.z ?? spawn.z });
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
  if (document.visibilityState === 'hidden' && looks) saveGame();
});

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

/** What each row does, on the main menu and on the pause menu's Settings tab. */
function runMenuAction(action: MenuAction): void {
  if (action === 'continue') startLoading();
  // Starting over with a character already here asks first, because it erases them.
  else if (action === 'newGame') looks ? openMenu('confirmNewGame') : openCreator(true);
  else if (action === 'eraseAndStart') openCreator(true);
  else if (action === 'settings') openMenu('settings');
  else if (action === 'credits') openMenu('credits');
  else if (action === 'back') openMenu('main');
  else if (action === 'changeLooks') openCreator(false);
  else if (action === 'exportSave') {
    // So the file holds this moment, not the last autosave.
    saveGame();
    exportSaveFile(gameState);
  }
  else if (action === 'importSave') pickSaveFile(loadPickedSave, () => notify(progression.text.importFailed));
  else if (action === 'toggleShadows' || action === 'nextGraphicsLevel') {
    if (action === 'toggleShadows') toggleShadows();
    else pickNextGraphicsLevel();
    sun.castShadow = shadowsAreOn();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, graphicsLevel().maxPixelRatio));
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
  figure?.setPose(currentVehicle?.profile.pose ?? null);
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
function startLoading(): void {
  hideMenu();
  setMode('loading');
  loadingStartedAt = performance.now();
  showLoadingScreen();
}

/** Called every frame on the loading screen; lets the player in once the streets around them are there. */
function updateLoading(): void {
  // Clock time, not game time: game time runs slow when the browser tab is in the background.
  const loadingSeconds = (performance.now() - loadingStartedAt) / 1000;
  // Never faster than minimumSeconds, so the tip can be read even when the map is already loaded.
  const share = Math.min(chunkStreamer.loadedShare, loadingSeconds / screens.loading.minimumSeconds);
  showLoadingProgress(share);
  if (share < 1) return;
  hideLoadingScreen();
  startPlaying();
  if (looks) notify(fillIn(screens.hud.welcome, { name: looks.name }));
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
    // Coming to the Map tab starts both maps above the player.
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
  mapControls.target.set(target.x, 0, target.z);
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
  const tabIds = screens.pause.tabs.map((tab) => tab.id);
  showPauseTab(tabIds[(tabIds.indexOf(pauseTab) + step + tabIds.length) % tabIds.length]);
}

/** T, on the Map tab, looks straight down with north up, like a satellite photo. */
function lookStraightDown(): void {
  const distance = camera.position.distanceTo(mapControls.target);
  // A tiny step south keeps "north up"; exactly overhead, the camera has no idea which way is up.
  camera.position.set(mapControls.target.x, distance, mapControls.target.z + 0.01);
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
  if (event.target instanceof HTMLInputElement) return;
  const key = event.key.toLowerCase();
  if (mode === 'title') {
    if ((key === 'enter' || key === ' ') && isWorldReady) openMenu('main');
  } else if (mode === 'menu') {
    if (key === 'escape') openMenu('main');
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
followCamera.goBehindThePlayer(player.headingDegrees);
followCamera.snapTo(player.position, chunkStreamer.buildingsNear(player.position));
isWorldReady = true;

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
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  // In the creator the panel covers the right side, so the picture is slid over to keep the figure in view.
  if (mode === 'creator') camera.setViewOffset(window.innerWidth, window.innerHeight, window.innerWidth * character.creatorViewShiftShare, 0, window.innerWidth, window.innerHeight);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resizeToWindow);
resizeToWindow();

const clock = new THREE.Clock();
// Only while developing: lets the browser console read how much is being drawn (renderer.info), and what the people and the traffic are up to.
if (import.meta.env.DEV) Object.assign(window, { darkverseRenderer: renderer, darkverseCrowd: crowd, darkverseTraffic: traffic, darkverseAnimals: animals, darkverseCamera: camera });
// Only while developing: every few seconds the device tells the dev server how it is doing (see vite.config.ts).
if (import.meta.env.DEV) {
  // How long a fixed amount of plain arithmetic takes: compares this device's raw speed with another's.
  const sumStartedAt = performance.now();
  let sum = 0;
  for (let step = 0; step < 20_000_000; step++) sum += Math.sqrt(step);
  const arithmeticMilliseconds = Math.round(performance.now() - sumStartedAt);
  window.setInterval(() => {
    const report = {
      readout: document.querySelector('#frame-rate')!.textContent,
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
let framesSinceReadout = 0;
let secondsSinceReadout = 0;
// Where each frame's time went since the last readout. "game" is everything that isn't the mini-map or drawing; traffic and people are parts of it.
const millisecondsSpent = { game: 0, traffic: 0, people: 0, miniMap: 0, draw: 0 };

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
    frameRateLine.textContent = fillIn(frameRate.text, {
      framesPerSecond: Math.round(framesSinceReadout / secondsSinceReadout),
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
  let focus: THREE.Vector3;
  let viewDistance: number;

  if (mode === 'paused' && pauseTab === 'map') {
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
      // Next to someone: offer to talk (E). Next to a vehicle: offer to get in (F). Talking wins the prompt.
      const partner = nearestTalkPartner();
      const reachable = reachableVehicle();
      const type = reachable ? ('free' in reachable ? reachable.free.type : reachable.parked.type) : null;
      if (partner) showPrompt({ line: fillIn(progression.text.talkPrompt, { name: partnerOf(partner).name }), button: progression.text.talkButton, talks: true });
      else showPrompt(type ? { line: fillIn(drivingProfileOf(type).enterPrompt, { name: vehicleNameOf(type) }), button: driving.text.enterButton } : null);
      // Both presses are used up every frame, so one made with nobody around doesn't fire later.
      const wantsToTalk = input.takeTalkPress();
      const wantsToGetIn = input.takeActionPress();
      input.takeHornPress();
      if (wantsToTalk && partner) startTalking(partner);
      else if (wantsToGetIn && reachable) getInto('free' in reachable ? reachable.free : takeParkedVehicle(reachable.parked, reachable.chunk));
    } else if (mode === 'drive' && currentVehicle) {
      movingHeading = driveVehicle(currentVehicle, secondsPassed);
      const wantsToHonk = input.takeHornPress();
      const wantsToGetOut = input.takeActionPress();
      input.takeTalkPress();
      if (currentVehicle.takeSinkingNews()) {
        notify(fillIn(driving.text.sunkNotice, { name: vehicleNameOf(currentVehicle.type) }));
        stopEngine();
      }
      if (currentVehicle.isSunk) {
        // The engine has drowned in the nala. The vehicle rolls on a little, deeper in; once it has stopped the driver is out, swimming.
        if (movingHeading === null || wantsToGetOut) {
          getOut(currentVehicle);
          saveGame();
        }
      } else {
        showPrompt({ line: driving.text.exitPrompt, button: driving.text.exitButton });
        if (wantsToHonk) soundHorn(currentVehicle.profile.horn);
        if (wantsToGetOut) getOut(currentVehicle);
      }
    } else {
      figure?.animate(player.stridePhase, 0);
    }
    if (mode === 'walk' || mode === 'drive') followCamera.applyChanges(input.takeCameraChanges());
    // Behind the title and the main menu the camera slowly circles the player.
    if (mode === 'title' || mode === 'menu') followCamera.applyChanges({ turnDegrees: screens.title.cameraTurnDegreesPerSecond * secondsPassed, tiltDegrees: 0, zoomFactor: 1 });
    // In a vehicle the camera follows some of the body's bounce, so a breaker taken fast shakes the view.
    const cameraFocus = mode === 'drive' && currentVehicle ? player.position.clone().setY(player.position.y + currentVehicle.rideHeightMetres * driving.bumps.cameraShakeShare) : player.position;
    followCamera.update(secondsPassed, cameraFocus, movingHeading, chunkStreamer.buildingsNear(player.position));
    chunkStreamer.update(player.position, character.camera.chunkRadius);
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
  // The colony stands still while the pause menu is up.
  if (mode !== 'paused') {
    const playerCircles = currentVehicle ? currentVehicle.circles : [{ x: player.position.x, z: player.position.z, radius: movement.collisionRadiusMetres }];
    const standingCircles = [...freeVehicles.filter((vehicle) => vehicle !== currentVehicle).flatMap((vehicle) => vehicle.circles), ...questCast.outlines().map(circleAround), ...animals.circles()];
    const loadedChunks = [...chunkStreamer.loadedChunksData];
    const trafficStartedAt = performance.now();
    traffic.update(secondsPassed, { player: player.position, hourOfDay: skyAbove.hour, playerCircles, peopleCircles: crowd.circles(), shownHands: crowd.shownHands(), standingCircles, chunks: loadedChunks, canHonk: isPlaying() });
    const peopleStartedAt = performance.now();
    millisecondsSpent.traffic += peopleStartedAt - trafficStartedAt;
    // People step aside for traffic and for the player's vehicle, and can't walk through any vehicle.
    const playerVehicleCircles = currentVehicle ? playerCircles : [];
    // People look at the player's vehicle before crossing too; whether to stop for a held-out hand is up to the player.
    const vehiclesOnTheMove = [...traffic.vehiclesOnTheMove(), ...(currentVehicle ? [currentVehicle.onTheMove()] : [])];
    const solidForPeople = { fixed: () => traffic.parkedCircles(loadedChunks), moving: [...traffic.vehicleCircles(), ...standingCircles, ...playerVehicleCircles] };
    crowd.update(secondsPassed, player.position, skyAbove.hour, [...traffic.drivingVehicleCircles(), ...playerVehicleCircles], vehiclesOnTheMove, solidForPeople, () => loadedChunks.flatMap((chunk) => chunk.stillPeople));
    animals.update(secondsPassed, player.position, skyAbove.hour);
    millisecondsSpent.people += performance.now() - peopleStartedAt;
    questCast.update(player.position, clock.elapsedTime);
  }
  if (isPlaying()) autosave(secondsPassed);

  // Free vehicles nobody is driving get nudged clear if a newly loaded chunk overlaps them.
  const loadedChunks = [...chunkStreamer.loadedChunksData];
  for (const vehicle of freeVehicles) {
    if (vehicle === currentVehicle) continue;
    vehicle.pushOutOfObstacles(collisionWorld, loadedChunks, freeVehicleOutlines(vehicle));
    // One left in the nala goes on sinking after its driver has swum away.
    vehicle.settleOnGround(secondsPassed, groundAt(vehicle.position));
    vehicle.syncModel();
  }
  placeFigure();

  // The shadow area follows what's being looked at; covering the whole map at once would make shadows blurry.
  const shadowReach = THREE.MathUtils.clamp(viewDistance, sunSettings.shadowReachMetres.min, sunSettings.shadowReachMetres.max);
  skyAbove.update(secondsPassed, camera);
  lightTheNight(skyAbove.sunDegreesUp);
  aeroplanes.update(secondsPassed, player.position, skyAbove.sunDegreesUp);
  const clockText = fillIn(screens.hud.clock, { time: skyAbove.clockText, weather: skyAbove.weatherName });
  if (clockLine.textContent !== clockText) clockLine.textContent = clockText;

  Object.assign(sun.shadow.camera, { left: -shadowReach, right: shadowReach, top: shadowReach, bottom: -shadowReach, far: shadowReach + skyAbove.lightOffset.length() * 2 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.position.copy(focus).add(skyAbove.lightOffset);
  sun.target.position.copy(focus);

  showLocation(focus, chunkStreamer.loadedCount);
  const drawStartedAt = performance.now();
  // The 2D map covers the whole screen, so the 3D world behind it isn't drawn at all.
  if (fullMap.visible) fullMap.draw(player.position, player.headingDegrees, questTarget ? [questTarget.position] : []);
  else renderer.render(scene, camera);
  millisecondsSpent.draw += performance.now() - drawStartedAt;
  millisecondsSpent.miniMap += miniMapMillisecondsThisFrame;
  millisecondsSpent.game += drawStartedAt - frameStartedAt - miniMapMillisecondsThisFrame;
});
