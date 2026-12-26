// What sticks out of the walls and roofs: window ledges, painted trim, coolers, drain pipes,
// awnings, roof pillars with bare steel rods, TV dishes. All of a chunk's are one mesh of plain
// colour, drawn only near the player (chunkStreamer.ts). See building-styles.json → closeUpDetails.

import * as THREE from 'three';
import { buildingStyles, colourHex, scene as sceneSettings } from '../config/worldConfig';
import { drawJoinedOnlyNear } from './nearOnly';
import type { Building } from '../schema/mapOutputSchemas';
import { blockWallStretches, buildingBaseHeight, facadeStartOf, heightAsDrawn, heightTimesOf, plainMaterial } from './buildingMeshes';
import { windowKindAt } from './facadeTextures';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';
import { addBlock, baysAcross, cornersOf, frontWallFrame, SurfaceCollector, type WallFrame } from './surfaceCollector';
import { directionOfHeading } from './viewAngles';

const { floorHeightMetres, bayWidthMetres, upperFloor, rooftop, balcony, closeUpDetails: details } = buildingStyles;
const parapetTopAbove = rooftop.parapetHeightMetres;

const colourOf = (colourName: string) => new THREE.Color(colourHex(colourName));
const pickFrom = <Item>(random: SeededRandom, list: readonly Item[]): Item => list[Math.floor(random.next() * list.length)];

/** Ledges over the front windows, and the coolers and air conditioners some of them have. */
function addWindowDetails(collector: SurfaceCollector, frame: WallFrame, building: Building, random: SeededRandom): void {
  const bayCount = baysAcross(frame.length);
  const stretch = frame.length / (bayCount * bayWidthMetres);
  const { firstWindow, firstFloor } = facadeStartOf(building);
  const { cooler, airConditioner, windowLedge } = details;
  const ledgeColour = colourOf(upperFloor.ledge.colour);
  const standColour = colourOf(details.standColour);
  /** The bracket under a machine, so it doesn't hang in the air. */
  const addStand = (left: number, width: number, out: number, level: number) => {
    // On a balcony the machine stands on the floor, and a bracket would poke through it.
    if (building.balconies) return;
    for (const legLeft of [left + 0.04, left + width - 0.08]) {
      addBlock(collector, frame, { along: [legLeft, legLeft + 0.04], inward: [-out, 0], up: [level - 0.05, level] }, standColour);
      // The strut that holds it, from its outer end back down to the wall.
      const { spotAt } = frame;
      collector.addPiece([spotAt(legLeft, -out, level - 0.05), spotAt(legLeft + 0.04, -out, level - 0.05), spotAt(legLeft + 0.04, 0, level - 0.4), spotAt(legLeft, 0, level - 0.4)], frame.outward, standColour);
    }
  };

  for (let floor = 1; floor < building.floors; floor++) {
    for (let bay = 0; bay < bayCount; bay++) {
      const kind = windowKindAt(firstWindow + bay, firstFloor + floor - 1);
      const middle = (bay + 0.5) * bayWidthMetres * stretch;
      const halfWidth = (kind.widthMetres / 2) * stretch;
      const sill = floor * floorHeightMetres + kind.sillHeightMetres;
      const ledgeBottom = sill + kind.heightMetres + upperFloor.ledge.gapAboveWindowMetres;
      const overhang = upperFloor.ledge.overhangMetres;
      addBlock(collector, frame, { along: [middle - halfWidth - overhang, middle + halfWidth + overhang], inward: [-windowLedge.outMetres, 0], up: [ledgeBottom, ledgeBottom + windowLedge.thicknessMetres] }, ledgeColour);

      const roll = random.next();
      if (roll < cooler.shareOfWindows) {
        const [width, height, out] = cooler.sizeMetres;
        // In front of the lower part of the window, blowing in.
        addBlock(collector, frame, { along: [middle - width / 2, middle + width / 2], inward: [-out, 0], up: [sill - 0.1, sill - 0.1 + height] }, colourOf(cooler.colour));
        addBlock(collector, frame, { along: [middle - width * 0.4, middle + width * 0.4], inward: [-out - 0.01, -out], up: [sill, sill - 0.2 + height] }, colourOf(cooler.grilleColour));
        addStand(middle - width / 2, width, out, sill - 0.1);
      } else if (roll < cooler.shareOfWindows + airConditioner.shareOfWindows) {
        const [width, height, out] = airConditioner.sizeMetres;
        const bottom = floor * floorHeightMetres + 0.25;
        const left = middle + halfWidth * 0.2;
        addBlock(collector, frame, { along: [left, left + width], inward: [-out, 0], up: [bottom, bottom + height] }, colourOf(airConditioner.colour));
        addBlock(collector, frame, { along: [left + 0.08, left + width * 0.65], inward: [-out - 0.01, -out], up: [bottom + 0.06, bottom + height - 0.06] }, colourOf(airConditioner.grilleColour));
        addStand(left, width, out, bottom);
      }
    }
  }
}

/** Bands of strong paint along the front at every floor, on the parapet, and on some houses up both ends. */
function addTrim(collector: SurfaceCollector, frame: WallFrame, building: Building, random: SeededRandom): void {
  const { shareOfBuildings, outMetres, heightMetres, colours } = details.trim;
  if (random.next() >= shareOfBuildings) return;
  const colour = colourOf(pickFrom(random, colours));
  const roof = heightAsDrawn(building);
  for (let floor = 1; floor < building.floors; floor++) {
    const level = floor * floorHeightMetres;
    addBlock(collector, frame, { along: [0, frame.length], inward: [-outMetres, 0], up: [level, level + heightMetres] }, colour);
  }
  addBlock(collector, frame, { along: [0, frame.length], inward: [-outMetres, outMetres], up: [roof + parapetTopAbove - 0.02, roof + parapetTopAbove + 0.08] }, colour, true);
  if (random.next() >= details.pillars.shareOfTrimmed) return;
  const width = details.pillars.widthMetres;
  // Slightly less proud than the bands, so the two never lie in one plane and flicker.
  const pillarOut = outMetres * 0.7;
  const bottom = building.shopFront ? floorHeightMetres : 0;
  for (const left of [0, frame.length - width]) addBlock(collector, frame, { along: [left, left + width], inward: [-pillarOut, 0], up: [bottom, roof + parapetTopAbove - 0.02] }, colour);
}

/** The plain concrete rail along the top of a block-wall balcony. */
function addBalconyRails(collector: SurfaceCollector, corners: THREE.Vector2[], front: WallFrame, building: Building): void {
  const { heightMetres, copingHeightMetres, copingOutMetres } = balcony.blockWall;
  const colour = colourOf(balcony.slabColour);
  for (const { frame, left, right } of blockWallStretches(building, corners, front)) {
    for (let floor = 1; floor < building.floors; floor++) {
      const top = floor * floorHeightMetres + heightMetres;
      addBlock(collector, frame, { along: [left - copingOutMetres, right + copingOutMetres], inward: [-balcony.depthMetres - copingOutMetres, -balcony.depthMetres + copingOutMetres], up: [top, top + copingHeightMetres] }, colour);
    }
  }
}

function addDrainPipe(collector: SurfaceCollector, frame: WallFrame, building: Building, random: SeededRandom): void {
  const { shareOfBuildings, thicknessMetres, fromCornerMetres, colours } = details.drainPipe;
  if (random.next() >= shareOfBuildings) return;
  const colour = colourOf(pickFrom(random, colours));
  const left = random.next() < 0.5 ? fromCornerMetres : frame.length - fromCornerMetres - thicknessMetres;
  // Down to the ground at a house; over a shop it turns into the wall above the board.
  const bottom = building.shopFront ? floorHeightMetres : 0.1;
  addBlock(collector, frame, { along: [left, left + thicknessMetres], inward: [-thicknessMetres - 0.05, -0.05], up: [bottom, heightAsDrawn(building)] }, colour, true);
}

/** Sloping sheets of tin or striped cloth over some shops, with a short hanging edge. */
function addAwnings(collector: SurfaceCollector, frame: WallFrame, random: SeededRandom): void {
  const { shareOfShops, outMetres, bottomHeightMetres, dropMetres, valanceMetres, stripes, colourPairs } = details.awning;
  const bayCount = Math.max(1, baysAcross(frame.length));
  const bayLength = frame.length / bayCount;
  const upwards = new THREE.Vector3(0, 1, 0);
  for (let bay = 0; bay < bayCount; bay++) {
    if (random.next() >= shareOfShops) continue;
    const pair = pickFrom(random, colourPairs).map(colourOf);
    const stripeWidth = (bayLength - 0.1) / stripes;
    for (let stripe = 0; stripe < stripes; stripe++) {
      const left = bay * bayLength + 0.05 + stripe * stripeWidth;
      const right = left + stripeWidth;
      const colour = pair[stripe % 2];
      const { spotAt } = frame;
      collector.addPiece([spotAt(left, 0, bottomHeightMetres + dropMetres), spotAt(right, 0, bottomHeightMetres + dropMetres), spotAt(right, -outMetres, bottomHeightMetres), spotAt(left, -outMetres, bottomHeightMetres)], upwards, colour);
      collector.addPiece([spotAt(left, -outMetres, bottomHeightMetres), spotAt(right, -outMetres, bottomHeightMetres), spotAt(right, -outMetres, bottomHeightMetres - valanceMetres), spotAt(left, -outMetres, bottomHeightMetres - valanceMetres)], frame.outward, colour);
    }
  }
}

/** Short concrete pillars at the front corners of a roof, their steel rods left bare for the next floor. */
function addRoofPillars(collector: SurfaceCollector, frame: WallFrame, building: Building, random: SeededRandom): void {
  const { shareOfBuildings, widthMetres, aboveParapetMetres, colour, rodsMetres, rodThicknessMetres, rodColour } = details.roofPillars;
  if (random.next() >= shareOfBuildings) return;
  const roof = heightAsDrawn(building);
  const top = roof + parapetTopAbove + aboveParapetMetres;
  for (const left of [0.05, frame.length - widthMetres - 0.05]) {
    addBlock(collector, frame, { along: [left, left + widthMetres], inward: [0.05, 0.05 + widthMetres], up: [roof, top] }, colourOf(colour), true);
    for (const [alongShare, inShare] of [[0.15, 0.15], [0.75, 0.15], [0.15, 0.75], [0.75, 0.75]]) {
      const rodLeft = left + widthMetres * alongShare;
      const rodFront = 0.05 + widthMetres * inShare;
      const rodTop = top + rodsMetres * random.between(0.6, 1);
      // Too thin to need six sides: two flat strips crossing each other look the same.
      const rod = colourOf(rodColour);
      const [rodRight, rodBack] = [rodLeft + rodThicknessMetres, rodFront + rodThicknessMetres];
      collector.addPiece([frame.spotAt(rodLeft, rodFront, top), frame.spotAt(rodRight, rodBack, top), frame.spotAt(rodRight, rodBack, rodTop), frame.spotAt(rodLeft, rodFront, rodTop)], frame.outward, rod);
      collector.addPiece([frame.spotAt(rodLeft, rodBack, top), frame.spotAt(rodRight, rodFront, top), frame.spotAt(rodRight, rodFront, rodTop), frame.spotAt(rodLeft, rodBack, rodTop)], frame.outward, rod);
    }
  }
}

/** A satellite TV dish on the parapet. They all look at the same satellite, so they all point one way. */
function addTvDish(collector: SurfaceCollector, frame: WallFrame, building: Building, random: SeededRandom): void {
  const { shareOfBuildings, radiusMetres, poleMetres, pointsToDegrees, tiltUpDegrees, colour } = details.tvDish;
  if (random.next() >= shareOfBuildings) return;
  const dishColour = colourOf(colour);
  const along = random.between(0.2, 0.8) * frame.length;
  const parapetTop = heightAsDrawn(building) + parapetTopAbove;
  addBlock(collector, frame, { along: [along - 0.03, along + 0.03], inward: [0.02, 0.08], up: [parapetTop, parapetTop + poleMetres] }, dishColour, true);

  const level = directionOfHeading(pointsToDegrees);
  const tilt = THREE.MathUtils.degToRad(tiltUpDegrees);
  const facing = new THREE.Vector3(level.x * Math.cos(tilt), Math.sin(tilt), level.z * Math.cos(tilt));
  const sideways = new THREE.Vector3(-level.z, 0, level.x);
  const upTheDish = new THREE.Vector3().crossVectors(sideways, facing);
  const middle = frame.spotAt(along, 0.05, parapetTop + poleMetres);
  const rim = middle.clone().addScaledVector(facing, radiusMetres * 0.3);
  const SIDES = 8;
  const rimAt = (side: number) => {
    const angle = (side / SIDES) * Math.PI * 2;
    return rim.clone().addScaledVector(sideways, Math.cos(angle) * radiusMetres).addScaledVector(upTheDish, Math.sin(angle) * radiusMetres);
  };
  for (let side = 0; side < SIDES; side++) collector.addTriangle([middle, rimAt(side), rimAt(side + 1)], [[0, 0], [0, 0], [0, 0]], facing, dishColour);
}

/** Everything above for a chunk's buildings, as one mesh. Only the road-facing wall gets any: nobody sees the others close up. */
export function buildCloseUpDetailsMesh(buildings: Building[], groundHeightAt: GroundHeight): THREE.Mesh | null {
  const base = { metres: 0, heightTimes: 1 };
  const collector = new SurfaceCollector(base);
  for (const building of buildings) {
    if (building.frontEdge === null) continue;
    const corners = cornersOf(building.footprint);
    const frame = frontWallFrame(corners, building.frontEdge);
    if (!frame || baysAcross(frame.length) === 0) continue;
    base.metres = buildingBaseHeight(building, groundHeightAt);
    base.heightTimes = heightTimesOf(building);
    // Seeded by building, so a house looks the same on every visit.
    const random = new SeededRandom(`close-up:${building.id}`);
    if (building.balconies && building.balconyRailing === 'block-wall') addBalconyRails(collector, corners, frame, building);
    // Fresh paint would look wrong on a front whose plaster is falling off.
    if (!building.wornShare) addTrim(collector, frame, building, random);
    addWindowDetails(collector, frame, building, random);
    addDrainPipe(collector, frame, building, random);
    if (building.shopFront) addAwnings(collector, frame, random);
    addRoofPillars(collector, frame, building, random);
    addTvDish(collector, frame, building, random);
  }
  const mesh = collector.toMesh(plainMaterial);
  return mesh && drawJoinedOnlyNear(mesh, sceneSettings.smallThings.houseDetailsWithinMetres);
}
