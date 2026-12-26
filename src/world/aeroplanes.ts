// Aeroplanes passing high overhead, one after another with a random wait between them.
// Sizes, heights, speeds and how often come from data/config/sky.json → aeroplanes.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colourHex, sky } from '../config/worldConfig';
import type { WorldPoint } from './projection';
import { SeededRandom } from './seededRandom';
import { directionOfHeading } from './viewAngles';
import { surfaceMaterial } from './surfaces';

const { aeroplanes: rules } = sky;

interface Aeroplane {
  model: THREE.Group;
  light: THREE.Mesh;
  /** One metre of its flight, in world axes. */
  direction: WorldPoint;
  speed: number;
  metresLeft: number;
  secondsFlying: number;
}

/** The aeroplane's shape, front towards +x like the vehicles: a body, wings, and a tail with its fin. */
function buildShape(): THREE.BufferGeometry {
  const { lengthMetres, bodyWidthMetres, wingSpanMetres, wingChordMetres, tailSpanMetres, tailFinHeightMetres } = rules.shape;
  const thinMetres = bodyWidthMetres / 6;
  const tailChordMetres = wingChordMetres / 2;
  const rearMetres = -lengthMetres / 2 + tailChordMetres / 2;
  return mergeGeometries([
    new THREE.BoxGeometry(lengthMetres, bodyWidthMetres, bodyWidthMetres),
    new THREE.BoxGeometry(wingChordMetres, thinMetres, wingSpanMetres),
    new THREE.BoxGeometry(tailChordMetres, thinMetres, tailSpanMetres).translate(rearMetres, 0, 0),
    new THREE.BoxGeometry(tailChordMetres, tailFinHeightMetres, thinMetres).translate(rearMetres, tailFinHeightMetres / 2, 0),
  ]);
}

export class Aeroplanes {
  private readonly flying: Aeroplane[] = [];
  // Fresh each time the game is opened: there is no reason for the same flights every session.
  private readonly random = new SeededRandom(`${sky.seed}:aeroplanes:${Date.now()}`);
  private readonly shape = buildShape();
  private readonly bodyMaterial = surfaceMaterial('car-paint', { color: new THREE.Color(colourHex(rules.shape.bodyColour)) }, { moves: true });
  private readonly lightShape = new THREE.SphereGeometry(rules.light.sizeMetres / 2);
  private readonly lightMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(colourHex(rules.light.colour)) });
  // The first one comes sooner than the usual wait, so there's something to see soon after starting.
  private secondsUntilNext = this.random.between(0, rules.everySeconds.min);

  constructor(private readonly scene: THREE.Scene) {}

  /** `sunDegreesUp` decides whether the blinking lights are on. */
  update(secondsPassed: number, player: WorldPoint, sunDegreesUp: number): void {
    this.secondsUntilNext -= secondsPassed;
    if (this.secondsUntilNext <= 0) {
      this.secondsUntilNext = this.random.between(rules.everySeconds.min, rules.everySeconds.max);
      this.sendOneOver(player);
    }

    const lightsAreOn = sunDegreesUp < rules.light.lightWhenSunBelowDegrees;
    for (const aeroplane of [...this.flying]) {
      const movedMetres = aeroplane.speed * secondsPassed;
      aeroplane.model.position.x += aeroplane.direction.x * movedMetres;
      aeroplane.model.position.z += aeroplane.direction.z * movedMetres;
      aeroplane.metresLeft -= movedMetres;
      aeroplane.secondsFlying += secondsPassed;
      aeroplane.light.visible = lightsAreOn && aeroplane.secondsFlying % rules.light.blinkEverySeconds < rules.light.onSeconds;
      if (aeroplane.metresLeft > 0) continue;
      this.scene.remove(aeroplane.model);
      this.flying.splice(this.flying.indexOf(aeroplane), 1);
    }
  }

  /** Starts an aeroplane far off on a straight line that passes near the player, at a random height, heading and speed. */
  private sendOneOver(player: WorldPoint): void {
    const headingDegrees = this.random.between(0, 360);
    const direction = directionOfHeading(headingDegrees);
    const passesToTheSideMetres = this.random.between(-rules.passWithinMetres, rules.passWithinMetres);
    const model = new THREE.Group();
    model.add(new THREE.Mesh(this.shape, this.bodyMaterial));
    const light = new THREE.Mesh(this.lightShape, this.lightMaterial);
    // Under the belly, where it can be seen from the ground.
    light.position.y = -rules.shape.bodyWidthMetres;
    model.add(light);
    model.position.set(
      player.x - direction.x * rules.appearAtMetres - direction.z * passesToTheSideMetres,
      this.random.between(rules.heightMetres.min, rules.heightMetres.max),
      player.z - direction.z * rules.appearAtMetres + direction.x * passesToTheSideMetres,
    );
    // The shape was built facing east (heading 90); turn it to face the way it flies.
    model.rotation.y = THREE.MathUtils.degToRad(90 - headingDegrees);
    this.scene.add(model);
    this.flying.push({
      model,
      light,
      direction,
      speed: this.random.between(rules.speedMetresPerSecond.min, rules.speedMetresPerSecond.max),
      metresLeft: rules.appearAtMetres * 2,
      secondsFlying: 0,
    });
  }
}
