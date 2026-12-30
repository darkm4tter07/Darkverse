// Turns the small files of the city round the detailed map (public/outer/) into the same map data the detailed map has,
// so that the rest of the game need not know which of the two it draws. What the files leave out about a house is picked
// by the rules the map builder uses, always the same for the same house.

import { generationRules, streetStyles } from '../config/worldConfig';
import type { Building, ChunkData, ParkedVehicle, RoadPiece } from '../schema/mapOutputSchemas';
import type { OuterChunk, OuterTile } from '../schema/outerSchemas';
import { centreOf, pointsFromFlat } from './geometry';
import { treesOfChunk } from './groundCover';
import { pickLooks, pickRooftopAndBalconies, pickWaterTank } from './houseLooks';
import { cornerOfTile, toMetres, unpackLine } from './outerPlaces';
import type { WorldPoint } from './projection';
import { groupsOf } from './roadDetails';
import { SeededRandom } from './seededRandom';
import { directionOfHeading } from './viewAngles';

const { outerArea: rules, poles: poleRules } = generationRules;
const { busStops } = rules.roadside;

/** A house as the file has it: the colours come from here for the near and the far picture of it, or it would change colour as one gets closer. */
export function unpackHouse(house: number[], corner: WorldPoint) {
  const [floors, frontEdge, hasShop] = house;
  const footprint = unpackLine(house, corner, 3);
  const outline = pointsFromFlat(footprint);
  const random = new SeededRandom(`house:${footprint[0].toFixed(1)}:${footprint[1].toFixed(1)}`);
  const { wallColour, wallFinish, roofColour } = pickLooks(random, outline, rules.wallColours);
  return { floors, frontEdge: frontEdge < 0 ? null : frontEdge, hasShop: hasShop === 1, footprint, outline, random, wallColour, wallFinish, roofColour };
}

function buildingOf(packed: number[], corner: WorldPoint, id: string): Building {
  const { floors, frontEdge, hasShop, footprint, outline, random, wallColour, wallFinish, roofColour } = unpackHouse(packed, corner);
  return {
    id,
    source: 'satellite',
    footprint,
    floors,
    wallColour,
    wallFinish,
    roofColour,
    shopFront: hasShop,
    waterTank: pickWaterTank(random, centreOf(outline)),
    ...pickRooftopAndBalconies(random, outline, frontEdge, floors, rules.balconyShare),
    sideFrontEdge: null,
    balconyRailing: 'bars',
    builtOutFromFloor: null,
    corridorWalls: [],
    hiddenWalls: [],
    bareBrickSides: false,
    floorsSource: 'guessed',
    looksSource: 'guessed',
    useSource: 'guessed',
  };
}

export function emptyChunk(key: string): ChunkData {
  return {
    key,
    roads: [],
    buildings: [],
    trees: [],
    poles: [],
    wires: [],
    parkedVehicles: [],
    sheds: [],
    roadDetails: { speedBreakers: [], manholes: [], potholes: [], patches: {}, dividers: [], drains: [], lowKerbs: [], pavements: [] },
    rampWalls: [],
    fences: {},
    streetMess: {},
    roadsideThings: [],
    signs: [],
    stillPeople: [],
  };
}

/** Flat [x, z, height, ...] in decimetres from the tile's corner → world metres. */
function unpackHeights(packed: number[], corner: WorldPoint): number[] {
  return packed.map((decimetres, index) => toMetres(decimetres) + (index % 3 === 0 ? corner.x : index % 3 === 1 ? corner.z : 0));
}

/** Flat [x, z, heading, sizes..., ...] lists, `numbersEach` for each piece: decimetres from the tile's corner → world metres, the heading as it is. */
function unpackPieces(packed: number[], numbersEach: number, corner: WorldPoint): number[] {
  const HEADING = 2;
  return packed.map((number, index) => {
    const place = index % numbersEach;
    return place === HEADING ? number : toMetres(number) + (place === 0 ? corner.x : place === 1 ? corner.z : 0);
  });
}

/** Bushes on the wider kerbs, always the same on the same one. Flat [x, z, size, turn, ...] lists by kind, as the litter of the detailed map. */
function bushesOn(kerbs: number[]): ChunkData['streetMess'] {
  const { onKerbsFromMetres, share, everyMetres, sizeMetres, kinds } = rules.roadside.dividers.plants;
  const bushes: ChunkData['streetMess'] = {};
  for (const [x, z, headingDegrees, lengthMetres, widthMetres] of groupsOf(kerbs, 5)) {
    const random = new SeededRandom(`bushes:${x.toFixed(1)}:${z.toFixed(1)}`);
    if (widthMetres < onKerbsFromMetres || random.next() >= share) continue;
    const along = directionOfHeading(headingDegrees);
    for (let metres = -lengthMetres / 2 + random.between(0, everyMetres.min); metres < lengthMetres / 2; metres += random.between(everyMetres.min, everyMetres.max)) {
      const size = Math.min(widthMetres, random.between(sizeMetres.min, sizeMetres.max));
      (bushes[random.pick(kinds)] ??= []).push(x + along.x * metres, z + along.z * metres, size, Math.round(random.between(0, 360)));
    }
  }
  return bushes;
}

/** Cables along the poles of one road, but not across a gap where a pole is missing. */
function wiresBetween(poles: number[]): number[] {
  const wires: number[] = [];
  for (let pole = 3; pole < poles.length; pole += 3) {
    const [fromX, fromZ, fromHeight, toX, toZ, toHeight] = poles.slice(pole - 3, pole + 3);
    if (Math.hypot(toX - fromX, toZ - fromZ) > poleRules.spacingMetres.max) continue;
    for (let cable = 0; cable < poleRules.cablesBetweenPoles.min; cable++) {
      const height = Math.min(fromHeight, toHeight) - rules.cablesBelowPoleTopMetres - cable * streetStyles.wires.cableSpacingMetres;
      wires.push(fromX, height, fromZ, toX, height, toZ);
    }
  }
  return wires;
}

/** Over the front edge of the shelter's roof, facing the road on its right. */
function boardOfBusStop({ x, z, headingDegrees }: ChunkData['roadsideThings'][number]): ChunkData['signs'][number] {
  const towardsRoad = directionOfHeading(headingDegrees + 90);
  return { ...busStops.board, x: x + towardsRoad.x * busStops.boardOutMetres, z: z + towardsRoad.z * busStops.boardOutMetres, headingDegrees: (headingDegrees + 90) % 360 };
}

/** A number of its own for every road, only used to slide the picture of wear along it. */
const numberOfRoad = (points: number[]) => Math.abs(Math.round(points[0] * 7 + points[1] * 13));

export function unpackRoads(packed: OuterChunk['roads'], tile: OuterTile, corner: WorldPoint): RoadPiece[] {
  return packed.map(({ kind, width, isRaised, name, lanes, line }) => {
    const points = unpackLine(line, corner);
    return { osmWayId: numberOfRoad(points), kind, widthMetres: toMetres(width), widthSource: 'rule', points, ...(isRaised ? { isFlyover: true as const } : {}), ...(name === undefined ? {} : { name: tile.roadNames[name] }), ...(lanes ? { lanes } : {}) };
  });
}

/** `cover`: what grows on the squares of the whole tile (groundCover.ts). */
export function unpackChunk(packed: OuterChunk, tile: OuterTile, cover: Uint8Array): ChunkData {
  const corner = cornerOfTile(tile.key);
  const empty = emptyChunk(packed.key);
  const parkedVehicles: ParkedVehicle[] = [];
  for (let index = 0; index < packed.parked.length; index += 5) {
    const [x, z, headingDegrees, type, colour] = packed.parked.slice(index, index + 5);
    parkedVehicles.push({
      id: `outer-parked-${packed.key}-${index / 5}`,
      type: tile.vehicleTypes[type],
      x: corner.x + toMetres(x),
      z: corner.z + toMetres(z),
      headingDegrees,
      colour: tile.colours[colour],
    });
  }
  const kerbs = unpackPieces(packed.kerbs, 5, corner);
  const roadsideThings = Array.from({ length: packed.things.length / 4 }, (_, index) => {
    const [kind, x, z, headingDegrees] = packed.things.slice(index * 4, index * 4 + 4);
    return { kind: tile.thingKinds[kind], x: corner.x + toMetres(x), z: corner.z + toMetres(z), headingDegrees };
  });
  const poles = packed.poles.map((alongRoad) => unpackHeights(alongRoad, corner));
  return {
    ...empty,
    roads: unpackRoads(packed.roads, tile, corner),
    buildings: packed.houses.map((house, index) => buildingOf(house, corner, `outer-${packed.key}-${index}`)),
    trees: treesOfChunk(cover, packed.key),
    poles: poles.flat(),
    wires: poles.flatMap(wiresBetween),
    rampWalls: unpackPieces(packed.rampWalls, 4, corner),
    parkedVehicles,
    roadDetails: { ...empty.roadDetails, lowKerbs: kerbs, speedBreakers: unpackPieces(packed.speedBreakers, 4, corner).flatMap((number, index) => (index % 4 === 3 ? [number, 1] : [number])) },
    streetMess: bushesOn(kerbs),
    roadsideThings,
    signs: packed.boards.map(({ lines, at: [x, z, headingDegrees] }) => ({ lines, x: corner.x + toMetres(x), z: corner.z + toMetres(z), headingDegrees, ...rules.roadside.directionBoards.board })).concat(roadsideThings.filter(({ kind }) => kind === busStops.kind).map(boardOfBusStop)),
  };
}

/** A square with nothing on it but what grows there. */
export const emptyOuterChunk = (key: string): OuterChunk => ({ key, houses: [], detailedHouses: [], roads: [], rampWalls: [], poles: [], parked: [], kerbs: [], speedBreakers: [], things: [], boards: [] });

/** Where the border of the detailed map runs through a square, both maps have a part of it. */
export function joinChunks(detailed: ChunkData, outer: ChunkData): ChunkData {
  return {
    ...detailed,
    roads: [...detailed.roads, ...outer.roads],
    buildings: [...detailed.buildings, ...outer.buildings],
    trees: [...detailed.trees, ...outer.trees],
    rampWalls: [...detailed.rampWalls, ...outer.rampWalls],
    poles: [...detailed.poles, ...outer.poles],
    wires: [...detailed.wires, ...outer.wires],
    parkedVehicles: [...detailed.parkedVehicles, ...outer.parkedVehicles],
    roadDetails: {
      ...detailed.roadDetails,
      lowKerbs: [...detailed.roadDetails.lowKerbs, ...outer.roadDetails.lowKerbs],
      speedBreakers: [...detailed.roadDetails.speedBreakers, ...outer.roadDetails.speedBreakers],
    },
    streetMess: Object.fromEntries([...new Set([...Object.keys(detailed.streetMess), ...Object.keys(outer.streetMess)])].map((kind) => [kind, [...(detailed.streetMess[kind] ?? []), ...(outer.streetMess[kind] ?? [])]])),
    roadsideThings: [...detailed.roadsideThings, ...outer.roadsideThings],
    signs: [...detailed.signs, ...outer.signs],
  };
}
