// What of the nala's walls and heaps is left where a bridge crosses it. The map builder knows no road there: the bridges
// belong to the city round the detailed map. A low bridge stands on earth, so nothing can stand under it, or it would
// stick out of the road and stop everybody on it.

import { generationRules } from '../config/worldConfig';
import type { MapManifest } from '../schema/mapOutputSchemas';
import type { RaisedGround } from './raisedGround';

type Nala = NonNullable<MapManifest['nala']>;

const { solidBelowMetres } = generationRules.flyovers;
// How closely a wall is looked along for a bridge. Not a game decision.
const LOOK_EVERY_METRES = 0.25;

export function withoutWhatIsUnderBridges(nala: Nala, ground: RaisedGround): Nala {
  const isUnderLowBridge = (x: number, z: number) => {
    const groundMetres = ground.heightAt(x, z);
    return ground.heightAt(x, z, groundMetres + solidBelowMetres) > groundMetres;
  };

  const walls: number[] = [];
  for (let index = 0; index < nala.walls.length; index += 6) {
    const [startX, startZ, endX, endZ, heightMetres, isStanding] = nala.walls.slice(index, index + 6);
    const lookCount = Math.max(1, Math.ceil(Math.hypot(endX - startX, endZ - startZ) / LOOK_EVERY_METRES));
    const spotAt = (look: number) => [startX + ((endX - startX) * look) / lookCount, startZ + ((endZ - startZ) * look) / lookCount];
    // The bridge cuts the piece: what is left of it goes from one end up to the bridge, and from the bridge on.
    let clearFrom: number | null = null;
    for (let look = 0; look <= lookCount + 1; look++) {
      const [x, z] = spotAt(Math.min(look, lookCount));
      const isClear = look <= lookCount && !isUnderLowBridge(x, z);
      if (isClear) clearFrom ??= look;
      else if (clearFrom !== null) {
        if (look - 1 > clearFrom) walls.push(...spotAt(clearFrom), ...spotAt(look - 1), heightMetres, isStanding);
        clearFrom = null;
      }
    }
  }

  const litter = Object.fromEntries(
    Object.entries(nala.litter).map(([kind, spots]) => [kind, spots.filter((_, index) => !isUnderLowBridge(spots[index - (index % 4)], spots[index - (index % 4) + 1]))]),
  );
  return { ...nala, walls, litter };
}
