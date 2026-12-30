// data/config/landmarks.json: what makes a place outside the detailed map recognisable from afar.

import * as z from 'zod';
import { colourName, metres, note, positiveMetres, range, schemaPointer, share } from './common';

const size = z.strictObject({ temple: positiveMetres, mosque: positiveMetres, gurudwara: positiveMetres, church: positiveMetres, 'water-tower': positiveMetres, chimney: positiveMetres });

export const landmarksSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  tracks: z.strictObject({
    note,
    pointEveryMetres: positiveMetres.meta({ description: 'A track is laid on the ground from point to point, this far apart.' }),
    clearOfTreesMetres: metres,
    bed: z.strictObject({ topWidthMetres: positiveMetres, footWidthMetres: positiveMetres, heightMetres: positiveMetres, colour: colourName }),
    sleepers: z.strictObject({ shownWithinMetres: positiveMetres, everyMetres: positiveMetres, lengthMetres: positiveMetres, widthMetres: positiveMetres, colour: colourName }),
    rails: z.strictObject({ gaugeMetres: positiveMetres, widthMetres: positiveMetres, heightMetres: positiveMetres, colour: colourName }),
    masts: z.strictObject({ everyMetres: positiveMetres, besideTrackMetres: positiveMetres, clearOfTracksMetres: metres }),
    wireAboveRailsMetres: positiveMetres,
    platforms: z.strictObject({ heightMetres: positiveMetres, topColour: colourName, sideColour: colourName }),
  }),
  metroStations: z.strictObject({
    note,
    onViaductWithinMetres: metres,
    apartMetres: metres.meta({ description: 'The data has some stations twice; closer than this is the same one.' }),
    wordsLeftOut: z.array(z.string()).meta({ description: 'Taken out of a name before it goes on the board.' }),
    lineColours: z.record(z.string(), colourName).meta({ description: 'By a word in the name of a line: what stands for metro-violet on its stations and trains. The first is for a line without a name.' }),
    entrances: z.strictObject({ lengthMetres: positiveMetres, depthMetres: positiveMetres, fromMiddleMetres: range, stepMetres: positiveMetres, alongMetres: metres }),
    wayAcross: z.strictObject({ widthMetres: positiveMetres, heightMetres: positiveMetres, belowDeckMetres: positiveMetres, colour: colourName, roofColour: colourName }),
    nameBoard: z.strictObject({ belowDeckMetres: metres, fromMiddleMetres: metres, widthMetres: positiveMetres, heightMetres: positiveMetres, boardColour: colourName, letteringColour: colourName }),
  }),
  powerLines: z.strictObject({
    note,
    tower: z.string().meta({ description: 'A kind of street-styles.json → roadsideThings.' }),
    cables: z.array(z.strictObject({ sideMetres: metres, upMetres: positiveMetres })).meta({ description: 'One on each side of the tower for every entry.' }),
    sagShareOfLength: share,
    piecesPerSpan: z.number().int().positive(),
    colour: colourName,
    brightnessAtNight: share.meta({ description: 'Lines take no light from the sun, so they are turned down to this at night.' }),
  }),
  landmarks: z.strictObject({ note, onHouseWithinMetres: metres, shareOfRoof: share, sizeMetres: range, alone: z.strictObject({ sizeMetres: size }) }),
  famousPlaces: z.strictObject({
    note,
    places: z.array(
      z.strictObject({
        name: z.string().meta({ description: 'For whoever reads the file.' }),
        kind: z.string().meta({ description: 'Of kinds below.' }),
        lat: z.number(),
        lon: z.number(),
        headingDegrees: z.number().meta({ description: 'Where its long side points, as on a compass; its front is to the right of that.' }),
        groundMetres: z.tuple([positiveMetres, positiveMetres]).meta({ description: 'How much ground belongs to it, along and across: level, and without the houses and trees the map has there. What stands on it is in data/famous/.' }),
      }),
    ),
    levelOutMetres: positiveMetres.meta({ description: 'Round its ground the land goes back to its own height over this far.' }),
  }),
  trains: z.strictObject({
    note,
    joinWithinDegrees: positiveMetres,
    shortestPathMetres: positiveMetres,
    pointEveryMetres: positiveMetres,
    stopWithinMetres: positiveMetres,
    shownWithinMetres: positiveMetres,
    windowGlassColour: colourName,
    windowLightColour: colourName.meta({ description: 'What the windows of trains shine in after dark.' }),
    windowBrightness: positiveMetres,
    kinds: z.record(
      z.string(),
      z.strictObject({
        topSpeedKmh: z.number().positive(),
        speedsUpMetresPerSecondSquared: z.number().positive(),
        stopsForSeconds: z.number().nonnegative(),
        everySeconds: z.number().positive().meta({ description: 'After this long the next train follows.' }),
        carEveryMetres: positiveMetres,
        trains: z.array(z.strictObject({ first: z.string(), middle: z.string(), last: z.string(), cars: z.number().int().positive() })).min(1).meta({ description: 'What follows what, kinds from below: one after the other, and round again.' }),
      }),
    ),
  }),
  modelledAtMetres: positiveMetres.meta({ description: 'The kinds that come in different sizes are described here this wide.' }),
  kinds: z.record(
    z.string(),
    z.strictObject({
      note,
      solidAlongMetres: metres.meta({ description: 'The part of it nobody can walk or drive through. 0 = nothing of it is within reach.' }),
      solidAcrossMetres: metres,
      parts: z
        .array(
          z.strictObject({
            what: z.string().meta({ description: 'Which part this is, for whoever reads the file. Not used by the game.' }),
            shape: z.enum(['box', 'cylinder', 'cone', 'dome', 'spire', 'funnel', 'gable', 'chimney', 'arch', 'petal']).optional().meta({ description: 'Left out = a box. spire = the curved tower of a temple, funnel = narrow below and wide on top, gable = a pitched roof, chimney = slightly narrower on top, arch = the wall above a round arch, petal = a pointed leaf.' }),
            timesAround: z.number().int().min(2).optional().meta({ description: 'So many of it, spread evenly round the middle of the whole thing.' }),
            isLitAtNight: z.boolean().optional().meta({ description: 'Only for trains: this part shines after dark.' }),
            colour: colourName,
            alongMetres: positiveMetres,
            upMetres: positiveMetres,
            acrossMetres: positiveMetres,
            bottomMetres: z.number(),
            offsetAlongMetres: z.number().optional(),
            offsetAcrossMetres: z.number().optional(),
            turnDegrees: z.number().optional().meta({ description: 'Swung round the middle of the whole thing, offset and all, seen from above.' }),
            tiltDegrees: z.number().optional().meta({ description: 'Turned round its own middle, one end of its long side up.' }),
          }),
        )
        .min(1),
    }),
  ),
});
