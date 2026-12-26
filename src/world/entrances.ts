// The way from the street up to a house: steps, a cement ramp, or a raised strip along the front with a few steps.
// The map builder decides how high a house stands and which of these it has (chunk file → buildings); the sizes are in
// data/config/building-styles.json → entrances. Worked out once here, for the drawing and for the feet that walk on it.

import { buildingStyles } from '../config/worldConfig';
import type { Building } from '../schema/mapOutputSchemas';
import { baysAcross, cornersOf, frontWallFrame, type WallFrame } from './surfaceCollector';

const { entrances: style, bayWidthMetres, homeGroundFloor, shopGroundFloor, floorHeightMetres } = buildingStyles;

/** One solid piece in front of a house, measured along its front wall and out from it. */
export interface EntranceBlock {
  along: [number, number];
  /** From the wall outwards. */
  out: [number, number];
  /** Its top above the street. */
  topMetres: number;
  /** A ramp: its top slopes down to the street at its outer edge. */
  isRamp: boolean;
}

/** How high the doors and shutters of a house begin above its own floor, as they are painted on the wall. */
export const sillMetresOf = (building: Building): number =>
  ((building.shopFront ? shopGroundFloor.step.heightMetres : homeGroundFloor.door.bottomMetres) * (building.floorHeightMetres ?? floorHeightMetres)) / floorHeightMetres;

/** A flight of steps, the highest one against the wall (or against a terrace that ends `startOut` metres from it). The last riser is the door sill itself. */
function flightOf(along: [number, number], startOut: number, riseMetres: number, roomMetres: number): EntranceBlock[] {
  const { treadMetres, highestStepMetres } = style;
  const stepsWanted = Math.ceil(riseMetres / highestStepMetres) - 1;
  const stepCount = Math.min(stepsWanted, Math.floor(roomMetres / treadMetres.min + 0.001));
  if (stepCount < 1) return [];
  const tread = Math.min(treadMetres.max, roomMetres / stepCount);
  return Array.from({ length: stepCount }, (_, step) => ({
    along,
    out: [startOut + step * tread, startOut + (step + 1) * tread],
    topMetres: riseMetres * (1 - (step + 1) / (stepCount + 1)),
    isRamp: false,
  }));
}

/** A cement slope; null when there is no room for one that anybody could push a scooter up. */
function rampOf(along: [number, number], riseMetres: number, roomMetres: number): EntranceBlock | null {
  const lengthMetres = Math.min(roomMetres, (riseMetres / style.steepestRampRisePerMetre) * 1.6);
  return riseMetres / lengthMetres > style.steepestRampRisePerMetre ? null : { along, out: [0, lengthMetres], topMetres: riseMetres, isRamp: true };
}

/** Where along the front the doors, gates or shops are. */
function waysIn(building: Building, frame: WallFrame, firstGroundBay: number): Array<{ along: [number, number]; isGate: boolean }> {
  const bayCount = Math.max(1, baysAcross(frame.length));
  const stretch = frame.length / (bayCount * bayWidthMetres);
  const { bays, door, gate } = homeGroundFloor;
  return Array.from({ length: bayCount }, (_, bay) => bay).flatMap((bay) => {
    const at = (inBay: number) => Math.max(0, Math.min(frame.length, (bay * bayWidthMetres + inBay) * stretch));
    if (building.shopFront) return [{ along: [at(shopGroundFloor.shutter.sideGapMetres), at(bayWidthMetres - shopGroundFloor.shutter.sideGapMetres)] as [number, number], isGate: false }];
    const kind = bays[(firstGroundBay + bay) % bays.length];
    if (kind === 'window') return [];
    const box = kind === 'gate' ? gate : door;
    return [{ along: [at(box.leftMetres - style.besideDoorMetres), at(box.leftMetres + box.widthMetres + style.besideDoorMetres)] as [number, number], isGate: kind === 'gate' }];
  });
}

/** Everything in front of one house. Empty when it is level with the street or there is no room. */
export function entranceBlocksOf(building: Building, frame: WallFrame, firstGroundBay: number): EntranceBlock[] {
  const { entrance, floorAboveStreetMetres, entranceRoomMetres: room = 0 } = building;
  if (!entrance || floorAboveStreetMetres === undefined || room <= 0) return [];
  const rise = floorAboveStreetMetres + sillMetresOf(building);
  const ways = waysIn(building, frame, firstGroundBay);
  const wholeFront: [number, number] = [0.05, frame.length - 0.05];
  const stepsAtEveryWayIn = () => ways.flatMap((way) => flightOf(way.along, 0, rise, room));

  if (entrance === 'terrace') {
    const { terraceDepthMetres, terraceStepsWidthMetres, treadMetres, highestStepMetres } = style;
    const stepsRoom = Math.max(0, Math.ceil(rise / highestStepMetres) - 1) * treadMetres.min;
    const depth = Math.min(terraceDepthMetres.max, room - stepsRoom);
    if (depth >= terraceDepthMetres.min) {
      const halfWidth = Math.min(terraceStepsWidthMetres, frame.length * 0.8) / 2;
      const middle = (ways[0].along[0] + ways[0].along[1]) / 2;
      const stepsMiddle = Math.max(halfWidth, Math.min(frame.length - halfWidth, building.shopFront ? frame.length / 2 : middle));
      return [{ along: wholeFront, out: [0, depth], topMetres: rise - 0.03, isRamp: false }, ...flightOf([stepsMiddle - halfWidth, stepsMiddle + halfWidth], depth, rise, room - depth)];
    }
  }
  if (building.shopFront) {
    const rampWidth = Math.min(style.rampWidthMetres * (entrance === 'ramp' ? 2 : 1), frame.length * 0.6);
    const ramp = entrance === 'ramp' || entrance === 'steps-and-ramp' ? rampOf([frame.length - rampWidth - 0.05, frame.length - 0.05], rise, room) : null;
    if (ramp) return [ramp, ...flightOf([0.05, frame.length - rampWidth - 0.1], 0, rise, room)];
    return entrance === 'steps-per-shop' ? stepsAtEveryWayIn() : flightOf(wholeFront, 0, rise, room);
  }
  if (entrance !== 'ramp') return stepsAtEveryWayIn();
  // Only a gate needs a slope to wheel a scooter up; a gate is painted down to the floor, so it rises less than a door.
  return ways.flatMap((way) => {
    const ramp = rampOf(way.along, way.isGate ? Math.max(0.05, floorAboveStreetMetres + homeGroundFloor.gate.bottomMetres) : rise, room);
    return ramp ? [ramp] : flightOf(way.along, 0, rise, room);
  });
}

/** The same blocks for feet and wheels: every one flat, a ramp cut into slices. Along and out are from the front wall. */
export function flatBlocksOf(blocks: EntranceBlock[]): Array<Omit<EntranceBlock, 'isRamp'>> {
  return blocks.flatMap(({ along, out, topMetres, isRamp }) => {
    if (!isRamp) return [{ along, out, topMetres }];
    const slice = (out[1] - out[0]) / style.rampSlices;
    return Array.from({ length: style.rampSlices }, (_, number) => ({
      along,
      out: [out[0] + number * slice, out[0] + (number + 1) * slice] as [number, number],
      topMetres: topMetres * (1 - (number + 0.5) / style.rampSlices),
    }));
  });
}

/** A house's front wall; null for a house without one, or whose front nobody can see. */
export function openFrontOf(building: Building): WallFrame | null {
  if (building.frontEdge === null || building.hiddenWalls.includes(building.frontEdge)) return null;
  const corners = cornersOf(building.footprint);
  return corners.length < 3 ? null : frontWallFrame(corners, building.frontEdge);
}
