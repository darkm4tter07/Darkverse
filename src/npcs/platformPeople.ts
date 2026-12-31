// The people on the platforms of a railway station: some sit on the benches, some stand about, some walk up and down.
// Everybody has a spot worked out beforehand (world/railwayStationShape.ts); only those nearest to the player are there.
// Numbers: data/config/landmarks.json → railwayStations → people.

import * as THREE from 'three';
import { landmarks, npcSpawns, npcTypes } from '../config/worldConfig';
import { graphicsNow } from '../game/frameRateKeeper';
import { buildCharacterFigure, type CharacterFigure } from '../player/characterModel';
import { rectangle } from '../world/geometry';
import type { WorldPoint } from '../world/projection';
import type { WaitingSpot } from '../world/railwayStationShape';
import { SeededRandom } from '../world/seededRandom';
import { randomLooksOf } from './crowd';
import { shareOutAt } from './dayRhythm';

const { people: rules } = landmarks.railwayStations;
const { crowd: crowdRules, drawing: drawingRules } = npcSpawns;

interface Waiter {
  spot: WaitingSpot;
  figure: CharacterFigure;
  position: THREE.Vector3;
  headingDegrees: number;
  seconds: number;
  pace: number;
  stridePhase: number;
  strideMetres: number;
  /** Which end of their way they walk to. */
  isGoingBack: boolean;
  standsSeconds: number;
}

type Place = WorldPoint & { y: number };
const metresBetween = (one: WorldPoint, other: WorldPoint) => Math.hypot(one.x - other.x, one.z - other.z);
/** Who is on another floor is not in the way. Not a game decision. */
const SAME_FLOOR_METRES = 1.5;

export class PlatformPeople {
  private readonly waiters = new Map<WaitingSpot, Waiter>();
  private spots: WaitingSpot[] = [];
  private secondsToLook = 0;
  private wanted: WaitingSpot[] = [];

  constructor(private readonly scene: THREE.Scene) {}

  /** `spots`: those of the station the player is at, always the same list for the same one. */
  update(secondsPassed: number, spots: WaitingSpot[], player: Place, hourOfDay: number): void {
    this.secondsToLook -= secondsPassed;
    if (this.secondsToLook <= 0 || spots !== this.spots) {
      this.secondsToLook = rules.lookEverySeconds;
      this.spots = spots;
      const atMost = Math.round(Math.min(rules.atMost, graphicsNow().drawnAtMostPeople * rules.shareOfDrawnPeople));
      const share = shareOutAt(rules.shareByHour, hourOfDay);
      this.wanted = spots
        .filter(({ at, isThereBelowShare }) => isThereBelowShare < share && metresBetween(at, player) < rules.withinMetres)
        .sort((one, other) => metresBetween(one.at, player) - metresBetween(other.at, player))
        .slice(0, atMost);
      const stays = new Set(this.wanted);
      for (const [spot, { figure }] of this.waiters) {
        if (stays.has(spot)) continue;
        this.scene.remove(figure.group);
        this.waiters.delete(spot);
      }
    }
    // A few a frame: many at once would be a jerk.
    for (const spot of this.wanted.filter((wanted) => !this.waiters.has(wanted)).slice(0, drawingRules.newPeoplePerFrame)) this.waiters.set(spot, this.comeTo(spot));
    for (const waiter of this.waiters.values()) this.move(waiter, secondsPassed, player);
  }

  /** For the player to bump into. */
  outlines(near: Place): WorldPoint[][] {
    const REACH_METRES = 2;
    return [...this.waiters.values()]
      .filter(({ position }) => metresBetween(position, near) < REACH_METRES && Math.abs(position.y - near.y) < SAME_FLOOR_METRES)
      .map(({ position }) => rectangle(position, 0, crowdRules.bodyWidthMetres, crowdRules.bodyWidthMetres));
  }

  private comeTo(spot: WaitingSpot): Waiter {
    const random = new SeededRandom(`${npcSpawns.seed}:railway:${spot.at.x.toFixed(1)}:${spot.at.z.toFixed(1)}`);
    const typeId = random.pickWeighted(rules.types.map(({ value }) => value), rules.types.map(({ weight }) => weight));
    const { heightShare, names, walkMetresPerSecond } = npcTypes.types[typeId];
    const figure = buildCharacterFigure(randomLooksOf(typeId, names[0], `${npcSpawns.seed}:railway:${random.next()}`), heightShare);
    const position = spot.at.clone();
    if (spot.sits) {
      figure.setPose('resting');
      position.y += rules.seatMetres - figure.hipHeightMetres;
    }
    this.scene.add(figure.group);
    const waiter: Waiter = { spot, figure, position, headingDegrees: spot.headingDegrees, seconds: random.between(0, 60), pace: random.between(walkMetresPerSecond.min, walkMetresPerSecond.max), stridePhase: 0, strideMetres: crowdRules.strideMetres * heightShare, isGoingBack: false, standsSeconds: random.between(0, rules.standsSeconds.max) };
    figure.animate(0, 0, { seconds: waiter.seconds, isInCompany: false });
    this.draw(waiter);
    return waiter;
  }

  private move(waiter: Waiter, secondsPassed: number, player: Place): void {
    waiter.seconds += secondsPassed;
    const { spot, position, figure } = waiter;
    // Nothing of somebody who sits moves.
    if (spot.sits) return;
    const goal = spot.walksTo && (waiter.isGoingBack ? spot.at : spot.walksTo);
    const isInTheWay = Math.abs(player.y - position.y) < SAME_FLOOR_METRES && metresBetween(player, position) < rules.apartMetres;
    waiter.standsSeconds -= secondsPassed;
    let effort = 0;
    if (goal && waiter.standsSeconds <= 0 && !isInTheWay) {
      const leftMetres = metresBetween(position, goal);
      const goes = Math.min(leftMetres, waiter.pace * secondsPassed);
      if (leftMetres < 0.05) {
        waiter.isGoingBack = !waiter.isGoingBack;
        waiter.standsSeconds = rules.standsSeconds.min + (rules.standsSeconds.max - rules.standsSeconds.min) * ((waiter.seconds * 7.3) % 1);
      } else {
        position.lerp(goal, goes / leftMetres);
        waiter.stridePhase += (goes / waiter.strideMetres) * Math.PI;
        waiter.headingDegrees = spot.headingDegrees + (waiter.isGoingBack ? 180 : 0);
        effort = 1;
      }
    }
    figure.animate(waiter.stridePhase, effort, { seconds: waiter.seconds, isInCompany: false });
    this.draw(waiter);
  }

  private draw({ figure, position, headingDegrees }: Waiter): void {
    figure.group.position.copy(position);
    // A figure faces north as built; headings turn clockwise.
    figure.group.rotation.y = -THREE.MathUtils.degToRad(headingDegrees);
  }
}
