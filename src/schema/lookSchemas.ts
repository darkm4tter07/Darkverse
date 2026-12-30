// How things look close up and through the camera: data/config/surfaces.json and data/config/camera-look.json.

import * as z from 'zod';
import { colourName, note, positiveMetres, metres, range, schemaPointer, share } from './common';

const number = z.number();
const positive = z.number().positive();

const picturePart = z.strictObject({
  pattern: z
    .enum(['clouds', 'grains', 'cells', 'cracks', 'weave', 'folds', 'ridges', 'scratches', 'blocks', 'slabs'])
    .meta({ description: 'clouds = soft lumps, grains = sand, cells = pebbles, cracks = a net of cracks, weave = threads, folds = cloth folds, ridges = long grain running up, scratches = fine lines, blocks = cut stones laid like bricks (across = how many rows, an even number), slabs = square stones side by side.' }),
  across: z.number().int().positive().meta({ description: 'How many of them fit across the picture.' }),
  strength: number.min(-1).max(1).meta({ description: 'Below 0 = pressed in instead of standing out.' }),
  into: z.enum(['both', 'height', 'shade']).meta({ description: 'Whether it shapes the surface, only colours it, or both.' }),
});

const surfaceKind = z.strictObject({
  note,
  tileMetres: positiveMetres.meta({ description: 'The picture repeats after this far.' }),
  bumpMetres: metres.meta({ description: 'From its deepest to its highest point: the normal map.' }),
  shadeVariation: share.meta({ description: 'How much lighter and darker the colour gets.' }),
  roughness: share.meta({ description: '0 = a mirror, 1 = dull like chalk.' }),
  roughnessVariation: share,
  metalness: share,
  mirror: number.min(0).max(4).meta({ description: 'How strongly it mirrors the surroundings, 1 = as its roughness says.' }),
  glowThrough: share.meta({ description: 'How much sunlight comes through from behind (subsurface scattering).' }),
  glowTint: colourName.optional().meta({ description: 'The colour light takes on inside. Left out = the surface’s own.' }),
  rustShare: share.meta({ description: 'How much of it has rusted.' }),
  grime: share.meta({ description: 'Dark rain streaks down upright surfaces.' }),
  soaksUpWater: share.meta({ description: 'How much darker it gets in the rain.' }),
  reliefMetres: metres.meta({ description: 'Only for the ground: how deep it looks from close by (displacement).' }),
  picture: z.array(picturePart).min(1),
});

export const surfacesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  picturePixels: z.number().int().min(64).max(1024),
  kinds: z.record(z.string().regex(/^[a-z-]+$/), surfaceKind),
  rustColour: colourName,
  relief: z.strictObject({ note, reachMetres: positiveMetres, steps: z.number().int().positive(), fakeOnLow: number.nonnegative().meta({ description: 'On the Low graphics level bumps are only painted on, this strongly.' }) }),
  wet: z.strictObject({
    note,
    dryPuddleShare: share,
    rainPuddleShare: share,
    puddlesFadeMetres: range.meta({ description: 'Between these distances from the camera puddles fade away: from high above they would be blue specks all over the land.' }),
    soakSeconds: positive.meta({ description: 'How long rain takes to wet the streets.' }),
    drySeconds: positive.meta({ description: 'How long they take to dry.' }),
    dryWetness: share,
    darkenTo: share,
    wetRoughness: share,
    puddleColour: colourName,
  }),
  glow: z.strictObject({ note, sharpness: positive, strength: number.nonnegative(), shadowPushMetres: metres }),
  drawnHeights: z.object({ note, metresFromDeepestToFurthest: positiveMetres }).catchall(share),
});

export const cameraLookSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  film: z.strictObject({ note, exposure: positive, nightExposure: positive, sharpenBelowScreen: number.nonnegative(), sharpenFullyAtShortfall: positive.meta({ description: 'Share of the screen’s sharpness that is missing when the sharpening is at its strongest.' }), nightBetweenSunDegrees: range }),
  cornerShade: z.strictObject({ note, reachMetres: positiveMetres, strength: number.nonnegative(), samples: z.number().int().positive(), fadesOutMetres: range }),
  haze: z.strictObject({
    note,
    thicknessPerMetre: positive.meta({ description: 'Share of the light lost per metre at street level.' }),
    weatherPower: number.nonnegative(),
    heightMetres: positiveMetres.meta({ description: 'It is about a third as thick this much higher up.' }),
    reachMetres: positiveMetres,
    patchMetres: positiveMetres,
    patchiness: share,
    driftMetresPerSecond: number.nonnegative(),
    sunShare: number.nonnegative(),
    skyShare: number.nonnegative(),
    forwardScatter: number.min(0).max(0.95).meta({ description: 'How much brighter haze is towards the sun.' }),
  }),
  sky: z.strictObject({
    note,
    highSkySpread: positive,
    horizonSpread: positive,
    sunGlow: number.nonnegative(),
    evening: z.strictObject({ note, nearSunColour: colourName, awayFromSunColour: colourName, nearSunStrength: share, awayFromSunStrength: share, spread: positive, goneAtSunDegrees: number, strongestBelowSunDegrees: number, nightAtSunDegrees: number, hiddenByCloudShare: range.meta({ description: 'Clouds covering this much of the sky begin to hide the glow, and hide it all.' }) }),
    clouds: z.strictObject({ note, picturePixels: z.number().int().positive(), kilometres: positive, softness: share, lightStepKilometres: positive, shadeStrength: number.nonnegative(), litBrightness: positive, undersideBrightness: positive, driftKilometresPerSecond: number.nonnegative(), hazeOverThem: positive }),
    highClouds: z.strictObject({ note, kilometres: positive, strength: share, driftKilometresPerSecond: number.nonnegative() }),
  }),
  mirrors: z.strictObject({ note, reachMetres: positiveMetres, steps: z.number().int().positive(), lowestShare: share.meta({ description: 'How much a puddle mirrors when looked straight down on.' }), rippleStrength: number.nonnegative() }),
  surroundings: z.strictObject({ note, strength: number.nonnegative(), redrawEverySeconds: positive, skylineDegrees: positive, skylineBrightness: share }),
  motionBlur: z.strictObject({ note, fastFromMetresPerSecond: positive, fullFromMetresPerSecond: positive, shutterSeconds: positive, fromAboveRoadMetres: metres, samples: z.number().int().positive(), longestShareOfScreen: share, vehiclesAtMost: z.number().int().positive().meta({ description: 'Only this many, the nearest ones: each costs a little.' }) }),
});
