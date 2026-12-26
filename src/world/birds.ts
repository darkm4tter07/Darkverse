// The birds over the colony. Black kites (cheel) glide in wide circles high up nearly all day; pigeons go round over the
// roofs in a tight flock; in the evening and early morning crows cross the sky in loose lines. All of them are one
// instruction to the graphics card, a dozen triangles each. Numbers: data/config/sky.json → birds.

import * as THREE from 'three';
import { colourHex, sky } from '../config/worldConfig';
import type { WorldPoint } from './projection';
import type { GroundHeight } from './raisedGround';
import { SeededRandom } from './seededRandom';

const { birds: rules } = sky;
type BirdKind = (typeof rules.kinds)[string];

interface Flock {
  kind: BirdKind;
  colour: THREE.Color;
  /** What it circles round, or where it is on its way across. */
  middle: THREE.Vector3;
  /** Where a circling flock is on its way to; it circles all the while. Null once it is there. */
  comingTo: WorldPoint | null;
  isLeaving: boolean;
  circleMetres: number;
  /** 1 = clockwise seen from above. */
  turns: 1 | -1;
  headingDegrees: number;
  secondsFlying: number;
  birds: Array<{ ahead: number; aside: number; above: number; size: number; flapAt: number; ownPace: number }>;
}

/** A bird a metre across, its head towards -z: a slim body, a tail, and two wings bent in the middle. */
function birdShape(): THREE.BufferGeometry {
  const corners = [
    // Body and tail.
    [0, 0, -0.26], [0.045, 0, 0.02], [-0.045, 0, 0.02],
    [0.045, 0, 0.02], [0.07, 0, 0.3], [-0.045, 0, 0.02],
    [-0.045, 0, 0.02], [0.07, 0, 0.3], [-0.07, 0, 0.3],
  ];
  for (const side of [1, -1]) {
    // From the shoulder to the bend, and from there to the tip, which is swept back.
    corners.push([side * 0.03, 0, -0.12], [side * 0.27, 0, -0.17], [side * 0.03, 0, 0.09]);
    corners.push([side * 0.27, 0, -0.17], [side * 0.27, 0, 0.03], [side * 0.03, 0, 0.09]);
    corners.push([side * 0.27, 0, -0.17], [side * 0.5, 0, 0.0], [side * 0.27, 0, 0.03]);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3));
  return shape;
}

export class Birds {
  private readonly flocks: Flock[] = [];
  private readonly mesh: THREE.InstancedMesh;
  /** How far each bird's wings are up right now, in radians. */
  private readonly wingsUp: THREE.InstancedBufferAttribute;
  // Fresh each time the game is opened, like the aeroplanes.
  private readonly random = new SeededRandom(`${sky.seed}:birds:${Date.now()}`);
  private readonly placement = new THREE.Object3D();
  /** When the game opens the birds are up there already; later ones come flying in. */
  private isFirstLook = true;

  constructor(
    scene: THREE.Scene,
    private readonly groundHeightAt: GroundHeight,
  ) {
    const mostBirds = Object.values(rules.kinds).reduce((sum, kind) => sum + kind.flocks * kind.birdsPerFlock.max, 0);
    const shape = birdShape();
    this.wingsUp = new THREE.InstancedBufferAttribute(new Float32Array(mostBirds), 1);
    shape.setAttribute('wingsUp', this.wingsUp);
    // Against the sky a bird is a dark shape, whichever way the light falls.
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float wingsUp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += abs(position.x) * sin(wingsUp) + max(abs(position.x) - 0.27, 0.0) * sin(wingsUp) * 0.6;');
    };
    this.mesh = new THREE.InstancedMesh(shape, material, mostBirds);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  /** `hourOfDay` is the game clock; `rainShare` keeps them on the ground. */
  update(secondsPassed: number, player: WorldPoint, hourOfDay: number, rainShare: number): void {
    for (const kind of Object.values(rules.kinds)) {
      const isOut = rainShare < rules.stayDownAboveRainShare && kind.hours.some(({ from, to }) => hourOfDay >= from && hourOfDay < to);
      const flying = this.flocks.filter((flock) => flock.kind === kind);
      if (isOut && flying.length < kind.flocks) this.flocks.push(this.newFlock(kind, player));
      // Left behind, or home for the night: gone once it is a long way off, never in plain sight.
      for (const flock of flying) {
        const metresAway = Math.hypot(flock.middle.x - player.x, flock.middle.z - player.z);
        flock.isLeaving = !isOut;
        if (metresAway > rules.goneBeyondMetres) this.flocks.splice(this.flocks.indexOf(flock), 1);
      }
    }

    let count = 0;
    for (const flock of this.flocks) {
      flock.secondsFlying += secondsPassed;
      this.fly(flock, secondsPassed, player);
      for (const bird of flock.birds) this.place(flock, bird, count++);
    }
    this.isFirstLook = false;
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.wingsUp.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private newFlock(kind: BirdKind, player: WorldPoint): Flock {
    const { random } = this;
    const headingDegrees = random.between(0, 360);
    const heading = THREE.MathUtils.degToRad(headingDegrees);
    // One that crosses the sky starts far off and passes near the player; one that circles is there already.
    const startMetres = kind.circleMetres ? random.between(0, kind.withinMetres) : rules.goneBeyondMetres * 0.8;
    const bearing = kind.circleMetres ? random.between(0, Math.PI * 2) : heading + Math.PI;
    const aside = kind.circleMetres ? 0 : random.between(-kind.withinMetres, kind.withinMetres);
    const x = player.x + Math.sin(bearing) * startMetres + Math.cos(heading) * aside;
    const z = player.z - Math.cos(bearing) * startMetres + Math.sin(heading) * aside;
    const comesFlyingIn = kind.circleMetres !== undefined && !this.isFirstLook;
    const birdCount = Math.round(random.between(kind.birdsPerFlock.min, kind.birdsPerFlock.max));
    const flock: Flock = {
      kind,
      colour: new THREE.Color(colourHex(kind.colour)),
      middle: new THREE.Vector3(x, this.groundHeightAt(x, z) + random.between(kind.heightMetres.min, kind.heightMetres.max), z),
      comingTo: null,
      isLeaving: false,
      circleMetres: kind.circleMetres ? random.between(kind.circleMetres.min, kind.circleMetres.max) : 0,
      turns: random.next() < 0.5 ? 1 : -1,
      headingDegrees,
      secondsFlying: random.between(0, 60),
      birds: Array.from({ length: birdCount }, () => ({
        ahead: random.between(-1, 1) * kind.spreadMetres,
        aside: random.between(-1, 1) * kind.spreadMetres,
        above: random.between(-0.4, 0.4) * kind.spreadMetres * kind.spreadUpShare,
        size: kind.wingSpanMetres * random.between(rules.sizeShare.min, rules.sizeShare.max),
        flapAt: random.between(0, 10),
        ownPace: random.between(rules.paceShare.min, rules.paceShare.max),
      })),
    };
    if (comesFlyingIn) {
      flock.comingTo = { x, z };
      flock.middle.x = player.x + Math.sin(bearing) * rules.goneBeyondMetres * 0.8;
      flock.middle.z = player.z - Math.cos(bearing) * rules.goneBeyondMetres * 0.8;
    }
    return flock;
  }

  private fly(flock: Flock, secondsPassed: number, player: WorldPoint): void {
    const { kind } = flock;
    if (flock.circleMetres > 0) {
      const stepMetres = kind.metresPerSecond * secondsPassed;
      if (flock.isLeaving) {
        const metresAway = Math.max(1, Math.hypot(flock.middle.x - player.x, flock.middle.z - player.z));
        flock.middle.x += ((flock.middle.x - player.x) / metresAway) * stepMetres;
        flock.middle.z += ((flock.middle.z - player.z) / metresAway) * stepMetres;
        return;
      }
      if (flock.comingTo) {
        const [gapX, gapZ] = [flock.comingTo.x - flock.middle.x, flock.comingTo.z - flock.middle.z];
        const gap = Math.hypot(gapX, gapZ);
        if (gap <= stepMetres) flock.comingTo = null;
        else {
          flock.middle.x += (gapX / gap) * stepMetres;
          flock.middle.z += (gapZ / gap) * stepMetres;
        }
        return;
      }
      // The circle itself drifts with the wind.
      flock.middle.x += rules.windMetresPerSecond * secondsPassed;
      return;
    }
    const heading = THREE.MathUtils.degToRad(flock.headingDegrees);
    flock.middle.x += Math.sin(heading) * kind.metresPerSecond * secondsPassed;
    flock.middle.z -= Math.cos(heading) * kind.metresPerSecond * secondsPassed;
  }

  private place(flock: Flock, bird: Flock['birds'][number], index: number): void {
    const { kind, circleMetres, turns, secondsFlying } = flock;
    const { placement } = this;
    let heading = THREE.MathUtils.degToRad(flock.headingDegrees);
    // Nobody in a flock keeps exactly to one place.
    const sway = Math.sin(secondsFlying * 0.7 * bird.ownPace + bird.flapAt) * kind.spreadMetres * rules.swayShareOfSpread;
    if (circleMetres > 0) {
      // Birds of one flock fly one behind another on about the same circle; kites each on their own.
      const metres = circleMetres + bird.aside * 0.5 + sway;
      const around = turns * ((secondsFlying * kind.metresPerSecond * (kind.fliesAlone ? bird.ownPace : 1)) / circleMetres + bird.ahead / circleMetres + (kind.fliesAlone ? bird.flapAt : 0));
      placement.position.set(flock.middle.x + Math.sin(around) * metres, flock.middle.y + bird.above + sway * 0.3, flock.middle.z - Math.cos(around) * metres);
      heading = around + (turns * Math.PI) / 2;
    } else {
      placement.position.set(
        flock.middle.x + Math.sin(heading) * (bird.ahead + sway) + Math.cos(heading) * bird.aside,
        flock.middle.y + bird.above + sway * 0.2,
        flock.middle.z - Math.cos(heading) * (bird.ahead + sway) + Math.sin(heading) * bird.aside,
      );
    }
    // In a circle it leans inwards.
    placement.rotation.set(0, -heading, circleMetres > 0 ? -turns * THREE.MathUtils.degToRad(kind.leanDegrees) : 0, 'YXZ');
    placement.scale.setScalar(bird.size);
    placement.updateMatrix();
    this.mesh.setMatrixAt(index, placement.matrix);
    this.mesh.setColorAt(index, flock.colour);

    // A few beats, then a glide with the wings held a little up.
    const { flapsPerSecond, flapSeconds, glideSeconds, flapDegrees, glideDegrees } = kind.wings;
    const inRound = (secondsFlying * bird.ownPace + bird.flapAt) % (flapSeconds + glideSeconds);
    const degrees = inRound < flapSeconds ? Math.sin(inRound * flapsPerSecond * Math.PI * 2) * flapDegrees : glideDegrees;
    this.wingsUp.array[index] = THREE.MathUtils.degToRad(degrees);
  }
}
