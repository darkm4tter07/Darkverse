// What the people model (public/models/people.glb) is made of: shared by the tool that
// models it (tools/models/people-and-animals/people.py) and the code that draws it (peopleDrawing.ts).

export const PEOPLE_FILE = 'models/people.glb';

/** The skeleton in the model file, in the order it numbers its bones. Left and right are the person's own. */
export const MODEL_BONES = ['hips', 'spine', 'head', 'armLeft', 'armRight', 'foreLeft', 'foreRight', 'thighLeft', 'thighRight', 'shinLeft', 'shinRight'] as const;
/** The hands get their bones when the model is loaded (hands.ts). */
export const BONES = [...MODEL_BONES, 'handLeft', 'handRight'] as const;
export type Bone = (typeof BONES)[number];
export const BONE_PARENTS: Record<Bone, Bone | null> = {
  hips: null,
  spine: 'hips',
  head: 'spine',
  armLeft: 'spine',
  armRight: 'spine',
  foreLeft: 'armLeft',
  foreRight: 'armRight',
  thighLeft: 'hips',
  thighRight: 'hips',
  shinLeft: 'thighLeft',
  shinRight: 'thighRight',
  handLeft: 'foreLeft',
  handRight: 'foreRight',
};

/** The parts a person is painted by. Each person gives every part a colour, or leaves it out (no cap, no bag). */
export const BODY_PARTS = ['skin', 'top', 'legs', 'accent', 'shoes', 'eyeWhites', 'eyes', 'lips', 'hairShort', 'hairLong', 'cap', 'moustache', 'gamchha', 'bag'] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

/** What each part is made of: kinds from data/config/surfaces.json. */
export const PART_SURFACES: Record<BodyPart, string> = {
  skin: 'skin',
  top: 'worn-cloth',
  legs: 'worn-cloth',
  accent: 'worn-cloth',
  shoes: 'rubber',
  eyeWhites: 'glass',
  eyes: 'glass',
  lips: 'skin',
  hairShort: 'hair',
  hairLong: 'hair',
  cap: 'worn-cloth',
  moustache: 'hair',
  gamchha: 'cloth',
  bag: 'cloth',
};

/** The height the model was made at; a figure is stretched from here to its own height. */
export const MODEL_HEIGHT_METRES = 1.67;
