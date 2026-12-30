// The traffic signals' clock: which way into a junction has green, amber or red at a moment. The signals themselves
// come from the map (WalkingNetwork → signals), how long they last from data/config/traffic.json → signals.

import { traffic } from '../config/worldConfig';
import type { SignalApproach, SignalJunction } from '../schema/mapOutputSchemas';

const { signals: rules } = traffic;

export type SignalLight = 'red' | 'amber' | 'green';

export class SignalClock {
  private seconds = 0;
  /** By "from:to", so that a driver finds the signal at the end of a road at once. */
  private readonly byRoad = new Map<string, { junction: number; approach: SignalApproach }>();

  /** `junctions`: a list that more are added to as the player gets about the city. */
  constructor(readonly junctions: SignalJunction[]) {
    this.learnJunctions();
  }

  /** Call when there are more junctions in the list. */
  learnJunctions(): void {
    this.junctions.forEach(({ approaches }, junction) => {
      for (const approach of approaches) this.byRoad.set(`${approach.from}:${approach.to}`, { junction, approach });
    });
  }

  update(secondsPassed: number): void {
    this.seconds += secondsPassed;
  }

  /** What one phase of a junction shows. Where no road crosses, the other phase belongs to the people crossing on foot. */
  lightOf(junction: number, phase: SignalApproach['phase']): SignalLight {
    const { approaches } = this.junctions[junction];
    const greenOf = (which: number) => (approaches.some((approach) => approach.phase === which) ? rules.greenSeconds : rules.peopleCrossSeconds);
    const between = rules.amberSeconds + rules.allRedSeconds;
    const roundSeconds = greenOf(0) + greenOf(1) + between * 2;
    // Each junction starts at another point of its round, or the whole city would change at once.
    const inRound = (this.seconds + junction * rules.nextJunctionLaterSeconds) % roundSeconds;
    const sinceItsGreen = phase === 0 ? inRound : (inRound - greenOf(0) - between + roundSeconds) % roundSeconds;
    if (sinceItsGreen < greenOf(phase)) return 'green';
    return sinceItsGreen < greenOf(phase) + rules.amberSeconds ? 'amber' : 'red';
  }

  /** The signal at the end of a stretch of road driven this way, or null if there is none. */
  at(fromPoint: number, toPoint: number): { light: SignalLight; stopShortMetres: number } | null {
    const found = this.byRoad.get(`${fromPoint}:${toPoint}`);
    return found ? { light: this.lightOf(found.junction, found.approach.phase), stopShortMetres: found.approach.stopShortMetres } : null;
  }
}
