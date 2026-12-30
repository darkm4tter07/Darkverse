// How high the ground stands, measured from street level where the player starts (0). The land has its
// hills and slopes, the canals and rivers are cut into it, on top of it stand the banks under the raised
// roads, and over it run the flyovers. One place answers "how high is the ground here?", for the map
// builder, the map checker and the game alike, so that the road, the houses beside it and
// whoever walks on it all agree.

import { streetStyles } from '../config/worldConfig';
import type { Flyover, RaisedRoad } from '../schema/mapOutputSchemas';
import { easeInOut, squareAt, squaresIn } from './geometry';
import type { HeightNet } from './heightNet';
import type { Bounds } from './mapBounds';
import { directionOfHeading } from './viewAngles';
import type { WaterAt, Waterways } from './waterways';

/**
 * How high the ground is at a spot. Under a flyover there are two answers, the ground and the road above it:
 * `standingAt`, the height of whoever asks, decides. Left out = the ground.
 */
export type GroundHeight = (x: number, z: number, standingAt?: number) => number;

/** What a flat surface needs to know to lie on the ground: its height and slope, and how small to cut the pieces near a spot. */
export interface GroundToFollow {
  heightAt: GroundHeight;
  slopeAt(x: number, z: number): { risePerMetreEast: number; risePerMetreSouth: number };
  longestPieceNear(x: number, z: number, radiusMetres: number): number;
}

/** One straight piece of a raised road's centre line, with the road's height at both ends. */
interface Stretch {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  startHeight: number;
  endHeight: number;
}

/** A raised road with the bank under it: its stretches, and the box that holds every spot the bank reaches. */
interface Bank {
  stretches: Stretch[];
  flatHalfWidthMetres: number;
  slopeWidthMetres: number;
  reachMetres: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** How sloping ground tips something lying on it: its nose up or down, and one side higher than the other. Both 0 on flat ground. */
export interface GroundTilt {
  noseUpRadians: number;
  rightSideUpRadians: number;
}

/**
 * How the ground tips a vehicle standing at a spot and facing `headingDegrees` (compass: 0 = north = -z).
 * Measured between where its two ends and its two sides touch the ground, so a long vehicle
 * rides over the start of a ramp gradually, as a real one does.
 */
export function groundTiltUnder(groundHeightAt: GroundHeight, x: number, z: number, headingDegrees: number, lengthMetres: number, widthMetres: number): GroundTilt {
  const forward = directionOfHeading(headingDegrees);
  const right = { x: -forward.z, z: forward.x };
  const middleMetres = groundHeightAt(x, z);
  const heightOut = (direction: { x: number; z: number }, metres: number) => {
    const heightMetres = groundHeightAt(x + direction.x * metres, z + direction.z * metres);
    // Over the edge of a flyover there is nothing to rest on: the vehicle stays level instead of lying on its side.
    return Math.abs(heightMetres - middleMetres) > EDGE_DROP_METRES ? middleMetres : heightMetres;
  };
  return {
    noseUpRadians: Math.atan2(heightOut(forward, lengthMetres / 2) - heightOut(forward, -lengthMetres / 2), lengthMetres),
    rightSideUpRadians: Math.atan2(heightOut(right, widthMetres / 2) - heightOut(right, -widthMetres / 2), widthMetres),
  };
}

// The slope at a spot is measured between two points this far to either side of it: small enough
// to follow a bank's curve, big enough not to drown in rounding. Not a game decision.
const SLOPE_PROBE_METRES = 0.25;

// A road overhead counts as underfoot only if whoever asks stands no lower than this below it. More than a
// fast vehicle climbs on a ramp in one frame, far less than the height of a flyover. Not a game decision.
export const STEPS_UP_AT_MOST_METRES = 0.8;

// Flyovers are far apart, so they are looked up in squares this many times as wide as those of the banks. Not a game decision.
const DECK_SQUARE_TIMES = 8;

// More than any bank rises under half a vehicle, less than the lowest deck with an open side. Not a game decision.
const EDGE_DROP_METRES = 1.5;

function slopeOf(heightAt: GroundHeight, x: number, z: number): { risePerMetreEast: number; risePerMetreSouth: number } {
  return {
    risePerMetreEast: (heightAt(x + SLOPE_PROBE_METRES, z) - heightAt(x - SLOPE_PROBE_METRES, z)) / (SLOPE_PROBE_METRES * 2),
    risePerMetreSouth: (heightAt(x, z + SLOPE_PROBE_METRES) - heightAt(x, z - SLOPE_PROBE_METRES)) / (SLOPE_PROBE_METRES * 2),
  };
}

/** A flyover's stretches, and the box that holds every spot on it. */
interface Deck extends Omit<Bank, 'flatHalfWidthMetres' | 'slopeWidthMetres' | 'reachMetres'> {
  halfWidthMetres: number;
}

/** A level floor or an even slope that one can stand on, inside or on top of a building. Heights are in the world, not above the land. */
export interface Floor {
  x: number;
  z: number;
  /** Level, one long: it slopes this way, from `startMetres` up or down to `endMetres`. */
  along: { x: number; z: number };
  halfLengthMetres: number;
  halfWidthMetres: number;
  startMetres: number;
  endMetres: number;
  isRound?: boolean;
}

function stretchesOf(centreLine: number[], heightsMetres: number[]): Stretch[] {
  const stretches: Stretch[] = [];
  for (let point = 0; point + 1 < centreLine.length / 2; point++) {
    stretches.push({
      startX: centreLine[point * 2],
      startZ: centreLine[point * 2 + 1],
      endX: centreLine[point * 2 + 2],
      endZ: centreLine[point * 2 + 3],
      startHeight: heightsMetres[point],
      endHeight: heightsMetres[point + 1],
    });
  }
  return stretches;
}

function boxAround(stretches: Stretch[], reachMetres: number): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const xs = stretches.flatMap((stretch) => [stretch.startX, stretch.endX]);
  const zs = stretches.flatMap((stretch) => [stretch.startZ, stretch.endZ]);
  return { minX: Math.min(...xs) - reachMetres, maxX: Math.max(...xs) + reachMetres, minZ: Math.min(...zs) - reachMetres, maxZ: Math.max(...zs) + reachMetres };
}

export class RaisedGround implements GroundToFollow {
  private readonly banks: Bank[];
  /** For each square of the map the banks that reach into it, each with only those of its stretches that do: a long gali has hundreds, and every corner of every road asks. */
  private readonly banksBySquare = new Map<number, Array<Bank & { wholeBank: Bank }>>();
  /** For each big square of the map the flyovers over it: the whole city has hundreds, and everybody up on one asks every frame. */
  private readonly decksBySquare = new Map<number, Deck[]>();
  /** For each square the floors of the buildings one can walk into; they come and go with the player (famousPlaces.ts). */
  private readonly floorsBySquare = new Map<number, Floor[]>();

  /** `drawing`: how closely surfaces follow the ground (street-styles.json → raisedGround); the map builder, which draws nothing, leaves it out. */
  constructor(
    private readonly net: HeightNet,
    raisedRoads: RaisedRoad[],
    /** Flyovers, and the decks of footbridges. */
    flyovers: Array<Pick<Flyover, 'centreLine' | 'heightsMetres' | 'halfWidthMetres'>>,
    private readonly drawing = { longestOnBanksMetres: Infinity, longestOnLandMetres: Infinity, shortestOnLandMetres: Infinity, longestOnWaterBanksMetres: Infinity, errorMetres: Infinity },
    private readonly waterways: Waterways | null = null,
  ) {
    this.banks = raisedRoads.map((road) => {
      const stretches = stretchesOf(road.centreLine, road.heightsMetres);
      const reachMetres = road.flatHalfWidthMetres + road.slopeWidthMetres;
      return { stretches, flatHalfWidthMetres: road.flatHalfWidthMetres, slopeWidthMetres: road.slopeWidthMetres, reachMetres, ...boxAround(stretches, reachMetres) };
    });
    for (const bank of this.banks) {
      for (const stretch of bank.stretches) {
        const [minX, maxX] = [Math.min(stretch.startX, stretch.endX) - bank.reachMetres, Math.max(stretch.startX, stretch.endX) + bank.reachMetres];
        const [minZ, maxZ] = [Math.min(stretch.startZ, stretch.endZ) - bank.reachMetres, Math.max(stretch.startZ, stretch.endZ) + bank.reachMetres];
        for (const square of squaresIn(minX, maxX, minZ, maxZ)) {
          if (!this.banksBySquare.has(square)) this.banksBySquare.set(square, []);
          const banksHere = this.banksBySquare.get(square)!;
          // All stretches of one bank come one after the other, so it can only be the last.
          let partHere = banksHere.at(-1);
          if (partHere?.wholeBank !== bank) banksHere.push((partHere = { ...bank, stretches: [], wholeBank: bank }));
          partHere.stretches.push(stretch);
        }
      }
    }
    this.addDecks(flyovers);
  }

  /** Flyovers of a part of the city that has just been read; the land under them must be known. */
  addDecks(flyovers: Array<Pick<Flyover, 'centreLine' | 'heightsMetres' | 'halfWidthMetres'>>): void {
    for (const { centreLine, heightsMetres, halfWidthMetres } of flyovers) {
      // A deck runs straight from point to point, whatever the land and the water under it do in between.
      const stretches = stretchesOf(centreLine, heightsMetres.map((heightMetres, point) => this.dryLandAt(centreLine[point * 2], centreLine[point * 2 + 1]) + heightMetres));
      const deck = { stretches, halfWidthMetres, ...boxAround(stretches, halfWidthMetres) };
      for (const square of squaresIn(deck.minX / DECK_SQUARE_TIMES, deck.maxX / DECK_SQUARE_TIMES, deck.minZ / DECK_SQUARE_TIMES, deck.maxZ / DECK_SQUARE_TIMES)) {
        this.decksBySquare.set(square, [...(this.decksBySquare.get(square) ?? []), deck]);
      }
    }
  }

  addFloors(floors: Floor[]): void {
    for (const floor of floors) for (const square of RaisedGround.squaresUnder(floor)) this.floorsBySquare.set(square, [...(this.floorsBySquare.get(square) ?? []), floor]);
  }

  removeFloors(floors: Floor[]): void {
    const gone = new Set(floors);
    for (const square of new Set(floors.flatMap((floor) => [...RaisedGround.squaresUnder(floor)]))) {
      const left = (this.floorsBySquare.get(square) ?? []).filter((floor) => !gone.has(floor));
      if (left.length > 0) this.floorsBySquare.set(square, left);
      else this.floorsBySquare.delete(square);
    }
  }

  private static squaresUnder({ x, z, along, halfLengthMetres, halfWidthMetres }: Floor): Generator<number> {
    const east = Math.abs(along.x) * halfLengthMetres + Math.abs(along.z) * halfWidthMetres;
    const south = Math.abs(along.z) * halfLengthMetres + Math.abs(along.x) * halfWidthMetres;
    return squaresIn(x - east, x + east, z - south, z + south);
  }

  /** The highest floor of a building at a spot that somebody standing at a height can step on, or null. */
  private floorAt(x: number, z: number, standingAt: number): number | null {
    let highestMetres: number | null = null;
    for (const floor of this.floorsBySquare.get(squareAt(x, z)) ?? []) {
      const alongMetres = (x - floor.x) * floor.along.x + (z - floor.z) * floor.along.z;
      const acrossMetres = (z - floor.z) * floor.along.x - (x - floor.x) * floor.along.z;
      if (Math.abs(alongMetres) > floor.halfLengthMetres || Math.abs(acrossMetres) > floor.halfWidthMetres) continue;
      if (floor.isRound && (alongMetres / floor.halfLengthMetres) ** 2 + (acrossMetres / floor.halfWidthMetres) ** 2 > 1) continue;
      const metres = floor.startMetres + (floor.endMetres - floor.startMetres) * (alongMetres / floor.halfLengthMetres / 2 + 0.5);
      if (metres <= standingAt + STEPS_UP_AT_MOST_METRES && (highestMetres === null || metres > highestMetres)) highestMetres = metres;
    }
    return highestMetres;
  }

  /** The boxes that hold all the raised ground: outside them there is only the slope of the land. */
  get boxes(): ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }> {
    return this.banks;
  }

  /** Calls `visit` for every stretch of `bank` with how far the spot is from it and the road's height at the nearest point. */
  private static forEachStretchNear(bank: { stretches: Stretch[] }, x: number, z: number, visit: (distanceMetres: number, roadHeightMetres: number) => void): void {
    for (const stretch of bank.stretches) {
      const alongX = stretch.endX - stretch.startX;
      const alongZ = stretch.endZ - stretch.startZ;
      const lengthSquared = alongX * alongX + alongZ * alongZ;
      const share = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - stretch.startX) * alongX + (z - stretch.startZ) * alongZ) / lengthSquared));
      const nearestX = stretch.startX + alongX * share;
      const nearestZ = stretch.startZ + alongZ * share;
      visit(Math.hypot(x - nearestX, z - nearestZ), stretch.startHeight + (stretch.endHeight - stretch.startHeight) * share);
    }
  }

  /** The land as if no canal were cut into it: what the heights of flyovers and bridges are measured from. */
  dryLandAt = (x: number, z: number): number => this.net.at(x, z);

  /** The ground as if no canal were cut into it: the land and the banks of the raised roads. */
  dryGroundAt = (x: number, z: number): number => this.dryLandAt(x, z) + this.bankHeightAt(x, z);

  /** The land alone, with the canals and rivers in it, but without banks or flyovers. */
  private landHeightAt = (x: number, z: number): number => {
    const dryLandMetres = this.dryLandAt(x, z);
    return this.waterways?.at(x, z, dryLandMetres)?.bedMetres ?? dryLandMetres;
  };

  /** The water a spot is in, or null on dry land. */
  waterAt(x: number, z: number): WaterAt | null {
    return this.waterways?.at(x, z, this.dryLandAt(x, z)) ?? null;
  }

  /** How high the ground is at a spot: the slope of the land, a bank on top of it, or the flyover the asker is standing on. */
  heightAt: GroundHeight = (x, z, standingAt) => {
    const bareGroundMetres = this.landHeightAt(x, z) + this.bankHeightAt(x, z);
    if (standingAt === undefined) return bareGroundMetres;
    const groundMetres = Math.max(bareGroundMetres, this.floorAt(x, z, standingAt) ?? -Infinity);
    const decksInReach: Array<{ metres: number; shareOfWidth: number }> = [];
    for (const deck of this.decksBySquare.get(squareAt(x / DECK_SQUARE_TIMES, z / DECK_SQUARE_TIMES)) ?? []) {
      if (x < deck.minX || x > deck.maxX || z < deck.minZ || z > deck.maxZ) continue;
      let nearestMetres = deck.halfWidthMetres;
      let deckMetres = Infinity;
      RaisedGround.forEachStretchNear(deck, x, z, (distanceMetres, roadHeightMetres) => {
        if (distanceMetres > nearestMetres) return;
        nearestMetres = distanceMetres;
        deckMetres = roadHeightMetres;
      });
      if (Number.isFinite(deckMetres) && deckMetres <= standingAt + STEPS_UP_AT_MOST_METRES) decksInReach.push({ metres: deckMetres, shareOfWidth: nearestMetres / deck.halfWidthMetres });
    }
    if (decksInReach.length === 0) return groundMetres;
    // The highest one holds the asker up. Where a ramp joins it at about the same height, it is the one whose middle is nearer.
    const highestMetres = Math.max(...decksInReach.map((deck) => deck.metres));
    const joinedThere = decksInReach.filter((deck) => deck.metres > highestMetres - STEPS_UP_AT_MOST_METRES);
    const underfoot = joinedThere.reduce((nearest, deck) => (deck.shareOfWidth < nearest.shareOfWidth ? deck : nearest));
    return Math.max(groundMetres, underfoot.metres);
  };

  /** Whether what carries somebody standing at a height is a deck, and one so high that walls run along it: then nothing on the ground is in their way. */
  isUpOnDeck({ x, y, z }: { x: number; y: number; z: number }): boolean {
    return this.heightAt(x, z, y) - this.heightAt(x, z) > streetStyles.flyovers.parapet.heightMetres;
  }

  /** How high a bank lifts the ground at a spot: the road's own height on its flat top, less down its slope, 0 everywhere else. */
  bankHeightAt = (x: number, z: number): number => {
    let heightMetres = 0;
    const banksHere = this.banksBySquare.get(squareAt(x, z));
    if (!banksHere) return 0;
    for (const bank of banksHere) {
      // Nearly every spot on the map is nowhere near a bank; this keeps asking cheap.
      if (x < bank.minX || x > bank.maxX || z < bank.minZ || z > bank.maxZ) continue;
      // The bank falls away from the nearest point of the road, at that point's height. Taking the highest
      // of all the stretches instead would let the high part of a ramp spill out sideways past its own foot.
      let nearestMetres = bank.reachMetres;
      let roadHeightThere = 0;
      RaisedGround.forEachStretchNear(bank, x, z, (distanceMetres, roadHeightMetres) => {
        if (distanceMetres >= nearestMetres) return;
        nearestMetres = distanceMetres;
        roadHeightThere = roadHeightMetres;
      });
      const shareDownTheSlope = (nearestMetres - bank.flatHalfWidthMetres) / bank.slopeWidthMetres;
      heightMetres = Math.max(heightMetres, roadHeightThere * (1 - easeInOut(shareDownTheSlope)));
    }
    return heightMetres;
  };

  /** How steeply the ground climbs at a spot, as rise per metre going east (+x) and going south (+z). */
  slopeAt(x: number, z: number): { risePerMetreEast: number; risePerMetreSouth: number } {
    return slopeOf(this.heightAt, x, z);
  }

  /** How long a flat piece within `radiusMetres` of a spot may be and still lie on the ground: short on a bank, longer on the gentle slope of the land. */
  longestPieceNear(x: number, z: number, radiusMetres: number): number {
    // So small a piece lies well anywhere: no need to look for banks, which every edge of every road would do.
    if (radiusMetres * 2 <= this.drawing.longestOnBanksMetres) return this.drawing.longestOnBanksMetres;
    return this.isBankNear(x, z, radiusMetres) ? this.drawing.longestOnBanksMetres : this.longestOnLandNear(x, z, radiusMetres);
  }

  private longestOnLandNear(x: number, z: number, radiusMetres: number): number {
    const { shortestOnLandMetres, longestOnLandMetres, errorMetres } = this.drawing;
    if (radiusMetres * 2 <= shortestOnLandMetres) return shortestOnLandMetres;
    return Math.max(shortestOnLandMetres, Math.min(longestOnLandMetres, this.net.longestPieceNear(x, z, radiusMetres, errorMetres)));
  }

  /** The land without the banks: what the big sheet of open ground follows (the banks are drawn on top of it). */
  readonly land: GroundToFollow = {
    heightAt: this.landHeightAt,
    slopeAt: (x, z) => slopeOf(this.landHeightAt, x, z),
    longestPieceNear: (x, z, radiusMetres) => {
      const { longestOnWaterBanksMetres } = this.drawing;
      if (radiusMetres * 2 <= longestOnWaterBanksMetres) return longestOnWaterBanksMetres;
      return this.waterways?.isBankNear(x, z, radiusMetres) ? longestOnWaterBanksMetres : this.longestOnLandNear(x, z, radiusMetres);
    },
  };

  hasOpenWaterIn(box: Bounds): boolean {
    return this.waterways?.hasOpenWaterIn(box) ?? false;
  }

  /** The top of the water, of a nala or of all other water, going on level under its banks. */
  waterSurface(isNala: boolean): GroundToFollow {
    const heightAt = (x: number, z: number) => this.waterways?.levelAt(x, z, isNala) ?? this.dryLandAt(x, z);
    return { heightAt, slopeAt: () => ({ risePerMetreEast: 0, risePerMetreSouth: 0 }), longestPieceNear: (x, z, radiusMetres) => this.longestOnLandNear(x, z, radiusMetres) };
  }

  private isBankNear(x: number, z: number, radiusMetres: number): boolean {
    for (const square of squaresIn(x - radiusMetres, x + radiusMetres, z - radiusMetres, z + radiusMetres)) {
      for (const bank of this.banksBySquare.get(square) ?? []) {
        const withinMetres = bank.reachMetres + radiusMetres;
        for (const stretch of bank.stretches) {
          // Nearly all of them are ruled out by this alone.
          if (stretch.startHeight <= 0 && stretch.endHeight <= 0) continue;
          if (x < Math.min(stretch.startX, stretch.endX) - withinMetres || x > Math.max(stretch.startX, stretch.endX) + withinMetres) continue;
          if (z < Math.min(stretch.startZ, stretch.endZ) - withinMetres || z > Math.max(stretch.startZ, stretch.endZ) + withinMetres) continue;
          let isNearTheBank = false;
          RaisedGround.forEachStretchNear({ stretches: [stretch] }, x, z, (distanceMetres, roadHeightMetres) => {
            isNearTheBank = roadHeightMetres > 0 && distanceMetres < withinMetres;
          });
          if (isNearTheBank) return true;
        }
      }
    }
    return false;
  }
}
