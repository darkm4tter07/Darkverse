// The shape of data/config/sky.json: the clock, sun, moon and stars, the weather, and aeroplanes.

import * as z from 'zod';
import { colourName, note, positiveMetres, range, schemaPointer, share } from './common';

const hourOfDay = z.number().min(0).max(24).meta({ description: 'Hour of the game day, e.g. 18.5 is half past six in the evening.' });
const degreesAboveHorizon = z.number().min(0).max(90);

const weatherKind = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1).meta({ description: 'Shown next to the clock.' }),
  commonness: z.number().positive().meta({ description: 'How often it is picked, compared with the others.' }),
  greySkyShare: share.meta({ description: 'How far the sky and haze lose their colour: 0 keeps it, 1 is plain grey.' }),
  skyBrightnessShare: share.meta({ description: 'How bright the sky stays: 1 is unchanged.' }),
  lightShare: share.meta({ description: 'How much of the sunlight or moonlight gets through.' }),
  fogReachShare: z.number().positive().max(1).meta({ description: 'How far you can see, as a share of the scene.json fog distances.' }),
  discShare: share.meta({ description: 'How clearly the sun or moon itself shows: 0 hides it behind cloud.' }),
  starsShare: share.meta({ description: 'How many of the stars show.' }),
  rainShare: share.meta({ description: 'How hard it rains: 0 is dry, 1 is every drop in weather.rain.drops.' }),
  cloudShare: share.meta({ description: 'How much of the sky heaped clouds cover.' }),
  highCloudShare: share.meta({ description: 'How thick the thin clouds far above them are.' }),
  note,
});

export const skySchema = z
  .strictObject({
    $schema: schemaPointer,
    note,
    seed: z.string().min(1).meta({ description: 'Change it for a different, but again repeatable, scatter of stars.' }),
    domeMetres: positiveMetres.meta({ description: 'How far from the camera the sun, moon and stars are drawn. Must be less than scene.json → camera.farMetres.' }),
    dayNight: z.strictObject({
      note,
      realMinutesPerDay: z.number().positive().meta({ description: 'Minutes of play for one whole game day, until the player picks their own in Settings.' }),
      playerCanSetMinutes: z
        .strictObject({ note: z.string().optional(), min: z.number().positive(), max: z.number().positive(), step: z.number().positive() })
        .refine((limits) => limits.min < limits.max, { message: 'min must be below max' }),
      startHour: hourOfDay,
      sunriseHour: hourOfDay,
      sunsetHour: hourOfDay,
      highestSunDegrees: degreesAboveHorizon.meta({ description: 'How high the sun stands at midday.' }),
      light: z.strictObject({
        note,
        distanceMetres: positiveMetres.meta({ description: 'How far from what the camera looks at the light is placed; it only matters for shadows.' }),
        lowestDegrees: degreesAboveHorizon,
        fadeWithinDegreesOfHorizon: z.number().positive(),
      }),
      moods: z
        .array(
          z.strictObject({
            hour: hourOfDay,
            skyColour: colourName,
            highSkyColour: colourName.meta({ description: 'Straight up; skyColour is half way, fogColour at the horizon.' }),
            fogColour: colourName,
            sunlightColour: colourName,
            ambientSkyColour: colourName.meta({ description: 'The colour of the soft light that comes from the whole sky.' }),
            ambientIntensity: z.number().nonnegative(),
            note,
          }),
        )
        .min(2)
        .meta({ description: 'What the sky and light look like at set hours, in order of hour. Between two of them the game blends smoothly; after the last it blends back to the first.' }),
    }),
    sun: z.strictObject({ discColour: colourName, discDegrees: z.number().positive().meta({ description: 'How wide the sun looks. The real one is half a degree, too small to read in a game.' }) }),
    moon: z.strictObject({
      discColour: colourName,
      discDegrees: z.number().positive(),
      lightColour: colourName,
      lightIntensity: z.number().nonnegative().meta({ description: 'Moonlight at its strongest. scene.json → sun.intensity is the same for sunlight.' }),
    }),
    stars: z.strictObject({
      note,
      count: z.number().int().nonnegative(),
      colour: colourName,
      sizePixels: z.number().positive(),
      dimmestShare: share.meta({ description: 'The faintest star is this share as bright as the brightest.' }),
      lowestDegrees: degreesAboveHorizon,
      firstSeenSunDegreesBelowHorizon: z.number().nonnegative(),
      allOutSunDegreesBelowHorizon: z.number().positive(),
    }),
    weather: z.strictObject({
      note,
      startKind: z.string().meta({ description: 'The id of the weather the game starts in.' }),
      lastsSeconds: range,
      changeOverSeconds: z.number().positive(),
      kinds: z.array(weatherKind).min(1),
      rain: z.strictObject({
        note,
        drops: z.number().int().positive(),
        boxWidthMetres: positiveMetres,
        boxHeightMetres: positiveMetres,
        fallMetresPerSecond: z.number().positive(),
        streakMetres: positiveMetres,
        driftEastMetresPerSecond: z.number().meta({ description: 'Wind: how far the rain is carried sideways as it falls. Negative blows it west.' }),
        colour: colourName,
        opacity: share,
      }),
    }),
    birds: z.strictObject({
      note,
      goneBeyondMetres: positiveMetres,
      sizeShare: range.meta({ description: 'No two birds are the same size or keep the same pace.' }),
      paceShare: range,
      swayShareOfSpread: share,
      stayDownAboveRainShare: share,
      windMetresPerSecond: z.number().nonnegative(),
      kinds: z.record(
        z.string(),
        z.strictObject({
          flocks: z.number().int().nonnegative(),
          birdsPerFlock: range,
          hours: z.array(z.strictObject({ from: hourOfDay, to: hourOfDay })).min(1).meta({ description: 'When they are in the air, by the game clock.' }),
          colour: colourName,
          wingSpanMetres: positiveMetres,
          heightMetres: range,
          withinMetres: positiveMetres,
          circleMetres: range.optional().meta({ description: 'How wide their circles are. Left out = they fly straight across.' }),
          metresPerSecond: z.number().positive(),
          leanDegrees: z.number().nonnegative(),
          spreadMetres: positiveMetres,
          spreadUpShare: share,
          fliesAlone: z.boolean(),
          wings: z.strictObject({ flapsPerSecond: z.number().positive(), flapSeconds: z.number().nonnegative(), glideSeconds: z.number().positive(), flapDegrees: z.number().nonnegative(), glideDegrees: z.number() }),
        }),
      ),
    }),
    aeroplanes: z.strictObject({
      note,
      everySeconds: range.meta({ description: 'The wait between one aeroplane and the next is a random time in this range.' }),
      heightMetres: range,
      speedMetresPerSecond: range,
      passWithinMetres: positiveMetres,
      appearAtMetres: positiveMetres,
      shape: z.strictObject({
        bodyColour: colourName,
        lengthMetres: positiveMetres,
        bodyWidthMetres: positiveMetres,
        wingSpanMetres: positiveMetres,
        wingChordMetres: positiveMetres.meta({ description: 'The wing measured front to back.' }),
        tailSpanMetres: positiveMetres,
        tailFinHeightMetres: positiveMetres,
      }),
      light: z.strictObject({
        colour: colourName,
        sizeMetres: positiveMetres,
        blinkEverySeconds: z.number().positive(),
        onSeconds: z.number().positive(),
        lightWhenSunBelowDegrees: z.number(),
      }),
    }),
  })
  .refine((sky) => sky.weather.kinds.some((kind) => kind.id === sky.weather.startKind), { message: 'weather.startKind must be the id of one of weather.kinds' })
  .refine((sky) => sky.dayNight.sunriseHour < sky.dayNight.sunsetHour, { message: 'dayNight.sunriseHour must be before sunsetHour' })
  .refine((sky) => sky.dayNight.moods.every((mood, index, moods) => index === 0 || moods[index - 1].hour < mood.hour), { message: 'dayNight.moods must be in order of hour' });
