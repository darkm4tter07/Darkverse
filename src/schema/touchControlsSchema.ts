// data/config/touch-controls.json: the controls on phones and tablets, and what the player can choose about them.

import * as z from 'zod';
import { note, schemaPointer, share } from './common';

const option = <Ids extends [string, ...string[]]>(ids: Ids) => z.array(z.strictObject({ id: z.enum(ids), label: z.string() })).min(1);

export const touchControlsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  choices: z.strictObject({
    walkWith: option(['stick', 'arrows']).meta({ description: 'On foot. The stick comes to wherever the thumb lands; the arrows stay put.' }),
    sprintWith: option(['hold', 'tap', 'push']).meta({ description: 'hold: only while the button is held. tap: once to start, once to stop. push: no button, the stick pushed all the way.' }),
    steerWith: option(['arrows', 'slider', 'wheel']).meta({ description: 'In everything but two-wheelers, which always have the arrows (driving.json → bodyLean → twoWheelers). Gas and brake are always pedals on the right.' }),
    buttonSize: z.array(z.strictObject({ id: z.string(), label: z.string(), scale: z.number().positive() })).min(1),
  }),
  stick: z.strictObject({
    note,
    reachPixels: z.number().positive().meta({ description: 'How far the thumb moves from where it landed for a full push.' }),
    ignoreBelowShare: share.meta({ description: 'Smaller pushes than this do nothing: a resting thumb is never quite still.' }),
    runFromShare: share.meta({ description: 'With sprintWith = push, pushed at least this far the player sprints.' }),
    fineSteeringPower: z.number().min(1).meta({ description: 'For the slider: 1 = steers evenly over the whole push, higher = gentler near the middle.' }),
  }),
  arrows: z.strictObject({ ignoreBelowPixels: z.number().nonnegative().meta({ description: 'A thumb this close to the middle of the arrows presses none of them.' }) }),
  wheel: z.strictObject({ fullTurnDegrees: z.number().positive().meta({ description: 'How far the wheel is turned for full steering.' }) }),
  text: z.strictObject({ sprintButton: z.string(), jumpButton: z.string(), crouchButton: z.string() }).meta({ description: 'Read out by screen readers; the buttons themselves are pictures.' }),
});

export type TouchControls = z.infer<typeof touchControlsSchema>;
