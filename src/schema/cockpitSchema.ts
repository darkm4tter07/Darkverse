// data/config/cockpits.json: what the player sees through the driver's eyes in each vehicle.

import * as z from 'zod';
import { colourName, metres, note, positiveMetres, schemaPointer, share } from './common';

const spot = z.tuple([z.number(), z.number(), z.number()]).meta({ description: '[along, up, across] in metres: front, up and the driver’s right are +.' });
const corners = z.array(z.tuple([z.number(), z.number()])).min(3);
const leanDegrees = z.number().min(-180).max(180).optional().meta({ description: 'Leans it: positive = its top goes towards the rear, negative = towards the front.' });

const cockpitPart = z.discriminatedUnion('shape', [
  z.strictObject({ shape: z.literal('block'), colour: colourName, middle: spot, size: z.tuple([positiveMetres, positiveMetres, positiveMetres]), roundMetres: metres.optional(), leanDegrees, turnDegrees: z.number().optional().meta({ description: 'Turns it to the right, seen from above.' }), note }).meta({ description: 'A box; roundMetres takes the edges off.' }),
  z.strictObject({ shape: z.literal('pipe'), colour: colourName, through: z.array(spot).min(2), radiusMetres: positiveMetres, note }).meta({ description: 'A round bar, bent smoothly through every spot listed.' }),
  z.strictObject({ shape: z.literal('pulled'), colour: colourName, outline: corners, across: z.tuple([z.number(), z.number()]), roundMetres: metres.optional(), note }).meta({ description: 'An outline seen from the side, as [along, up] corners, pulled across the vehicle from one side to the other: a dashboard, a bonnet, a roof.' }),
  z.strictObject({ shape: z.literal('sheet'), colour: colourName, middle: spot, outline: corners, holes: z.array(corners).optional(), thicknessMetres: positiveMetres, roundMetres: metres.optional(), leanDegrees, note }).meta({ description: 'Cut out of a sheet that faces the driver: the outline and its holes are [across, up] corners, measured from middle.' }),
  z.strictObject({ shape: z.literal('ring'), colour: colourName, middle: spot, acrossMetres: positiveMetres, thicknessMetres: positiveMetres, leanDegrees, note }).meta({ description: 'A ring facing the driver, acrossMetres wide on the outside.' }),
  z.strictObject({ shape: z.literal('ball'), colour: colourName, middle: spot, size: z.tuple([positiveMetres, positiveMetres, positiveMetres]), note }),
]);
export type CockpitPart = z.infer<typeof cockpitPart>;

const dial = z.strictObject({
  face: z.string().meta({ description: 'A key of dialFaces.' }),
  middle: spot,
  size: z.tuple([positiveMetres, positiveMetres]).meta({ description: '[width, height] in metres.' }),
  leanDegrees,
});

const mirror = z.strictObject({
  middle: spot,
  size: z.tuple([positiveMetres, positiveMetres]).meta({ description: '[width, height] of the glass in metres.' }),
  roundMetres: positiveMetres,
  leanDegrees,
  turnDegrees: z.number().optional().meta({ description: 'Turns it to the right, seen from above.' }),
  shows: z.tuple([share, share]).meta({ description: 'Which part of the view behind it shows, from the far left (0) to the far right (1).' }),
});

/** What can be fixed to the vehicle, or to its steering. */
const fittings = {
  parts: z.array(cockpitPart),
  dials: z.array(dial).optional(),
  mirrors: z.array(mirror).optional(),
};

const cockpit = z.strictObject({
  note,
  eyes: z.strictObject({
    aboveSeatMetres: positiveMetres.meta({ description: 'Above the driver’s hips; above the ground for someone who walks behind a cart.' }),
    aheadOfSeatMetres: z.number(),
    fieldOfViewDegrees: z.number().min(20).max(110),
    tiltDegrees: z.number().min(5).max(120).meta({ description: 'Where the driver looks: 90 is level, less looks down at the road.' }),
  }),
  outsideStaysBehindMetres: z.number().optional().meta({ description: 'Of the vehicle as others see it (street-styles.json) only the parts that lie behind this stay, measured from its middle; the cockpit takes the place of the rest. Left out = all of it stays.' }),
  steering: z
    .strictObject({
      ...fittings,
      turnsTimes: z.number().positive().meta({ description: 'How many degrees it turns for each degree the front wheel does.' }),
      mostTurnDegrees: z.number().min(0).max(120).meta({ description: 'Never further than this: the hands stay where they hold it.' }),
      leanDegrees: z.number().min(-60).max(60).meta({ description: 'Handlebars only: how far the column they turn about leans back. A steering wheel turns about its own middle.' }),
    })
    .optional()
    .meta({ description: 'What turns with the handlebar or the steering wheel. Everything here is measured from the middle of the part marked driverHolds in street-styles.json, and a steering wheel’s parts lean with it.' }),
  ...fittings,
});
export type CockpitStyle = z.infer<typeof cockpit>;

const needleFace = z.strictObject({
  kind: z.literal('needle'),
  measures: z.enum(['speed', 'revs', 'still']).meta({ description: 'speed in km/h; revs as the engine turns; still = stands at stillAt (the game has no fuel to run out of).' }),
  stillAt: z.number().optional(),
  gears: z.number().int().positive().optional().meta({ description: 'For revs: how many times they climb and drop again on the way to top speed.' }),
  from: z.number(),
  to: z.number(),
  numberEvery: z.number().positive(),
  marksBetween: z.number().int().nonnegative(),
  hidesNumbers: z.boolean().optional(),
  redFrom: z.number().optional(),
  startDegrees: z.number().meta({ description: 'Where the lowest number is, clockwise from the top.' }),
  sweepDegrees: z.number().positive().meta({ description: 'How far round the highest number is from there.' }),
  label: z.string(),
  faceColour: colourName,
  markColour: colourName,
  needleColour: colourName,
});
const screenFace = z.strictObject({
  kind: z.literal('screen'),
  label: z.string(),
  bars: z.number().int().nonnegative().meta({ description: 'How many blocks the battery or fuel row has; 0 = none.' }),
  barsLit: z.number().int().nonnegative(),
  faceColour: colourName,
  markColour: colourName,
});
const fixedFace = z.strictObject({ kind: z.literal('fixed'), text: z.string(), faceColour: colourName, markColour: colourName }).meta({ description: 'A lit sign that never changes, like the fare meter of an auto nobody has hired.' });
export type DialFace = z.infer<typeof needleFace> | z.infer<typeof screenFace> | z.infer<typeof fixedFace>;

export const cockpitsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  drawing: z.strictObject({
    note,
    roundSides: z.number().int().min(6).max(64),
    pipeSides: z.number().int().min(5).max(32),
    pipeStepMetres: positiveMetres.meta({ description: 'A bent pipe gets a new piece this often.' }),
    cornerSteps: z.number().int().min(1).max(12),
    softEdgeDegrees: z.number().min(0).max(180).meta({ description: 'Faces that meet at less than this look like one smooth surface.' }),
    dialPixels: z.number().int().min(64).max(1024),
    dialGlow: z.strictObject({ day: share, night: share }).meta({ description: 'How brightly the dials light up by themselves.' }),
    needleSettleSeconds: z.number().positive().meta({ description: 'How slowly a needle follows.' }),
  }),
  mirrors: z.strictObject({
    note,
    pixels: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    everyFrames: z.number().int().positive(),
    fieldOfViewDegrees: z.number().min(5).max(90).meta({ description: 'From top to bottom.' }),
    seesMetres: positiveMetres,
    behindVehicleMetres: metres,
    upMetres: positiveMetres,
    tiltDegrees: z.number().min(45).max(135),
    plainColour: colourName.meta({ description: 'What a mirror looks like where the Graphics level draws no reflections.' }),
    tintShare: share.meta({ description: 'How much of the light a mirror gives back.' }),
  }),
  dialFaces: z.record(z.string(), z.discriminatedUnion('kind', [needleFace, screenFace, fixedFace])),
  cockpits: z.record(z.string(), cockpit).meta({ description: 'By vehicle, or by the body it borrows (street-styles.json → vehicleBodies); a vehicle’s own comes first. Drawn at the body’s size and stretched with it.' }),
});
