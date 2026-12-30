// Draws the traffic signals near the player: striped poles beside the stop lines, a box with three lamps on each, and
// the lamps in the colour the clock says (src/npcs/signalClock.ts), which is what the drivers go by as well.
// How they look comes from data/config/street-styles.json → trafficSignals.

import * as THREE from 'three';
import { colourHex, streetStyles } from '../config/worldConfig';
import type { SignalClock, SignalLight } from '../npcs/signalClock';
import type { SignalApproach } from '../schema/mapOutputSchemas';
import { rectangle } from './geometry';
import type { WorldPoint } from './projection';
import type { GroundHeight } from './raisedGround';
import { unitBox } from './streetFurniture';
import { instanceSurfacesByColour, surfaceMaterial } from './surfaces';
import { directionOfHeading } from './viewAngles';

const style = streetStyles.trafficSignals;
const LAMPS_FROM_THE_TOP: SignalLight[] = ['red', 'amber', 'green'];

interface SignalPole extends WorldPoint {
  junction: number;
  phase: SignalApproach['phase'];
  /** The way the traffic drives that looks at it. */
  headingDegrees: number;
}

function polesOf(junction: number, { x, z, headingDegrees, halfWidthMetres, isOneWay, phase }: SignalApproach): SignalPole[] {
  const ahead = directionOfHeading(headingDegrees);
  const besideMetres = halfWidthMetres + style.besideRoadMetres;
  // Left of the way one drives, and right as well where nobody comes the other way.
  return (isOneWay ? [1, -1] : [1]).map((side) => ({ junction, phase, headingDegrees, x: x + ahead.z * besideMetres * side, z: z - ahead.x * besideMetres * side }));
}

const poleMaterial = surfaceMaterial('metal', {});
const lampGeometry = new THREE.CircleGeometry(style.lampRadiusMetres, 12);
// A lamp shines by itself: neither the sun nor the night changes its colour.
const lampMaterial = new THREE.MeshBasicMaterial({ fog: true });
const litColours = Object.fromEntries(LAMPS_FROM_THE_TOP.map((light) => [light, new THREE.Color(colourHex(style.lamps[light]))])) as Record<SignalLight, THREE.Color>;
const unlitColours = Object.fromEntries(LAMPS_FROM_THE_TOP.map((light) => [light, litColours[light].clone().multiplyScalar(style.unlitBrightness)])) as Record<SignalLight, THREE.Color>;

export class TrafficSignals {
  readonly group = new THREE.Group();
  private poles: SignalPole[] = [];
  private near: SignalPole[] = [];
  private lamps: THREE.InstancedMesh | null = null;
  private lookedFrom: WorldPoint = { x: Infinity, z: 0 };
  /** What the near ones show, to leave the lamps alone until one of them changes. */
  private shownLights = '';

  constructor(
    private readonly clock: SignalClock,
    private readonly groundHeightAt: GroundHeight,
  ) {
    this.learnJunctions();
  }

  /** Call when the clock knows more junctions. */
  learnJunctions(): void {
    this.lookedFrom = { x: Infinity, z: 0 };
    this.poles = this.clock.junctions.flatMap(({ approaches }, junction) => approaches.flatMap((approach) => polesOf(junction, approach)));
  }

  /** Call every frame. */
  update(spot: WorldPoint): void {
    if (Math.hypot(spot.x - this.lookedFrom.x, spot.z - this.lookedFrom.z) > style.lookAgainAfterMetres) {
      this.lookedFrom = { x: spot.x, z: spot.z };
      const near = this.poles.filter((pole) => Math.hypot(pole.x - spot.x, pole.z - spot.z) < style.drawnWithinMetres);
      if (near.length !== this.near.length || near.some((pole, index) => pole !== this.near[index])) this.build(near);
    }
    this.showLights();
  }

  /** The feet of the poles, for the player to bump into. */
  outlinesNear(spot: WorldPoint, withinMetres: number): WorldPoint[][] {
    return this.near.filter((pole) => Math.hypot(pole.x - spot.x, pole.z - spot.z) < withinMetres).map((pole) => rectangle(pole, pole.headingDegrees, style.pole.widthMetres, style.pole.widthMetres));
  }

  private build(near: SignalPole[]): void {
    for (const part of [...this.group.children]) {
      this.group.remove(part);
      (part as THREE.InstancedMesh).dispose();
    }
    this.near = near;
    this.lamps = null;
    this.shownLights = '';
    if (near.length === 0) return;

    const { pole: poleStyle, box } = style;
    const boxes: Array<{ placement: THREE.Matrix4; colour: string }> = [];
    this.lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, near.length * LAMPS_FROM_THE_TOP.length);
    near.forEach((pole, poleIndex) => {
      const foot = this.groundHeightAt(pole.x, pole.z);
      const ahead = directionOfHeading(pole.headingDegrees);
      // Its own +z looks back at the traffic that comes.
      const turned = new THREE.Matrix4().makeRotationY(Math.atan2(-ahead.x, -ahead.z)).setPosition(pole.x, foot, pole.z);
      const addBox = (bottom: number, top: number, width: number, depth: number, forward: number, colour: string) =>
        boxes.push({ colour, placement: turned.clone().multiply(new THREE.Matrix4().makeScale(width, top - bottom, depth).setPosition(0, (bottom + top) / 2, forward)) });
      const bandCount = Math.round(poleStyle.bandsUpToMetres / poleStyle.bandMetres);
      for (let band = 0; band < bandCount; band++) addBox(band * poleStyle.bandMetres, (band + 1) * poleStyle.bandMetres, poleStyle.widthMetres, poleStyle.widthMetres, 0, poleStyle.colours[band % poleStyle.colours.length]);
      addBox(bandCount * poleStyle.bandMetres, poleStyle.heightMetres, poleStyle.widthMetres, poleStyle.widthMetres, 0, poleStyle.colourAbove);
      const boxForward = (poleStyle.widthMetres + box.depthMetres) / 2;
      addBox(box.bottomMetres, box.bottomMetres + box.heightMetres, box.widthMetres, box.depthMetres, boxForward, box.colour);
      LAMPS_FROM_THE_TOP.forEach((_, lamp) => {
        const heightMetres = box.bottomMetres + box.heightMetres * (1 - (lamp + 0.5) / LAMPS_FROM_THE_TOP.length);
        const IN_FRONT_METRES = 0.01;
        this.lamps!.setMatrixAt(poleIndex * LAMPS_FROM_THE_TOP.length + lamp, turned.clone().multiply(new THREE.Matrix4().makeTranslation(0, heightMetres, boxForward + box.depthMetres / 2 + IN_FRONT_METRES)));
      });
    });
    const posts = new THREE.InstancedMesh(unitBox, poleMaterial, boxes.length);
    boxes.forEach(({ placement, colour }, index) => {
      posts.setMatrixAt(index, placement);
      posts.setColorAt(index, new THREE.Color(colourHex(colour)));
    });
    posts.castShadow = true;
    this.group.add(instanceSurfacesByColour(posts), this.lamps);
  }

  private showLights(): void {
    if (!this.lamps) return;
    const lights = this.near.map(({ junction, phase }) => this.clock.lightOf(junction, phase));
    const shown = lights.join();
    if (shown === this.shownLights) return;
    this.shownLights = shown;
    lights.forEach((light, pole) => {
      LAMPS_FROM_THE_TOP.forEach((lampLight, lamp) => this.lamps!.setColorAt(pole * LAMPS_FROM_THE_TOP.length + lamp, (light === lampLight ? litColours : unlitColours)[lampLight]));
    });
    this.lamps.instanceColor!.needsUpdate = true;
  }
}
