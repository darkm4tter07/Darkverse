// The player drawn with a ready-made 3D model (data/config/character.json → model) instead of the box figure.
// It is an experiment: the model file brings its own skeleton and recorded animations, and this file plays the
// right one for what the player is doing. It offers the same handles as the box figure (CharacterFigure), so
// the rest of the game does not know which of the two it is moving.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneWithSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { character, colourHex } from '../config/worldConfig';
import type { CharacterLooks } from './characterLooks';
import { buildFaceAndHair, figureMaterial, type CharacterFigure, type FigurePose } from './characterModel';

const model = character.model;
type ClipUse = keyof typeof model.clips;

export interface LoadedCharacterModel {
  body: THREE.Object3D;
  clips: Map<ClipUse, THREE.AnimationClip>;
  /** How tall the model stands as it comes out of the file. */
  standingHeightMetres: number;
}

/** Fetches the model file once. Null when it cannot be used; the player is then a box figure as before. */
export async function loadCharacterModel(): Promise<LoadedCharacterModel | null> {
  try {
    const file = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${model.file}`);
    const clips = new Map<ClipUse, THREE.AnimationClip>();
    for (const [use, clipName] of Object.entries(model.clips) as Array<[ClipUse, string]>) {
      const clip = THREE.AnimationClip.findByName(file.animations, clipName);
      if (!clip) throw new Error(`it has no animation called "${clipName}" (character.json → model → clips → ${use})`);
      // The recordings also set every bone's size each frame (always to 1). Left in, that would undo the
      // slimmer arms and legs of character.json → model → limbThickness.
      clip.tracks = clip.tracks.filter((track) => !track.name.endsWith('.scale'));
      clips.set(use, clip);
    }
    const size = new THREE.Box3().setFromObject(file.scene).getSize(new THREE.Vector3());
    return { body: file.scene, clips, standingHeightMetres: size.y };
  } catch (problem) {
    console.warn(`The player's model ${model.file} could not be used, so the box figure is shown instead:`, problem);
    return null;
  }
}

// These animations are stepped by the distance walked, so the feet do not slide over the ground.
const FOLLOWS_THE_STRIDE: ReadonlySet<ClipUse> = new Set<ClipUse>(['walking', 'jogging', 'sprinting', 'swimming']);
// In these the model sits; its hips are then put where the box figure's hips would be, which is what a seat is measured against.
const IS_SEATED: ReadonlySet<ClipUse> = new Set<ClipUse>(['sitting', 'astride', 'resting']);

export function buildModelFigure(loaded: LoadedCharacterModel, looks: CharacterLooks): CharacterFigure {
  const bodyType = character.options.bodyTypes.find((option) => option.id === looks.bodyType) ?? character.options.bodyTypes[0];
  const height = bodyType.heightMetres;

  const group = new THREE.Group();
  // A plain copy would share the skeleton with the original; this one gets bones of its own.
  const body = cloneWithSkeleton(loaded.body);
  const toHeight = height / loaded.standingHeightMetres;
  // Slim, heavy, kid: the same body made narrower or wider, as for the box figure.
  body.scale.set(toHeight * bodyType.widthScale, toHeight, toHeight * bodyType.widthScale);
  body.rotation.y = -THREE.MathUtils.degToRad(model.facesDegrees);
  group.add(body);

  const outfitId = looks.outfit ?? character.defaults.outfit;
  const outfit = model.outfits[outfitId];
  if (!outfit) throw new Error(`character.json → model → outfits has no entry for the outfit "${outfitId}"`);
  /** The colour a part takes: one of the player's own choices, or the shoe colour everyone has. */
  const colourOf = (wears: (typeof outfit.paint)[number]['wears']) => new THREE.Color(colourHex(wears === 'shoeColour' ? character.figure.shoeColour : looks[wears]));
  const sameBone = (bone: THREE.Bone, nameInFile: string) => bone.name.startsWith(THREE.PropertyBinding.sanitizeNodeName(nameInFile));

  // The file holds a bare mannequin. Each part of its surface follows one bone most, and that bone says what
  // the part is: skin, or cloth lying tight on the body (the outfit's paint). The colours are written onto a
  // copy of the shape, so this figure can wear the player's own choices.
  const ownShapes: THREE.BufferGeometry[] = [];
  const headSize = new THREE.Box3();
  let skeleton: THREE.Skeleton | null = null;
  const corner = new THREE.Vector3();
  body.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    object.castShadow = true;
    // A skinned shape is tested for being in view by where it stood in the file, not where its bones have taken it.
    object.frustumCulled = false;
    skeleton = object.skeleton;
    const bones = object.skeleton.bones;
    const colourOfBone = bones.map((bone) => {
      const part = outfit.paint.find((option) => option.bones.some((boneName) => sameBone(bone, boneName)));
      return part ? colourOf(part.wears) : null;
    });
    const headBoneNumber = bones.findIndex((bone) => sameBone(bone, model.headBone));

    const shape = object.geometry.clone();
    const places = shape.getAttribute('position');
    const bonesOfCorner = shape.getAttribute('skinIndex');
    const pullOfBones = shape.getAttribute('skinWeight');
    const colours = new Float32Array(places.count * 3);
    for (let cornerNumber = 0; cornerNumber < places.count; cornerNumber++) {
      // Up to four bones pull on a corner; the one that pulls hardest decides what it is.
      let strongest = 0;
      for (let slot = 1; slot < pullOfBones.itemSize; slot++) {
        if (pullOfBones.getComponent(cornerNumber, slot) > pullOfBones.getComponent(cornerNumber, strongest)) strongest = slot;
      }
      const boneNumber = bonesOfCorner.getComponent(cornerNumber, strongest);
      const colour = colourOfBone[boneNumber];
      if (!colour) throw new Error(`character.json → model → outfits → ${outfitId} → paint says nothing about the bone "${bones[boneNumber].name}"`);
      colour.toArray(colours, cornerNumber * 3);
      if (boneNumber === headBoneNumber) headSize.expandByPoint(corner.fromBufferAttribute(places, cornerNumber));
    }
    shape.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    object.geometry = shape;
    // The same plain material as the box figures, so the player is lit like everyone else in the street.
    object.material = figureMaterial;
    ownShapes.push(shape);
  });
  if (skeleton === null) throw new Error(`The model ${model.file} has no skinned body`);
  const bonesOfBody = (skeleton as THREE.Skeleton).bones;
  const boneInverses = (skeleton as THREE.Skeleton).boneInverses;

  /**
   * Fixes a thing to a bone so it moves with that part of the body. `placedInFile` says where the thing
   * belongs on the model as it stands in the file; the bone needs the same place seen from itself.
   */
  function fixToBone(thing: THREE.Object3D, boneName: string, placedInFile: THREE.Matrix4): void {
    const boneNumber = bonesOfBody.findIndex((bone) => sameBone(bone, boneName));
    if (boneNumber < 0) throw new Error(`The model has no bone called "${boneName}" (character.json → model)`);
    boneInverses[boneNumber].clone().multiply(placedInFile).decompose(thing.position, thing.quaternion, thing.scale);
    bonesOfBody[boneNumber].add(thing);
  }

  // Everything added to the bare body: hair, eyes and loose cloth. Thrown away with the figure.
  const addedParts: THREE.Mesh[] = [];

  // Hair (or cap) and eyes, the same ones the box figure wears, fixed to the head bone so they nod and turn with it.
  if (headSize.isEmpty()) throw new Error(`No part of the model follows a head bone called "${model.headBone}" (character.json → model → headBone)`);
  {
    const size = headSize.getSize(new THREE.Vector3());
    // The box figure's head is a ball. This head is taller than wide and longer front to back than side to side,
    // so the ball is fitted into its top and squeezed to the skull's width and length.
    const headRadius = (size.x + size.z) / 4;
    const middleOfSkull = headSize.getCenter(new THREE.Vector3()).setY(headSize.max.y - headRadius);
    const squeezedToSkull = new THREE.Matrix4().makeScale(size.x / 2 / headRadius, 1, size.z / 2 / headRadius);
    // The box figure's parts face north (-z); the model in the file faces the other way round.
    const placedInFile = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(model.facesDegrees)).multiply(squeezedToSkull).setPosition(middleOfSkull);
    const onHead = new THREE.Group();
    const headParts = buildFaceAndHair(looks, headRadius);
    onHead.add(...headParts);
    addedParts.push(...headParts);
    fixToBone(onHead, model.headBone, placedInFile);
  }

  // Loose cloth: what hangs away from the body and so cannot be painted on it. A kurta's skirt, a saree or a
  // lungi is a tube round the legs; a dupatta or pallu is made of flat slabs. Each hangs stiffly from one bone.
  for (const cloth of outfit.cloths) {
    const material = new THREE.MeshLambertMaterial({ color: colourOf(cloth.wears) });
    const placedInFile = new THREE.Matrix4();
    let shape: THREE.BufferGeometry;
    if (cloth.shape === 'tube') {
      const heightMetres = cloth.topMetres - cloth.bottomMetres;
      const sidesOfTube = 16;
      shape = new THREE.CylinderGeometry(cloth.topWidthMetres / 2, cloth.bottomWidthMetres / 2, heightMetres, sidesOfTube);
      placedInFile.makeScale(1, 1, cloth.depthShare).setPosition(0, cloth.bottomMetres + heightMetres / 2, 0);
    } else {
      shape = new THREE.BoxGeometry(cloth.widthMetres, cloth.heightMetres, cloth.thicknessMetres);
      // In the file the figure's own left is +x; a turn about the front-to-back line by a negative angle tips the top that way.
      placedInFile.makeRotationZ(-THREE.MathUtils.degToRad(cloth.leanToLeftDegrees ?? 0)).setPosition(cloth.leftMetres, cloth.upMetres, cloth.frontMetres);
    }
    const piece = new THREE.Mesh(shape, material);
    piece.castShadow = true;
    addedParts.push(piece);
    fixToBone(piece, cloth.bone, placedInFile);
  }

  // The mannequin has a bodybuilder's arms and legs; an ordinary person's are thinner. A bone lies along its
  // own up-and-down line, so squeezing the other two lines thins the limb without shortening it.
  for (const limb of model.limbThickness) {
    for (const bone of bonesOfBody) {
      if (sameBone(bone, limb.bone)) bone.scale.set(limb.share, 1, limb.share);
    }
  }

  const hips = body.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(model.hipBone));
  if (!hips) throw new Error(`The model has no bone called "${model.hipBone}" (character.json → model → hipBone)`);
  const hipsNow = new THREE.Vector3();
  /** How high the hips are above the figure's own spot right now. */
  const hipsHeight = () => {
    body.updateMatrixWorld(true);
    return group.worldToLocal(hips.getWorldPosition(hipsNow)).y;
  };
  const standingHipHeight = hipsHeight();

  const mixer = new THREE.AnimationMixer(body);
  const actions = new Map([...loaded.clips].map(([use, clip]) => [use, mixer.clipAction(clip)]));
  const clock = new THREE.Clock();
  let pose: FigurePose | null = null;
  let isSwimming = false;
  let playing: ClipUse | null = null;

  return {
    group,
    hipHeightMetres: standingHipHeight,
    heightMetres: height,
    setPose(newPose) {
      pose = newPose;
    },
    setSwimming(nowSwimming) {
      isSwimming = nowSwimming;
    },
    showHand() {
      // Only people in the street hold a hand out to the traffic; the player never does.
    },
    animate(stridePhase, effort) {
      // effort: 0 standing, up to 1 walking, up to 2 jogging, above that sprinting (see CharacterFigure).
      const onFoot: ClipUse = effort <= 0 ? 'standing' : effort <= 1 ? 'walking' : effort <= 2 ? 'jogging' : 'sprinting';
      const use: ClipUse = pose ?? (isSwimming ? (effort > 0 ? 'swimming' : 'floating') : onFoot);
      const action = actions.get(use)!;
      if (use !== playing) {
        action.reset().play();
        if (playing) action.crossFadeFrom(actions.get(playing)!, model.blendSeconds, false);
        playing = use;
      }
      if (FOLLOWS_THE_STRIDE.has(use)) {
        // A full turn of stridePhase is two strides, which is one round of a walking animation.
        const shareOfRound = (((stridePhase / (2 * Math.PI)) % 1) + 1) % 1;
        action.timeScale = 0;
        action.time = shareOfRound * action.getClip().duration;
      } else {
        // Pushing a thela only moves the arms and legs while the thela moves.
        action.timeScale = use === 'pushing' && effort <= 0 ? 0 : 1;
      }
      mixer.update(clock.getDelta());

      // Sitting: hips where the box figure's would be. Swimming: the figure's spot is the middle of the body, as for the box figure.
      body.position.y = 0;
      if (IS_SEATED.has(use)) body.position.y = standingHipHeight - hipsHeight();
      else if (isSwimming) body.position.y = -hipsHeight();
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(body);
      for (const shape of ownShapes) shape.dispose();
      for (const part of addedParts) {
        part.geometry.dispose();
        (part.material as THREE.Material).dispose();
      }
    },
  };
}
