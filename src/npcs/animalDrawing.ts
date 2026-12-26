// Draws the street animals from one model file, public/models/animals.glb. For each kind the file holds
// two shapes: `<kind>Standing`, with bones in its legs, neck and tail so it can walk, and `<kind>Lying`.
// Both files that make it are in tools/models/people-and-animals/. Each animal is one draw call.

import { gameFileAddress } from '../config/gameFiles';
import * as THREE from 'three';
import { clone as cloneWithBones } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { colourHex, streetAnimals } from '../config/worldConfig';
import type { StreetAnimalKind } from '../schema/storySchemas';
import { surfaceMaterial } from '../world/surfaces';
import { loadModelFile } from '../world/modelFiles';

const ANIMALS_FILE = 'models/animals.glb';
type Coat = StreetAnimalKind['coats'][number];
const LEGS = ['frontLeft', 'frontRight', 'backLeft', 'backRight'] as const;

const animalMaterial = surfaceMaterial('coat', { vertexColors: true }, { moves: true });
const shapes = new Map<string, THREE.Object3D>();
// The same shape in the same coat is painted once and shared by every animal that wears it.
const paintedShapes = new Map<string, THREE.BufferGeometry>();

/** Call once before any animal is drawn. */
export async function loadAnimals(): Promise<void> {
  const file = await loadModelFile(gameFileAddress(ANIMALS_FILE));
  for (const shape of file.scene.children) shapes.set(shape.name, shape);
  for (const kindId of Object.keys(streetAnimals.kinds)) {
    for (const stance of ['Standing', 'Lying']) if (!shapes.has(`${kindId}${stance}`)) throw new Error(`${ANIMALS_FILE} has no shape called ${kindId}${stance}`);
  }
}

/** The shape with this animal's colours on it: the model only says which part of the coat each point belongs to, and how shaded it is. */
function paintShape(shapeName: string, plain: THREE.BufferGeometry, kind: StreetAnimalKind, coat: Coat): THREE.BufferGeometry {
  const paintedName = [shapeName, coat.main, coat.patches, coat.underside].join(':');
  const alreadyPainted = paintedShapes.get(paintedName);
  if (alreadyPainted) return alreadyPainted;
  // In the order the model numbers them.
  const partColours = [coat.main, coat.patches, coat.underside, kind.hornColour, kind.hoofAndNoseColour].map((colourName) => new THREE.Color(colourHex(colourName)));
  const partAndShade = plain.getAttribute('_partandshade');
  const colours = new Float32Array(partAndShade.count * 3);
  for (let point = 0; point < partAndShade.count; point++) {
    const shade = partAndShade.getY(point) / 255;
    partColours[partAndShade.getX(point)].toArray(colours, point * 3);
    for (let channel = 0; channel < 3; channel++) colours[point * 3 + channel] *= shade;
  }
  // Only the colours are new; the shape itself is shared.
  const painted = new THREE.BufferGeometry();
  painted.setIndex(plain.index);
  for (const attributeName of ['position', 'normal', 'skinIndex', 'skinWeight']) painted.setAttribute(attributeName, plain.getAttribute(attributeName));
  painted.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  painted.computeBoundingSphere();
  paintedShapes.set(paintedName, painted);
  return painted;
}

/** One stance of an animal, with its bones by name. */
class AnimalShape {
  readonly object: THREE.Object3D;
  private readonly bones = new Map<string, THREE.Object3D>();
  private readonly skins: THREE.SkinnedMesh[] = [];

  constructor(shapeName: string, kind: StreetAnimalKind, coat: Coat) {
    this.object = cloneWithBones(shapes.get(shapeName)!);
    this.object.traverse((part) => {
      if (part instanceof THREE.SkinnedMesh) {
        part.geometry = paintShape(shapeName, part.geometry, kind, coat);
        part.material = animalMaterial;
        part.boundingSphere = part.geometry.boundingSphere;
        part.castShadow = part.receiveShadow = true;
        this.skins.push(part);
      } else this.bones.set(part.name.replace(`${shapeName}-`, ''), part);
    });
  }

  bone(boneName: string): THREE.Object3D {
    const bone = this.bones.get(boneName);
    if (!bone) throw new Error(`${this.object.name} in ${ANIMALS_FILE} has no bone called ${boneName}`);
    return bone;
  }

  dispose(): void {
    for (const skin of this.skins) skin.skeleton.dispose();
  }
}

export class AnimalFigure {
  readonly group = new THREE.Group();
  private readonly standing: AnimalShape;
  private readonly lying: AnimalShape;
  private readonly legSwing: number;

  constructor(kindId: string, private readonly kind: StreetAnimalKind, coat: Coat) {
    this.standing = new AnimalShape(`${kindId}Standing`, kind, coat);
    this.lying = new AnimalShape(`${kindId}Lying`, kind, coat);
    this.lying.object.position.y = -kind.lyingSinkMetres;
    this.group.add(this.standing.object, this.lying.object);
    // A leg must swing exactly as far as the ground it covers, or the feet slide.
    this.group.updateMatrixWorld(true);
    const hipHeight = this.standing.bone('frontLeftUpper').getWorldPosition(new THREE.Vector3()).y;
    this.legSwing = Math.asin(Math.min(1, kind.strideMetres / 2 / hipHeight));
  }

  /** `seconds` is the animal's own clock, for the small movements it makes while standing about; `barkShare` is 1 at the start of a bark, 0 when it is over. */
  pose(isLyingDown: boolean, isWalking: boolean, stridePhase: number, seconds: number, barkShare = 0, runningSwingRadians?: number): void {
    this.standing.object.visible = !isLyingDown;
    this.lying.object.visible = isLyingDown;
    const shape = isLyingDown ? this.lying : this.standing;
    const { idle } = this.kind;
    // Two slow waves that don't fit together, so the head never repeats itself like a machine.
    const look = Math.sin((seconds * 2 * Math.PI) / idle.headTurnSeconds) * Math.sin((seconds * 2 * Math.PI) / (idle.headTurnSeconds * 2.7));
    shape.bone('neck').rotation.y = isWalking ? 0 : look * THREE.MathUtils.degToRad(idle.headTurnDegrees);
    // The head jerks up with every bark.
    shape.bone('neck').rotation.x = barkShare * THREE.MathUtils.degToRad(this.kind.bark?.headTossDegrees ?? 0);
    const tailSwing = Math.sin((seconds * 2 * Math.PI) / idle.tailSwingSeconds) * THREE.MathUtils.degToRad(idle.tailSwingDegrees);
    // Lying down, the tail rests on the ground.
    shape.bone('tail').rotation.z = isLyingDown ? 0 : tailSwing;
    if (!isLyingDown) this.moveLegs(isWalking, stridePhase, runningSwingRadians ?? this.legSwing);
  }

  private moveLegs(isWalking: boolean, stridePhase: number, legSwing: number): void {
    const { legTimings } = this.kind;
    const kneeBend = THREE.MathUtils.degToRad(this.kind.kneeBendDegrees);
    for (const leg of LEGS) {
      const phase = stridePhase - legTimings[leg] * 2 * Math.PI;
      const swing = isWalking ? Math.sin(phase) * legSwing : 0;
      // The foot is off the ground only while the leg comes forward, and the knee is bent only then.
      const bend = isWalking ? Math.max(0, Math.cos(phase)) * kneeBend : 0;
      this.standing.bone(`${leg}Upper`).rotation.x = swing;
      // A front knee folds the hoof back; a back leg folds like a Z, knee forward and heel back.
      this.standing.bone(`${leg}Middle`).rotation.x = leg.startsWith('front') ? bend * 0.35 : -bend * 0.45;
      this.standing.bone(`${leg}Lower`).rotation.x = leg.startsWith('front') ? -bend : bend * 0.45;
    }
    this.standOnLowestFoot();
  }

  /** Legs at a slant reach less far down, so the body sinks a little until a foot touches the ground again. */
  private standOnLowestFoot(): void {
    const standing = this.standing.object;
    standing.position.y = 0;
    standing.updateWorldMatrix(true, true);
    const lowestFoot = Math.min(...LEGS.map((leg) => this.standing.bone(`${leg}Foot`).getWorldPosition(footPosition).y));
    standing.position.y = this.group.position.y - lowestFoot;
  }

  /** Frees what belongs to this one animal; shapes and colours are shared and stay. */
  dispose(): void {
    this.standing.dispose();
    this.lying.dispose();
  }
}
const footPosition = new THREE.Vector3();
