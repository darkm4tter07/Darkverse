// The player's 3D figure: simple low-poly shapes in the chosen colours, with arms and
// legs that swing while walking. The figure faces -z (north) before it's turned.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { character, colourHex } from '../config/worldConfig';
import type { CharacterLooks } from './characterLooks';

// Proportions, shoe and eye colours come from data/config/character.json → figure.
const { figure } = character;

function box(width: number, height: number, depth: number, colourName: string): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), new THREE.MeshLambertMaterial({ color: new THREE.Color(colourHex(colourName)) }));
  mesh.castShadow = true;
  return mesh;
}

// Each merged part carries its colours on its corners, so one material draws every figure.
export const figureMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });

/**
 * Joins the shapes directly inside `parent` into one shape. Every separate shape costs the
 * graphics card one instruction per frame; with a crowd on screen, 14 per person was too many
 * for a phone. Only parts that never move against each other can be joined.
 */
function joinPartsOf(parent: THREE.Group): void {
  const parts = parent.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh);
  const shapes = parts.map((part) => {
    part.updateMatrix();
    const shape = part.geometry.toNonIndexed().applyMatrix4(part.matrix);
    const colour = (part.material as THREE.MeshLambertMaterial).color;
    const cornerCount = shape.getAttribute('position').count;
    const colours = new Float32Array(cornerCount * 3);
    for (let corner = 0; corner < cornerCount; corner++) colour.toArray(colours, corner * 3);
    shape.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    part.geometry.dispose();
    (part.material as THREE.Material).dispose();
    return shape;
  });
  parent.remove(...parts);
  const joined = new THREE.Mesh(mergeGeometries(shapes), figureMaterial);
  for (const shape of shapes) shape.dispose();
  joined.castShadow = true;
  parent.add(joined);
}

/**
 * The eyes and the hair (or cap) for a head of this size, placed around the middle of the head and
 * facing north (-z) like the figure. Shared by the box figure and the 3D model figure.
 */
export function buildFaceAndHair(looks: CharacterLooks, headRadius: number): THREE.Mesh[] {
  const hairStyle = character.options.hairStyles.find((option) => option.id === looks.hairStyle) ?? character.options.hairStyles[0];
  const parts: THREE.Mesh[] = [];

  // Two dark eyes on the face, so it's clear which way the figure is looking.
  for (const side of [-1, 1]) {
    const eye = box(0.02, 0.02, 0.01, figure.eyeColour);
    eye.position.set(side * headRadius * 0.35, headRadius * 0.15, -headRadius * 0.95);
    parts.push(eye);
  }

  const hairMaterial = new THREE.MeshLambertMaterial({ color: new THREE.Color(colourHex(looks.hairColour)) });
  if (hairStyle.shape === 'short' || hairStyle.shape === 'long') {
    // A flattened cap of hair over the top and back of the head.
    const hair = new THREE.Mesh(new THREE.SphereGeometry(headRadius * 1.08, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMaterial);
    hair.position.set(0, headRadius * 0.05, headRadius * 0.06);
    // Tipped back, so the hairline sits on the forehead and the back of the head is covered.
    hair.rotation.x = 0.45;
    hair.castShadow = true;
    parts.push(hair);
    if (hairStyle.shape === 'long') {
      const backHair = new THREE.Mesh(new THREE.BoxGeometry(headRadius * 1.8, headRadius * 2.4, headRadius * 0.5), hairMaterial);
      backHair.position.set(0, -headRadius * 0.7, headRadius * 0.75);
      backHair.castShadow = true;
      parts.push(backHair);
    }
  } else if (hairStyle.shape === 'cap') {
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(headRadius * 1.02, headRadius * 1.08, headRadius * 0.7, 12), hairMaterial);
    crown.position.y = headRadius * 0.55;
    const brim = new THREE.Mesh(new THREE.BoxGeometry(headRadius * 1.6, headRadius * 0.12, headRadius * 1.2), hairMaterial);
    brim.position.set(0, headRadius * 0.25, -headRadius * 1.1);
    parts.push(crown, brim);
  }
  return parts;
}

export type DrivingPose = 'sitting' | 'astride' | 'pushing';
/** Every pose in character.json → figure.poses: the driving ones, and resting (sitting still on a stool). */
export type FigurePose = DrivingPose | 'resting';

export interface CharacterFigure {
  group: THREE.Group;
  /** Height of the hips above the feet: where the figure meets a seat when sitting. */
  hipHeightMetres: number;
  /** Standing height, head included: where things shown above them go. */
  heightMetres: number;
  /** Moves the arms and legs. `stridePhase` grows as the player walks; `effort` is 0 standing, 1 walking, 2 jogging, 3 sprinting. */
  animate(stridePhase: number, effort: number): void;
  /** A driving pose from character.json → figure.poses, or null to stand and walk normally. */
  setPose(pose: FigurePose | null): void;
  /** Swimming: the body lies forward along the water, the arms go round and the legs kick. While swimming, the figure's own position is the middle of its body, not its feet. */
  setSwimming(isSwimming: boolean): void;
  /** Holds one arm straight out to the side, palm to the traffic: how people here ask a driver to let them cross. Null puts it down. */
  showHand(arm: 'left' | 'right' | null): void;
  dispose(): void;
}


export function buildCharacterFigure(looks: CharacterLooks): CharacterFigure {
  const bodyType = character.options.bodyTypes.find((option) => option.id === looks.bodyType) ?? character.options.bodyTypes[0];
  const height = bodyType.heightMetres;
  const width = bodyType.widthScale;

  const group = new THREE.Group();
  const body = new THREE.Group(); // Everything that bobs while walking.
  group.add(body);

  const hipHeight = height * figure.legShareOfHeight;
  const legLength = hipHeight;
  const legs = [-1, 1].map((side) => {
    // Each leg hangs from a hip joint, so turning the joint swings the whole leg.
    const hip = new THREE.Group();
    hip.position.set(side * height * figure.hipWidthShareOfHeight * width * 0.5, hipHeight, 0);
    const leg = box(0.13 * width, legLength - 0.06, 0.15 * width, looks.trouserColour);
    leg.position.y = -(legLength - 0.06) / 2;
    const shoe = box(0.13 * width, 0.07, 0.24, figure.shoeColour);
    shoe.position.set(0, -legLength + 0.035, -0.04);
    hip.add(leg, shoe);
    body.add(hip);
    return hip;
  });

  const torsoLength = height * figure.torsoShareOfHeight;
  const torsoWidth = height * figure.shoulderWidthShareOfHeight * width;
  const torso = box(torsoWidth, torsoLength, 0.2 * width, looks.shirtColour);
  torso.position.y = hipHeight + torsoLength / 2;
  body.add(torso);

  const shoulderHeight = hipHeight + torsoLength - 0.04;
  const armLength = height * figure.armShareOfHeight;
  const arms = [-1, 1].map((side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (torsoWidth / 2 + 0.05 * width), shoulderHeight, 0);
    const sleeve = box(0.09 * width, armLength * 0.45, 0.1 * width, looks.shirtColour);
    sleeve.position.y = -armLength * 0.225;
    const forearm = box(0.075 * width, armLength * 0.55, 0.08 * width, looks.skinColour);
    forearm.position.y = -armLength * 0.45 - armLength * 0.275;
    shoulder.add(sleeve, forearm);
    body.add(shoulder);
    return shoulder;
  });

  const headRadius = height * figure.headRadiusShareOfHeight;
  const neck = box(0.07, 0.06, 0.07, looks.skinColour);
  neck.position.y = hipHeight + torsoLength + 0.03;
  const head = new THREE.Mesh(new THREE.SphereGeometry(headRadius, 12, 10), new THREE.MeshLambertMaterial({ color: new THREE.Color(colourHex(looks.skinColour)) }));
  head.castShadow = true;
  head.position.y = hipHeight + torsoLength + 0.06 + headRadius;
  body.add(neck, head);

  // Eyes and hair are made around the middle of the head; here they are lifted to where this figure's head is.
  for (const part of buildFaceAndHair(looks, headRadius)) {
    part.position.y += head.position.y;
    body.add(part);
  }

  // A leg, an arm, and everything on the trunk each become one shape: 5 per person.
  for (const movingTogether of [...legs, ...arms, body]) joinPartsOf(movingTogether);

  let pose: FigurePose | null = null;
  let isSwimming = false;
  let shownHand: 'left' | 'right' | null = null;
  return {
    group,
    hipHeightMetres: hipHeight,
    heightMetres: height,
    setPose(newPose) {
      pose = newPose;
    },
    showHand(arm) {
      shownHand = arm;
    },
    setSwimming(nowSwimming) {
      isSwimming = nowSwimming;
      if (!nowSwimming) {
        body.rotation.x = 0;
        body.position.set(0, 0, 0);
        for (const shoulder of arms) shoulder.rotation.z = 0;
      }
    },
    animate(stridePhase, effort) {
      if (isSwimming) {
        // Leaning the body forward about its feet would throw the head far ahead of where the player is;
        // sliding it back and down by half its length keeps the middle of the body on the spot instead.
        const lean = figure.swimming.leanRadians;
        body.rotation.x = -lean;
        body.position.set(0, (-height / 2) * Math.cos(lean), (height / 2) * Math.sin(lean));
        // Front crawl: each arm goes right round, half a turn after the other; the legs kick opposite each other.
        // The turn is backwards (negative), so a hand reaches forward through the air and pulls back through the water.
        arms[0].rotation.x = -stridePhase;
        arms[1].rotation.x = -stridePhase + Math.PI;
        const kick = Math.sin(stridePhase * 2) * figure.swimming.kickRadians;
        legs[0].rotation.x = kick;
        legs[1].rotation.x = -kick;
        return;
      }
      const posed = pose ? figure.poses[pose] : null;
      // Legs swing opposite each other; each arm swings with the opposite leg, like real walking.
      // Effort tops out at 3 (sprinting); beyond that the limbs would swing past natural.
      const swing = Math.sin(stridePhase) * figure.swingRadians * Math.min(effort, 3);
      // A positive turn about x swings a hanging limb forward (towards -z, the face).
      if (posed?.legRadians != null) {
        for (const hip of legs) hip.rotation.x = posed.legRadians;
      } else {
        legs[0].rotation.x = swing;
        legs[1].rotation.x = -swing;
      }
      if (posed) {
        for (const shoulder of arms) shoulder.rotation.x = posed.armRadians;
      } else {
        arms[0].rotation.x = -swing * 0.8;
        arms[1].rotation.x = swing * 0.8;
      }
      // A turn about z lifts a hanging arm sideways: towards -x (the left arm's side) when negative.
      arms[0].rotation.z = shownHand === 'left' ? -figure.raisedHandRadians : 0;
      arms[1].rotation.z = shownHand === 'right' ? figure.raisedHandRadians : 0;
      // The lifted arm stays out straight; only the other one swings with the walk.
      if (shownHand) arms[shownHand === 'left' ? 0 : 1].rotation.x = 0;
      const isSeated = posed?.legRadians != null;
      body.position.y = isSeated ? 0 : Math.abs(Math.cos(stridePhase)) * 0.03 * Math.min(effort, 3);
    },
    dispose() {
      group.traverse((object) => {
        // The material is shared by every figure, so only the shape is thrown away.
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
    },
  };
}
