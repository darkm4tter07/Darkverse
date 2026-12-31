// data/config/landmarks.json: what makes a place outside the detailed map recognisable from afar.

import * as z from 'zod';
import { colourName, metres, note, positiveMetres, range, schemaPointer, share } from './common';

const size = z.strictObject({ temple: positiveMetres, mosque: positiveMetres, gurudwara: positiveMetres, church: positiveMetres, 'water-tower': positiveMetres, chimney: positiveMetres });

const stationSpot = z.tuple([z.number(), z.number()]).meta({ description: 'Metres along and across from the middle of the station.' });
const seconds = z.strictObject({ min: z.number().positive(), max: z.number().positive() });

const climb = z.strictObject({ footAlong: z.number(), topAlong: z.number(), across: z.number() });

const stationPeople = z.strictObject({
  note,
  withinMetres: positiveMetres.meta({ description: 'They are there while the player is this close to the ends of the station.' }),
  atMost: z.number().int().positive(),
  shareOfDrawnPeople: share.meta({ description: 'And never more than this share of drawnAtMostPeople of the Graphics level.' }),
  alreadyThereShare: share.meta({ description: 'So many of them are spread over the station when the player comes near; no more come in from the street, which leaves room for those who get off.' }),
  everySeconds: seconds.meta({ description: 'Somebody comes in from the street.' }),
  apartMetres: positiveMetres.meta({ description: 'They stop or step aside when somebody is this close ahead.' }),
  types: z.array(z.strictObject({ value: z.string(), weight: z.number().positive() })).min(1).meta({ description: 'Of npc-types.json.' }),
  shareByHour: z.array(z.strictObject({ hour: z.number().min(0).max(23), share })).min(1),
  queue: z.strictObject({ firstAt: stationSpot, apartMetres: positiveMetres, atMost: z.number().int().positive() }),
  search: z.strictObject({
    at: stationSpot,
    seconds,
    playerSeconds: z.number().positive(),
    playerWithinMetres: positiveMetres,
    playerPrompt: z.string(),
    afterAt: stationSpot.meta({ description: 'Behind the bar that opens after it.' }),
    guardAt: stationSpot,
    guardType: z.string(),
  }),
  tickets: z.strictObject({ boughtByShare: share, at: stationSpot, machinesApartMetres: positiveMetres, seconds, clerkAt: stationSpot, clerkType: z.string() }),
  gates: z.strictObject({ inAcross: z.array(z.number()).min(1), outAcross: z.array(z.number()).min(1), unpaidAlong: z.number(), along: z.number(), paidAlong: z.number(), tapSeconds: z.number().positive() }),
  stairs: z.strictObject({ footAlong: z.number(), topAlong: z.number(), middleAcross: z.number().meta({ description: '0 where there is one platform between the tracks.' }), escalatorAcross: z.number().meta({ description: 'From the middle of the stairs.' }), stairsAcross: z.number() }),
  wayOut: z.strictObject({ along: z.number(), across: z.number() }),
  platform: z.strictObject({ fromEdgeMetres: range.meta({ description: 'Where they wait.' }), besideDoorMetres: positiveMetres }),
  boarding: z.strictObject({ afterDoorsOpenSeconds: z.number().positive(), notInTheLastSeconds: z.number().positive(), getOffAtMost: z.number().int().nonnegative() }),
});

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
    lengthMetres: positiveMetres,
    widthMetres: positiveMetres.meta({ description: 'Houses are cut off under it.' }),
    islandTracksApartMetres: range.meta({ description: 'Two decks this far apart have one platform between them.' }),
    hall: z.strictObject({ lengthMetres: positiveMetres, floorBelowDeckMetres: positiveMetres, wallFromMiddleMetres: positiveMetres, wallPieceMetres: positiveMetres.meta({ description: 'How long a piece of its wall is described.' }), doorwayMetres: positiveMetres }),
    platformEdgeMetres: z.strictObject({ sides: positiveMetres, single: positiveMetres }).meta({ description: 'From the middle of the station.' }),
    platformUpMetres: positiveMetres.meta({ description: 'Above the deck.' }),
    island: z.strictObject({ describedHalfWidthMetres: positiveMetres, trackToPlatformMetres: positiveMetres.meta({ description: 'From the middle of the track to the edge of the platform.' }) }),
    entrances: z.strictObject({
      lengthMetres: positiveMetres,
      depthMetres: positiveMetres,
      fromMiddleMetres: range,
      stepMetres: positiveMetres,
      alongMetres: metres,
      landingFromMiddleMetres: metres.meta({ description: 'Where the covered way begins, from the middle of the entrance towards its upper end.' }),
      people: z
        .strictObject({ streetMetres: positiveMetres.meta({ description: 'So far before the first step they come from.' }), escalator: climb, stairs: climb })
        .meta({ description: 'Where its steps begin and end, along from its middle, and how far across they are.' }),
      describedRiseMetres: positiveMetres.meta({ description: 'So high its stairs are described; they are stretched to the height of the hall.' }),
      placedByHand: z.record(z.string(), z.array(z.strictObject({ lat: z.number(), lon: z.number(), headingDegrees: z.number() }))).meta({ description: 'By the name of the station: where the builder cannot look for free ground, as in the detailed map. The front is on the right of the heading.' }),
    }),
    wayAcross: z.strictObject({ widthMetres: positiveMetres, heightMetres: positiveMetres, pieceMetres: positiveMetres.meta({ description: 'How long a piece of it is described.' }), colour: colourName, roofColour: colourName }),
    gatesOnLines: z.array(z.string()).meta({ description: 'Lines with half-high glass gates along their platforms.' }),
    looks: z
      .array(
        z.strictObject({
          name: z.string(),
          walls: z.string().meta({ description: 'The group for a piece of the wall of the hall.' }),
          roof: z.string().meta({ description: 'roof-… for the group close by, metro-roof-… for the kind below from afar.' }),
          extra: z.string().optional().meta({ description: 'One more group.' }),
          colours: z.record(z.string(), colourName).meta({ description: 'What stands for the colours of the description.' }),
        }),
      )
      .min(1)
      .meta({ description: 'Each station has one of them, always the same.' }),
    looksOf: z.record(z.string(), z.string()).meta({ description: 'By the name of the station, where the real one is known.' }),
    doors: z
      .strictObject({
        opensInSeconds: z.number().positive(),
        staysOpenSeconds: z.number().positive(),
        cardWithinMetres: positiveMetres.meta({ description: 'So close to a ticket gate the player can tap their card.' }),
        cardPrompt: z.string(),
        cardButton: z.string().meta({ description: 'On a phone.' }),
        beep: z.strictObject({ hz: z.number().positive(), seconds: z.number().positive(), volume: share }),
      })
      .meta({ description: 'Ticket gates, the bar after the security check, the gates along a platform.' }),
    trainDoors: z.strictObject({ alongMetres: z.array(z.number()).min(1).meta({ description: 'Where the doors of a train come to stand, from the middle of the platform.' }), insideMetres: positiveMetres.meta({ description: 'So far past the edge of the platform one is on the train.' }) }),
    escalatorMetresPerSecond: z.number().positive(),
    people: stationPeople,
    bigSignsFromMetres: positiveMetres.meta({ description: 'Boards this wide are seen from afar.' }),
    signs: z.array(
      z.strictObject({
        text: z.array(z.string()).min(1).meta({ description: 'Its lines; {name} is the name of the station.' }),
        on: z.enum(['station', 'entrance']),
        at: z.tuple([z.number(), z.number(), z.number()]).meta({ description: 'Metres along, up and across: from the deck in the middle of the station, or from the landing of an entrance.' }),
        faces: z.enum(['along', 'back', 'across', 'inwards']).meta({ description: 'back and inwards are the opposite of along and across.' }),
        mirror: z.enum(['along', 'across', 'both']).optional(),
        layouts: z.array(z.enum(['sides', 'single', 'island'])).optional().meta({ description: 'Left out = in every station.' }),
        widthMetres: positiveMetres,
        heightMetres: positiveMetres,
        boardColour: colourName,
        letteringColour: colourName,
      }),
    ),
  }),
  railwayStations: z.strictObject({
    note,
    apartMetres: metres.meta({ description: 'Closer than this it is the same station once more.' }),
    leftOut: z.array(z.string()).meta({ description: 'Names in the data that are no station of the railway on the ground.' }),
    wordsLeftOut: z.array(z.string()),
    platforms: z.strictObject({
      withinMetres: positiveMetres.meta({ description: 'A platform belongs to the nearest station this close to its middle.' }),
      sliceMetres: positiveMetres.meta({ description: 'It is kept as its middle and its width, this far apart.' }),
      widthMetres: range,
      shortestMetres: positiveMetres,
      pieceMetres: positiveMetres.meta({ description: 'How long a piece of it is described.' }),
      describedWidthMetres: positiveMetres,
    }),
    madeUp: z
      .strictObject({
        lengthMetres: positiveMetres,
        widthMetres: positiveMetres,
        fromTrackMetres: positiveMetres.meta({ description: 'From the middle of the track to the edge of the platform.' }),
        nextTrackWithinMetres: positiveMetres.meta({ description: 'Tracks this close together lie between the same two platforms.' }),
        onTrackWithinMetres: positiveMetres,
      })
      .meta({ description: 'The two platforms of a station the data has none for.' }),
    forecourtMetres: positiveMetres.meta({ description: 'So deep the ground before a hall is kept free of houses.' }),
    squareMetres: positiveMetres.meta({ description: 'So deep the square before a hall of its own is kept free of made-up houses.' }),
    hallFromPlatformMetres: positiveMetres,
    placedHallMovesMetres: metres.meta({ description: 'A hall in placed may stand this much nearer to its platform than the real outline says.' }),
    commonHall: z.string().meta({ description: 'The hall of every station that is not in placed.' }),
    hallSearch: z.strictObject({ alongMetres: metres, stepMetres: positiveMetres, roadWithinMetres: positiveMetres }),
    halls: z
      .record(z.string(), z.strictObject({ lengthMetres: positiveMetres, depthMetres: positiveMetres, nameAt: z.tuple([z.number(), z.number(), z.number()]).meta({ description: 'Metres along, up and across to the foot of the board with its name.' }), nameMetres: z.tuple([positiveMetres, positiveMetres]).meta({ description: 'How wide and how high that board is.' }), nameColours: z.tuple([colourName, colourName]).meta({ description: 'Of the board and of its letters.' }) }))
      .meta({ description: 'By the group of data/famous/railway-station.json. How it looks from afar is the kind of the same name below.' }),
    placed: z.array(z.strictObject({ name: z.string(), hall: z.string(), lat: z.number(), lon: z.number(), headingDegrees: z.number(), look: z.string().optional() })).meta({ description: 'Halls that stand where the real ones do. The heading is that of their long side; the front goes on the side away from the platforms.' }),
    looks: z.array(z.strictObject({ name: z.string(), colours: z.record(z.string(), colourName) })).min(1).meta({ description: 'What stands for the colours of the description; each station has one of them, always the same.' }),
    bridges: z.strictObject({
      fromHallMetres: range.meta({ description: 'From the end of the hall.' }),
      secondFromPlatforms: z.number().int().positive().meta({ description: 'With so many platforms there is one on each side of the hall.' }),
      clearOfEndsMetres: positiveMetres.meta({ description: 'So much platform its stairs need.' }),
      apartAtMostMetres: positiveMetres.meta({ description: 'Between two platforms.' }),
      upMetres: positiveMetres.meta({ description: 'From the top of a platform to its deck, as it is described.' }),
      pieceMetres: positiveMetres,
      halfWidthMetres: positiveMetres,
      stairsMetres: positiveMetres.meta({ description: 'So far from its middle the stairs reach.' }),
      stairsHalfWidthMetres: positiveMetres,
    }),
    onPlatforms: z
      .array(z.strictObject({ group: z.string(), everyPieces: z.number().int().positive(), startsAtPiece: z.number().int().nonnegative(), acrossShare: z.number().meta({ description: 'From the middle to the edge = 1.' }), headingAcross: z.boolean().optional() }))
      .meta({ description: 'What stands on a platform, in one of every so many pieces.' }),
    people: z.strictObject({
      note,
      withinMetres: positiveMetres,
      atMost: z.number().int().positive(),
      shareOfDrawnPeople: share.meta({ description: 'And never more than this share of drawnAtMostPeople of the Graphics level.' }),
      lookEverySeconds: z.number().positive().meta({ description: 'Who is near enough is looked at again.' }),
      apartMetres: positiveMetres.meta({ description: 'They stop when the player is this close.' }),
      types: z.array(z.strictObject({ value: z.string(), weight: z.number().positive() })).min(1).meta({ description: 'Of npc-types.json.' }),
      shareByHour: z.array(z.strictObject({ hour: z.number().min(0).max(23), share })).min(1),
      toAPiece: z.number().int().nonnegative().meta({ description: 'So many stand or walk on each piece of a platform when it is fullest.' }),
      acrossShare: z.strictObject({ min: share, max: share }).meta({ description: 'From the middle of the platform to its edge = 1.' }),
      walkShare: share,
      walkMetres: positiveMetres,
      standsSeconds: seconds,
      seatMetres: positiveMetres,
      bench: z.strictObject({ group: z.string(), seatsAlong: z.array(z.number()), seatAcross: z.number(), takenShare: share }),
    }),
    roofedShare: share.meta({ description: 'So much of a platform, round its middle, has a roof; lamps stand on the rest.' }),
    nameBoards: z.strictObject({ fromEndsMetres: positiveMetres, upMetres: metres, widthMetres: positiveMetres, heightMetres: positiveMetres, outMetres: positiveMetres, boardColour: colourName, letteringColour: colourName }),
    far: z.strictObject({ roofUpMetres: positiveMetres, roofThickMetres: positiveMetres, bridgeHeightMetres: positiveMetres }).meta({ description: 'The plain shapes of roofs and bridges from afar.' }),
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
    stopAtHallWithinMetres: positiveMetres.meta({ description: 'Trains of the railway stop on every track this close to one of railwayStations → placed.' }),
    windowGlassColour: colourName,
    windowLightColour: colourName.meta({ description: 'What the windows of trains shine in after dark.' }),
    windowBrightness: positiveMetres,
    closeUp: z.strictObject({
      note,
      withinMetres: positiveMetres.meta({ description: 'This close to its ends a metro train is drawn as data/famous/metro-train.json describes it, its inside and all.' }),
      windowBrightnessShare: share.meta({ description: 'Of windowBrightness: one sees the lamps inside as well.' }),
      doors: z.strictObject({
        alongMetres: z.array(z.number()).min(1).meta({ description: 'Of one car, from its middle.' }),
        acrossMetres: positiveMetres.meta({ description: 'From the middle of the car to the middle of a leaf.' }),
        slidesOutMetres: positiveMetres.meta({ description: 'Before a leaf goes to the side it comes out of the wall this far.' }),
        floorMetres: positiveMetres.meta({ description: 'Above the top of the rails.' }),
        leafMetres: positiveMetres,
        shutSeconds: z.number().nonnegative().meta({ description: 'After it stops and before it goes they are shut this long.' }),
        movesSeconds: z.number().positive(),
      }),
      solid: z.strictObject({ lengthMetres: positiveMetres, widthMetres: positiveMetres, heightMetres: positiveMetres }),
    }),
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
