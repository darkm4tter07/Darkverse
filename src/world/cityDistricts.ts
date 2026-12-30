// What the game has to know of the city well before the player gets there: how the land lies, the water in it, the
// flyovers and the roads of the traffic. It comes in one file for each district (public/outer/district_….json), read while
// the player is still some way off, and stays: whoever has got a number for a road or a hill keeps it.

import { gameFileAddress } from '../config/gameFiles';
import { scene as sceneSettings } from '../config/worldConfig';
import { outerDistrictSchema, type OuterDistrict } from '../schema/outerSchemas';
import type { Bounds } from './mapBounds';
import { boxOfDistrict, districtKeysIn } from './outerPlaces';
import type { WorldPoint } from './projection';

const { districtsWithinMetres } = sceneSettings.outerCity;

export class CityDistricts {
  private readonly keys: Set<string>;
  private readonly asked = new Map<string, Promise<void>>();
  private readonly joined = new Set<string>();
  private readonly retryAt = new Map<string, number>();
  /** One after the other, or two of them would add their roads at once. */
  private lastJoin: Promise<void> = Promise.resolve();
  /** Puts a district into the world; may take several frames. */
  join: ((district: OuterDistrict) => Promise<void>) | null = null;

  constructor(districtKeys: string[]) {
    this.keys = new Set(districtKeys);
  }

  async read(key: string): Promise<OuterDistrict> {
    const response = await fetch(gameFileAddress(`outer/district_${key}.json`));
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    return outerDistrictSchema.parse(await response.json());
  }

  private keysIn(box: Bounds): string[] {
    return districtKeysIn(box).filter((key) => this.keys.has(key));
  }

  /** Those the detailed map lies in are put into the world by whoever starts the game. */
  async readFirst(box: Bounds): Promise<OuterDistrict[]> {
    const keys = this.keysIn(box);
    for (const key of keys) {
      this.asked.set(key, Promise.resolve());
      this.joined.add(key);
    }
    return Promise.all(keys.map((key) => this.read(key)));
  }

  private ask(key: string): Promise<void> {
    let answer = this.asked.get(key);
    if (!answer) {
      const reading = this.read(key);
      answer = this.lastJoin.then(async () => {
        await this.join!(await reading);
        this.joined.add(key);
      });
      this.lastJoin = answer.catch((error) => {
        console.error(`District ${key} failed to load`, error);
        this.asked.delete(key);
        this.retryAt.set(key, performance.now() + sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000);
      });
      // Its failure is told above; until its turn comes nobody else listens.
      reading.catch(() => {});
      this.asked.set(key, answer);
    }
    return answer;
  }

  /** Resolves once everything in a box is known. */
  async whenReady(box: Bounds): Promise<void> {
    await Promise.all(this.keysIn(box).map((key) => this.ask(key)));
  }

  isReady(box: Bounds): boolean {
    return this.keysIn(box).every((key) => this.joined.has(key));
  }

  /** Call every frame. */
  update(spot: WorldPoint): void {
    for (const key of this.keys) {
      if (this.asked.has(key) || (this.retryAt.get(key) ?? 0) > performance.now()) continue;
      const box = boxOfDistrict(key);
      const metresAway = Math.hypot(Math.max(box.minX - spot.x, 0, spot.x - box.maxX), Math.max(box.minZ - spot.z, 0, spot.z - box.maxZ));
      if (metresAway < districtsWithinMetres) this.ask(key).catch(() => {});
    }
  }
}

/** A box round a spot. */
export const boxRound = ({ x, z }: WorldPoint, metres: number): Bounds => ({ minX: x - metres, maxX: x + metres, minZ: z - metres, maxZ: z + metres });
