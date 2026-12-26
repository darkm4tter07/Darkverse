// Everything that lights up after dark comes on and goes off together, from this one place:
// street lamps and door bulbs, windows, and vehicles' headlights.
// When they come on is in data/config/street-styles.json → streetLamps.

import * as THREE from 'three';
import { streetStyles } from '../config/worldConfig';
import { lightWindows } from './buildingMeshes';
import { lightDials } from './dials';
import { lightHeadlights } from './movingVehicle';
import { openShops } from './shopfronts';
import { lightStreetLamps } from './streetFurniture';

const { comeOnBelowSunDegrees, fullyOnBelowSunDegrees } = streetStyles.streetLamps;

/** Turns the night's lights up or down for where the sun is: off by day, on through dusk, night and dawn. The shops go by the clock (`hourOfDay`). */
export function lightTheNight(sunDegreesUp: number, hourOfDay: number): void {
  const litShare = THREE.MathUtils.smoothstep(comeOnBelowSunDegrees - sunDegreesUp, 0, comeOnBelowSunDegrees - fullyOnBelowSunDegrees);
  lightStreetLamps(litShare);
  lightWindows(litShare);
  lightHeadlights(litShare);
  lightDials(litShare);
  openShops(hourOfDay, litShare);
}
