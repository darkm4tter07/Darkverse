// A person: their size, their clothes and colours, and how their joints turn while they walk, sit,
// drive or swim. The body itself is modelled in public/models/people.glb and drawn, with everybody
// else's, by peopleDrawing.ts. A figure faces -z (north) before it's turned.

import * as THREE from 'three';
import { character, colourHex } from '../config/worldConfig';
import { holdOn, type Holds } from './armReach';
import type { CharacterLooks } from './characterLooks';
import { hasOutfit, hipJointHeightMetres, PersonBody } from './peopleDrawing';
import { BODY_PARTS, MODEL_HEIGHT_METRES, type BodyPart } from './peopleParts';

// Colours everyone shares, how far joints turn, and the poses come from data/config/character.json → figure.
const { figure } = character;

export type DrivingPose = 'sitting' | 'lowSeat' | 'astride' | 'pushing';
/** Every pose in character.json → figure.poses: the driving ones, and those of people who sit without driving. */
export type FigurePose = DrivingPose | 'resting' | 'passenger' | 'pillion' | 'searched' | 'searching';

/** The player's choices, and the extras only the people of the colony have. */
export interface FigureLooks extends CharacterLooks {
  /** Dupatta, saree blouse, collar. */
  accentColour?: string;
  hasMoustache?: boolean;
  gamchhaColour?: string | null;
  bagColour?: string | null;
}

export interface CharacterFigure {
  group: THREE.Group;
  /** Height of the hips above the feet: where the figure meets a seat when sitting. */
  hipHeightMetres: number;
  /** Standing height, head included: where things shown above them go. */
  heightMetres: number;
  /** Moves the arms and legs. `stridePhase` grows as the player walks; `effort` is 0 standing, 1 walking, 2 jogging, 3 sprinting. */
  /** `idle`: for someone who may be standing about: their own clock, and whether they are talking with others. Left out, they stand perfectly still. */
  animate(stridePhase: number, effort: number, idle?: { seconds: number; isInCompany: boolean }): void;
  /** Hides the head and chest from the camera, for looking out through this person's own eyes: the arms, the lap and the legs stay. */
  lookOut(isLookingOut: boolean): void;
  /** A pose from character.json → figure.poses, or null to stand and walk normally. `holds`: what the hands close round, for someone driving. */
  setPose(pose: FigurePose | null, holds?: Holds): void;
  /** How far into the pose they are: 0 = still standing up straight, 1 = fully in it. For sitting down and getting up. */
  setPoseShare(share: number): void;
  /** Swimming: the body lies forward along the water, the arms go round and the legs kick. While swimming, the figure's own position is the middle of its body, not its feet. */
  setSwimming(isSwimming: boolean): void;
  /** In the air: 0 = feet on the ground, 1 = fully in the jumping pose. */
  setJumping(share: number): void;
  /** 0 = standing upright, 1 = fully crouched. */
  setCrouching(share: number): void;
  /** Holds one arm straight out to the side, palm to the traffic: how people here ask a driver to let them cross. Null puts it down. */
  showHand(arm: 'left' | 'right' | null): void;
}

/** The colour of each part of a person; null = they don't have it. */
function coloursOf(looks: FigureLooks): Float32Array {
  const hairShape = (character.options.hairStyles.find((option) => option.id === looks.hairStyle) ?? character.options.hairStyles[0]).shape;
  const colourOfPart: Record<BodyPart, string | null> = {
    skin: looks.skinColour,
    top: looks.shirtColour,
    legs: looks.trouserColour,
    accent: looks.accentColour ?? figure.accentColour,
    shoes: figure.shoeColour,
    eyeWhites: figure.eyeWhiteColour,
    eyes: figure.eyeColour,
    lips: figure.lipsColour,
    // Hair shows under a cap, at the sides and the back.
    hairShort: hairShape === 'short' || hairShape === 'cap' ? looks.hairColour : null,
    hairLong: hairShape === 'long' ? looks.hairColour : null,
    cap: hairShape === 'cap' ? figure.capColour : null,
    moustache: looks.hasMoustache ? looks.hairColour : null,
    gamchha: looks.gamchhaColour ?? null,
    bag: looks.bagColour ?? null,
  };
  const colours = new Float32Array(BODY_PARTS.length * 4);
  BODY_PARTS.forEach((part, index) => {
    const colourName = colourOfPart[part];
    if (!colourName) return;
    new THREE.Color(colourHex(colourName)).toArray(colours, index * 4);
    colours[index * 4 + 3] = 1;
  });
  return colours;
}

/** `heightShare` makes the figure shorter or taller than its body type says (npc-types.json → heightShare); the player's own is 1. */
export function buildCharacterFigure(looks: FigureLooks, heightShare = 1): CharacterFigure {
  const bodyType = character.options.bodyTypes.find((option) => option.id === looks.bodyType) ?? character.options.bodyTypes[0];
  if (!hasOutfit(looks.outfit)) throw new Error(`No outfit "${looks.outfit}" in the people model; see character.json → options → outfits`);
  const height = bodyType.heightMetres * heightShare;
  const width = bodyType.widthScale;
  const stretch = height / MODEL_HEIGHT_METRES;

  const group = new THREE.Group();
  const body = new PersonBody(looks.outfit, coloursOf(looks)); // Everything that bobs while walking.
  body.scale.set(width, stretch, width);
  group.add(body);
  const { joints } = body;
  // Heads differ far less in size than bodies: a child's is big for them, and a heavy man's isn't wider.
  const headSize = stretch ** figure.headSizeFollowsHeight;
  joints.head.scale.set(headSize / width, headSize / stretch, headSize / width);

  const legs = [
    { thigh: joints.thighLeft, shin: joints.shinLeft },
    { thigh: joints.thighRight, shin: joints.shinRight },
  ];
  const arms = [
    { upper: joints.armLeft, fore: joints.foreLeft, hand: joints.handLeft },
    { upper: joints.armRight, fore: joints.foreRight, hand: joints.handRight },
  ];

  let pose: FigurePose | null = null;
  let holds: Holds | null = null;
  let poseShare = 1;
  let isSwimming = false;
  let jumpingShare = 0;
  let crouchingShare = 0;
  let shownHand: 'left' | 'right' | null = null;
  const { walk } = figure;
  return {
    group,
    hipHeightMetres: hipJointHeightMetres() * stretch - figure.seatSinkMetres,
    heightMetres: height,
    lookOut(isLookingOut) {
      body.isLookingOut = isLookingOut;
    },
    setPose(newPose, newHolds) {
      pose = newPose;
      holds = newHolds ?? null;
      poseShare = 1;
      // Walking only swings the arms forward and back, so whatever else holding on did to them is undone here.
      for (const { fore, hand } of arms) {
        fore.rotation.set(0, 0, 0);
        hand.rotation.set(0, 0, 0);
      }
    },
    setPoseShare(share) {
      poseShare = share;
    },
    showHand(arm) {
      shownHand = arm;
    },
    setSwimming(nowSwimming) {
      isSwimming = nowSwimming;
      if (!nowSwimming) {
        body.rotation.x = 0;
        body.position.set(0, 0, 0);
      }
    },
    setJumping(share) {
      jumpingShare = share;
    },
    setCrouching(share) {
      crouchingShare = share;
    },
    animate(stridePhase, effort, idle) {
      if (isSwimming) {
        // Leaning the body forward about its feet would throw the head far ahead of where the player is;
        // sliding it back and down by half its length keeps the middle of the body on the spot instead.
        const lean = figure.swimming.leanRadians;
        body.rotation.x = -lean;
        body.position.set(0, (-height / 2) * Math.cos(lean), (height / 2) * Math.sin(lean));
        joints.spine.rotation.set(0, 0, 0);
        joints.head.rotation.set(0, 0, 0);
        // Front crawl: each arm goes right round, half a turn after the other; the legs kick opposite each other.
        // The turn is backwards (negative), so a hand reaches forward through the air and pulls back through the water.
        const kick = Math.sin(stridePhase * 2) * figure.swimming.kickRadians;
        arms.forEach(({ upper, fore }, side) => {
          upper.rotation.set(-stridePhase + side * Math.PI, 0, 0);
          fore.rotation.x = walk.elbowRadians;
        });
        legs.forEach(({ thigh, shin }, side) => {
          thigh.rotation.x = side === 0 ? kick : -kick;
          shin.rotation.x = -figure.swimming.kickRadians / 2;
        });
        return;
      }
      const posed = pose ? figure.poses[pose] : null;
      const armsPosed = posed && 'armRadians' in posed ? posed : null;
      const drivingPose = posed && 'elbowsOut' in posed ? posed : null;
      // Effort tops out at 3 (sprinting); beyond that the limbs would swing past natural.
      const strength = Math.min(effort, 3);
      // Grows slower than the effort: a sprinter's legs open about twice as far as a walker's, not three times.
      // Below a walk the steps close up evenly to nothing, so stopping is not a snap to attention.
      const upToAWalk = Math.min(1, strength);
      const opening = walk.swingRadians * upToAWalk * (1 + Math.max(0, strength - 1) * walk.swingGrowsPerEffort);
      const isSeated = posed?.legRadians != null;

      legs.forEach(({ thigh, shin }, side) => {
        // Legs swing opposite each other. A positive turn about x swings a hanging limb forward (towards -z, the face).
        const legPhase = stridePhase + side * Math.PI;
        thigh.rotation.x = posed?.legRadians ?? Math.sin(legPhase) * opening + upToAWalk * walk.leanIntoRadians;
        thigh.rotation.z = (side === 0 ? -1 : 1) * (posed?.legsOutRadians ?? 0);
        // The knee folds while its leg comes forward, or the foot would scrape the ground.
        shin.rotation.x = isSeated ? -posed.kneeRadians : -Math.max(0, Math.cos(legPhase)) * opening * walk.kneeShareOfSwing - upToAWalk * walk.leanIntoRadians;
      });
      arms.forEach(({ upper, fore }, side) => {
        // Each arm swings with the opposite leg, like real walking.
        const swing = -Math.sin(stridePhase + side * Math.PI) * opening * walk.armShareOfSwing;
        const isShown = shownHand === (side === 0 ? 'left' : 'right');
        // A turn about z lifts a hanging arm sideways: towards -x (the left arm's side) when negative.
        const lift = isShown ? figure.raisedHandRadians : (armsPosed?.armsOutRadians ?? walk.armsOutRadians);
        // The lifted arm stays out straight; only the other one swings with the walk.
        upper.rotation.set(isShown ? 0 : (armsPosed?.armRadians ?? swing), 0, side === 0 ? -lift : lift);
        fore.rotation.x = isShown ? 0 : (armsPosed?.elbowRadians ?? walk.elbowRadians * (1 + Math.max(0, strength - 1) * walk.elbowGrowsPerEffort) + Math.max(0, swing) * 0.5);
      });
      // The shoulders turn against the hips, and the head stays facing ahead.
      const twist = isSeated ? 0 : Math.sin(stridePhase) * walk.twistRadians * strength;
      const lean = isSeated ? 0 : -Math.max(0, strength - 1) * walk.leanPerEffortRadians;
      joints.spine.rotation.set(lean, twist, 0);
      joints.head.rotation.set(-lean, -twist, 0);
      const { standing } = figure;
      const stillness = idle && !posed ? 1 - upToAWalk : 0;
      if (idle && stillness > 0) {
        // Nobody stands like a statue: the weight goes from leg to leg, the head looks about, and in company the hands talk.
        const turn = (secondsPerTurn: number) => Math.sin((idle.seconds * 2 * Math.PI) / secondsPerTurn);
        const sway = turn(standing.swaySeconds) * standing.swayRadians * stillness;
        joints.spine.rotation.z = sway;
        joints.spine.rotation.y += sway;
        joints.head.rotation.y += turn(standing.lookSeconds) * turn(standing.lookSeconds * 2.6) * standing.lookRadians * stillness * (idle.isInCompany ? 0.4 : 1);
        if (idle.isInCompany && !shownHand) {
          // One hand at a time, and only now and then.
          const talking = Math.max(0, turn(standing.gestureSeconds * 3.1)) * stillness;
          const side = turn(standing.gestureSeconds * 7) > 0 ? 0 : 1;
          arms[side].upper.rotation.x += talking * standing.gestureRadians * 0.35;
          arms[side].fore.rotation.x += talking * standing.gestureRadians * (0.8 + 0.2 * turn(standing.gestureSeconds));
          joints.head.rotation.x += turn(standing.gestureSeconds * 1.3) * standing.nodRadians * stillness;
        }
      }
      body.position.y = isSeated ? 0 : figure.feetAboveGroundMetres - Math.abs(Math.cos(stridePhase)) * walk.bobMetres * strength;
      body.position.z = 0;
      if (holds && drivingPose) holdOn(body, holds, drivingPose);
      body.handsClosed = holds && poseShare === 1 ? 1 : 0;
      if (posed && poseShare < 1) {
        // Standing is every joint straight, so part-way there is every joint turned part of the way.
        for (const { rotation } of Object.values(joints)) rotation.set(rotation.x * poseShare, rotation.y * poseShare, rotation.z * poseShare);
      }
      if (crouchingShare > 0) {
        const { thighRadians, kneeRadians, leanRadians, swingShare } = figure.crouching;
        const [thighNow, shinNow] = [thighRadians * crouchingShare, (kneeRadians - thighRadians) * crouchingShare];
        for (const { thigh, shin } of legs) {
          thigh.rotation.x = thighNow + thigh.rotation.x * THREE.MathUtils.lerp(1, swingShare, crouchingShare);
          shin.rotation.x = shin.rotation.x * THREE.MathUtils.lerp(1, swingShare, crouchingShare) - kneeRadians * crouchingShare;
        }
        joints.spine.rotation.x -= leanRadians * crouchingShare;
        joints.head.rotation.x += leanRadians * crouchingShare;
        // Thigh and shin are each about half the leg. Bent, they reach less far down, and the feet land ahead of the hips: the body sinks and moves back by that.
        const halfLeg = (hipJointHeightMetres() * stretch) / 2;
        body.position.y -= halfLeg * (2 - Math.cos(thighNow) - Math.cos(shinNow));
        body.position.z = halfLeg * (Math.sin(thighNow) - Math.sin(shinNow));
      }
      if (jumpingShare > 0) {
        const { frontThighRadians, frontKneeRadians, backThighRadians, backKneeRadians, armRadians, armsOutRadians } = figure.jumping;
        // From whatever the walk had them doing into the jump and back, or landing would be a snap.
        const towards = (now: number, inTheAir: number) => THREE.MathUtils.lerp(now, inTheAir, jumpingShare);
        legs.forEach(({ thigh, shin }, side) => {
          thigh.rotation.x = towards(thigh.rotation.x, side === 0 ? frontThighRadians : backThighRadians);
          shin.rotation.x = towards(shin.rotation.x, -(side === 0 ? frontKneeRadians : backKneeRadians));
        });
        arms.forEach(({ upper }, side) => {
          upper.rotation.x = towards(upper.rotation.x, armRadians);
          upper.rotation.z = towards(upper.rotation.z, side === 0 ? -armsOutRadians : armsOutRadians);
        });
      }
    },
  };
}
