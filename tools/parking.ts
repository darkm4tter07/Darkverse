// Which vehicles stand along the roads: data/config/generation-rules.json → parkedVehicles.

import { generationRules, streetStyles, vehicleModelsOfKind } from '../src/config/worldConfig';
import type { WorldPoint } from '../src/world/projection';
import type { SeededRandom } from '../src/world/seededRandom';

/** Which vehicle stands in a parking spot: first the kind (car, scooter…), then the model of that kind (Swift, Alto…). */
export function pickParkedModel(random: SeededRandom, kindsToPickFrom: Array<{ value: string; weight: number }>) {
  const kind = random.pickWeighted(
    kindsToPickFrom.map((option) => option.value),
    kindsToPickFrom.map((option) => option.weight),
  );
  const modelsToPickFrom = vehicleModelsOfKind(kind);
  if (modelsToPickFrom.length === 0) throw new Error(`generation-rules.json parks a "${kind}", but no vehicle in street-styles.json is of that kind`);
  const type = random.pickWeighted(
    modelsToPickFrom.map(([modelName]) => modelName),
    modelsToPickFrom.map(([, model]) => model.commonness ?? 1),
  );
  return { type, model: streetStyles.vehicles[type] };
}

export function pickParkedColour(random: SeededRandom, model: (typeof streetStyles.vehicles)[string]): string {
  const coloursToPickFrom = model.colours ?? generationRules.parkedVehicles.colours;
  return random.pickWeighted(
    coloursToPickFrom.map((option) => option.value),
    coloursToPickFrom.map((option) => option.weight),
  );
}

/** The four corners of a vehicle standing at `centre` and pointing along `direction`, to check the ground under all of it. */
export function parkedVehicleCorners(centre: WorldPoint, direction: WorldPoint, model: { lengthMetres: number; widthMetres: number }): WorldPoint[] {
  const halfLength = model.lengthMetres / 2;
  const halfWidth = model.widthMetres / 2;
  return [
    [halfLength, halfWidth],
    [halfLength, -halfWidth],
    [-halfLength, halfWidth],
    [-halfLength, -halfWidth],
  ].map(([along, across]) => ({ x: centre.x + direction.x * along - direction.z * across, z: centre.z + direction.z * along + direction.x * across }));
}
