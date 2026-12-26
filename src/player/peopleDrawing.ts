// Draws every person in the scene in a handful of calls. The model file holds each outfit at four
// levels of detail; everyone wearing the same outfit at the same level is one instruction to the
// graphics card. Where each person's bones are, and what colour each of their parts is, goes to
// the card as one small picture of numbers: a row per person. The shader reads its row from there.
// Figures are posed in characterModel.ts; which level is used how far away is in character.json → figure → drawing.

import { gameFileAddress } from '../config/gameFiles';
import * as THREE from 'three';
import { character, scene as sceneSettings } from '../config/worldConfig';
import { surfaceMaterial, surfaceNumber } from '../world/surfaces';
import { addHands, wristSpot } from './hands';
import { BODY_PARTS, BONE_PARENTS, BONES, MODEL_BONES, PART_SURFACES, PEOPLE_FILE, type Bone } from './peopleParts';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadModelFile } from '../world/modelFiles';

const { ownEyes } = character.figure;
const { levels, unseenBeyondMetres } = character.figure.drawing;

type BoneSpots = Record<Bone, THREE.Vector3>;
/** Where each bone turns in the model, measured from the feet; by outfit, as a woman's wrists are not where a man's are. Known once loadPeople has finished. */
const boneSpotsOf = new Map<string, BoneSpots>();
/** The hips are at the same height in every outfit. */
export const hipJointHeightMetres = () => [...boneSpotsOf.values()][0].thighLeft.y;

/** One person's skeleton, as things that can be turned. Drawn by drawPeople for as long as it is in the scene and visible. */
export class PersonBody extends THREE.Group {
  readonly joints: Record<Bone, THREE.Object3D>;
  readonly boneSpots: BoneSpots;
  /** 0 = open hands, 1 = closed round a bar. */
  handsClosed = 0;
  /** Seen through their own eyes: head and chest would fill the picture, so of the body only what is below them is drawn, and the arms. Their shadow stays whole. */
  isLookingOut = false;

  /** `colours`: four numbers (red, green, blue, shown 1 or 0) for each of BODY_PARTS. */
  constructor(
    readonly outfit: string,
    readonly colours: Float32Array,
  ) {
    super();
    const boneSpots = (this.boneSpots = boneSpotsOf.get(outfit)!);
    this.joints = Object.fromEntries(BONES.map((bone) => [bone, new THREE.Object3D()])) as Record<Bone, THREE.Object3D>;
    for (const bone of BONES) {
      const parent = BONE_PARENTS[bone];
      this.joints[bone].position.copy(boneSpots[bone]);
      if (parent) this.joints[bone].position.sub(boneSpots[parent]);
      (parent ? this.joints[parent] : this).add(this.joints[bone]);
    }
  }
}

// ---- The picture of numbers: three dots per bone (the rows of its matrix), then one per part, one for the hands, and three for someone looking out of their own eyes: where their waist and shoulders are closed ----

const DOTS_PER_BONE = 3;
const HANDS_DOT = BONES.length * DOTS_PER_BONE + BODY_PARTS.length;
const WAIST_DOT = HANDS_DOT + 1;
const LEFT_SHOULDER_DOT = WAIST_DOT + 1;
const RIGHT_SHOULDER_DOT = LEFT_SHOULDER_DOT + 1;
const DOTS_PER_PERSON = RIGHT_SHOULDER_DOT + 1;
const NUMBERS_PER_PERSON = DOTS_PER_PERSON * 4;

function buildPeoplePicture(rows: number): THREE.DataTexture {
  return new THREE.DataTexture(new Float32Array(rows * NUMBERS_PER_PERSON), DOTS_PER_PERSON, rows, THREE.RGBAFormat, THREE.FloatType);
}
const peoplePicture = { value: buildPeoplePicture(64) };

const shareOfArm = (side: 'Left' | 'Right') => (['arm', 'fore', 'hand'] as const).map((bone) => `shareOfBone(${BONES.indexOf(`${bone}${side}`)})`).join(' + ');

const readPersonShader = /* glsl */ `
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec2 partAndShade;
  attribute vec3 closedPosition;
  attribute vec3 closedNormal;
  attribute float personRow;
  uniform highp sampler2D peoplePicture;
  varying vec3 vPaint;
  varying vec2 armAndRight;
  vec4 personDot(int dot) { return texelFetch(peoplePicture, ivec2(dot, int(personRow)), 0); }
  float handsClosed() { return personDot(${HANDS_DOT}).x; }
  float shareOfBone(int bone) { return dot(vec4(equal(ivec4(skinIndex), ivec4(bone))), skinWeight); }
  vec2 armShares() { return vec2(${shareOfArm('Left')}, ${shareOfArm('Right')}); }
  bool isLookingOut() { return personDot(${WAIST_DOT}).w > 0.5; }
  // What is above the waist, but for the arms, is drawn in to one point that closes it like a lid; so is each arm's end.
  bool isDrawnIn() { return isLookingOut() && position.y > ${ownEyes.hiddenAboveMetres.toFixed(3)} && armShares().x + armShares().y < 0.5; }
  vec4 bentRow(int row) {
    ivec4 bones = ivec4(skinIndex) * ${DOTS_PER_BONE} + row;
    return personDot(bones.x) * skinWeight.x + personDot(bones.y) * skinWeight.y + personDot(bones.z) * skinWeight.z + personDot(bones.w) * skinWeight.w;
  }
`;
const bendNormalShader = /* glsl */ `
  // For the folds in the cloth, which turn with the limb they are on (world/surfaces.ts).
  mat3 surfaceBend = transpose(mat3(bentRow(0).xyz, bentRow(1).xyz, bentRow(2).xyz));
  objectNormal = mix(objectNormal, closedNormal, handsClosed());
  objectNormal = isDrawnIn() ? vec3(0.0, 1.0, 0.0) : vec3(dot(bentRow(0).xyz, objectNormal), dot(bentRow(1).xyz, objectNormal), dot(bentRow(2).xyz, objectNormal));
`;
const bendPositionShader = /* glsl */ `
  vec4 paint = personDot(${BONES.length * DOTS_PER_BONE} + int(partAndShade.x));
  vPaint = paint.rgb * (partAndShade.y / 255.0);
  // A part this person doesn't have (a cap, a bag) shrinks to a single point inside them, so nothing of it is drawn.
  vec4 unbent = vec4(mix(position, closedPosition, handsClosed()), 1.0);
  transformed = paint.a > 0.5
    ? vec3(dot(bentRow(0), unbent), dot(bentRow(1), unbent), dot(bentRow(2), unbent))
    : vec3(personDot(0).w, personDot(1).w, personDot(2).w);
  armAndRight = vec2(0.0);
  #ifndef THROWS_SHADOW
    if (isLookingOut()) {
      vec2 arms = armShares();
      armAndRight = vec2(step(0.001, arms.x + arms.y), step(0.001, arms.y));
      if (isDrawnIn()) transformed = personDot(armAndRight.x < 0.5 ? ${WAIST_DOT} : arms.x > arms.y ? ${LEFT_SHOULDER_DOT} : ${RIGHT_SHOULDER_DOT}).xyz;
    }
  #endif
`;

const paintDotShader = /* glsl */ `
  // The cloth that would stretch from a shoulder to the waist, or to the other shoulder.
  if (any(lessThan(abs(armAndRight - 0.5), vec2(0.499)))) discard;
  diffuseColor.rgb *= vPaint;
`;

/** Teaches one of three's own materials to bend and paint people, so they get the same sun, haze and shadows as everything else. */
function bendPeople(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.peoplePicture = peoplePicture;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${readPersonShader}`)
    .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${bendNormalShader}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${bendPositionShader}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPaint;\nvarying vec2 armAndRight;').replace('#include <color_fragment>', `#include <color_fragment>\n${paintDotShader}`);
}
// Cloth is seen from both sides: a kurta's skirt, a dupatta.
const peopleMaterial = surfaceMaterial('worn-cloth', { side: THREE.DoubleSide }, { moves: true, bends: bendPeople });
const peopleShadowMaterial = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
peopleShadowMaterial.defines = { THROWS_SHADOW: '' };
peopleShadowMaterial.onBeforeCompile = bendPeople;

/** What each point of the model is made of, by the body part it belongs to. */
function surfacesOfParts(partAndShade: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const numbers = new Float32Array(partAndShade.count);
  for (let point = 0; point < partAndShade.count; point++) numbers[point] = surfaceNumber(PART_SURFACES[BODY_PARTS[partAndShade.getX(point)]]);
  return new THREE.BufferAttribute(numbers, 1);
}

/** Everyone in one outfit at one level of detail. */
interface PeopleMesh {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  people: PersonBody[];
}
const peopleMeshes = new Map<string, PeopleMesh>();
const everyone = new THREE.Group();
everyone.name = 'people';

/** Fetches the model file; nobody can be built before this has finished. Tries again for as long as it takes: without people there is no game. */
export async function loadPeople(): Promise<void> {
  const address = gameFileAddress(PEOPLE_FILE);
  let modelFile: GLTF | null = null;
  while (!modelFile) {
    try {
      modelFile = await loadModelFile(address);
    } catch (error) {
      console.error('The people model failed to load; trying again', error);
      await new Promise((resolve) => setTimeout(resolve, sceneSettings.chunkLoading.retryFailedAfterSeconds * 1000));
    }
  }
  const modelScene = modelFile.scene;
  modelScene.updateMatrixWorld(true);
  const modelSpots = Object.fromEntries(
    MODEL_BONES.map((bone) => {
      const node = modelScene.getObjectByName(bone);
      if (!node) throw new Error(`${PEOPLE_FILE} has no bone "${bone}"; see tools/models/people-and-animals/README.md`);
      return [bone, new THREE.Vector3().setFromMatrixPosition(node.matrixWorld)];
    }),
  );
  modelScene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(node.geometry.index);
    for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) geometry.setAttribute(name, node.geometry.getAttribute(name));
    geometry.setAttribute('partAndShade', node.geometry.getAttribute('_partandshade'));
    geometry.setAttribute('surfaceKind', surfacesOfParts(node.geometry.getAttribute('_partandshade')));
    const outfit = node.name.split('-')[0];
    addHands(geometry, outfit);
    boneSpotsOf.set(outfit, { ...modelSpots, handLeft: wristSpot(outfit, 'left'), handRight: wristSpot(outfit, 'right') } as BoneSpots);
    const mesh = new THREE.Mesh(geometry, peopleMaterial);
    mesh.customDepthMaterial = peopleShadowMaterial;
    mesh.castShadow = levels.find((level) => node.name.endsWith(`-${level.model}`))?.castsShadow ?? false;
    mesh.receiveShadow = true;
    // The shape itself stands at the middle of the map; only the shader knows where the people are.
    mesh.frustumCulled = false;
    everyone.add(mesh);
    peopleMeshes.set(node.name, { mesh, people: [] });
  });
}
/** The outfits a person can be given. */
export const hasOutfit = (outfit: string) => peopleMeshes.has(`${outfit}-${levels[0].model}`);

const boneMatrix = new THREE.Matrix4();
const personSpot = new THREE.Vector3();

/** Call once a frame, just before drawing, when everything stands where it should: gathers everyone in the scene and hands them to the graphics card. */
export function drawPeople(scene: THREE.Scene, camera: THREE.Camera): void {
  if (everyone.parent !== scene) {
    scene.add(everyone);
    // Done below instead: the bones' places are needed before the renderer would work them out.
    scene.matrixWorldAutoUpdate = false;
  }
  scene.updateMatrixWorld();

  for (const { people } of peopleMeshes.values()) people.length = 0;
  let personCount = 0;
  scene.traverseVisible((object) => {
    if (!(object instanceof PersonBody)) return;
    const distance = personSpot.setFromMatrixPosition(object.matrixWorld).distanceTo(camera.position);
    if (distance > unseenBeyondMetres) return;
    const level = levels.find(({ upToMetres }) => distance <= upToMetres) ?? levels[levels.length - 1];
    peopleMeshes.get(`${object.outfit}-${level.model}`)!.people.push(object);
    personCount++;
  });

  if (personCount > peoplePicture.value.image.height) {
    peoplePicture.value.dispose();
    peoplePicture.value = buildPeoplePicture(personCount * 2);
  }
  const numbers = peoplePicture.value.image.data as Float32Array;
  let row = 0;
  for (const { mesh, people } of peopleMeshes.values()) {
    mesh.visible = people.length > 0;
    mesh.geometry.instanceCount = people.length;
    if (people.length === 0) continue;
    let rowOfEach = mesh.geometry.getAttribute('personRow') as THREE.InstancedBufferAttribute | undefined;
    if (!rowOfEach || rowOfEach.count < people.length) {
      // An attribute can't grow, so it is made afresh, with room to spare.
      mesh.geometry.dispose();
      rowOfEach = new THREE.InstancedBufferAttribute(new Float32Array(people.length * 2), 1);
      mesh.geometry.setAttribute('personRow', rowOfEach);
    }
    people.forEach((person, index) => {
      rowOfEach.setX(index, row);
      let place = row * NUMBERS_PER_PERSON;
      for (const bone of BONES) {
        // From the model's own place for this bone to where it is now.
        const { x, y, z } = person.boneSpots[bone];
        const from = boneMatrix.copy(person.joints[bone].matrixWorld).elements;
        for (let axis = 0; axis < DOTS_PER_BONE; axis++) {
          numbers[place++] = from[axis];
          numbers[place++] = from[axis + 4];
          numbers[place++] = from[axis + 8];
          numbers[place++] = from[axis + 12] - from[axis] * x - from[axis + 4] * y - from[axis + 8] * z;
        }
      }
      numbers.set(person.colours, place);
      place += person.colours.length;
      numbers[place] = person.handsClosed;
      personSpot.set(0, ownEyes.hiddenAboveMetres - person.boneSpots.spine.y, 0).applyMatrix4(person.joints.spine.matrixWorld).toArray(numbers, place + 4);
      numbers[place + 7] = Number(person.isLookingOut);
      personSpot.setFromMatrixPosition(person.joints.armLeft.matrixWorld).toArray(numbers, place + 8);
      personSpot.setFromMatrixPosition(person.joints.armRight.matrixWorld).toArray(numbers, place + 12);
      row++;
    });
    rowOfEach.needsUpdate = true;
  }
  peoplePicture.value.needsUpdate = true;
}
