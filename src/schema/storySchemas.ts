// Schemas for the people and stories: NPC types and where they appear (data/config/),
// items and progression (data/config/), and quests with their dialogue (data/story/).

import * as z from 'zod';
import { colourName, latLon, metres, note, positiveMetres, range, roadKind, schemaPointer, share, sharesByHour, weighted } from './common';

const id = z.string().regex(/^[a-z0-9-]+$/, 'Use lowercase letters, digits and dashes');

/** What a figure looks like: the same choices as the player's character (character.json → options). */
const looks = z.strictObject({
  bodyType: z.string(),
  skinColour: colourName,
  hairStyle: z.string(),
  hairColour: colourName,
  shirtColour: colourName,
  trouserColour: colourName,
  outfit: z.string().meta({ description: 'One of character.json → options → outfits.' }),
  accentColour: colourName.optional().meta({ description: 'Dupatta, blouse or collar.' }),
  hasMoustache: z.boolean().optional(),
  gamchhaColour: colourName.optional().meta({ description: 'Left out = no gamchha round the neck.' }),
  bagColour: colourName.optional().meta({ description: 'Left out = no bag.' }),
});

// ---------------------------------------------------------------------------
// npc-types.json and npc-spawns.json: the crowd
// ---------------------------------------------------------------------------

export const npcTypesSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  types: z.record(
    id,
    z.strictObject({
      label: z.string(),
      names: z.array(z.string()).min(1).meta({ description: 'Each person of this type gets one of these, picked by the seed.' }),
      looks: z
        .strictObject({
          bodyTypes: z.array(z.string()).min(1),
          skinColours: z.array(colourName).min(1),
          hairStyles: z.array(z.string()).min(1),
          hairColours: z.array(colourName).min(1),
          shirtColours: z.array(colourName).min(1),
          trouserColours: z.array(colourName).min(1),
          outfits: z.array(weighted(z.string())).min(1),
          accentColours: z.array(colourName).min(1).meta({ description: 'Dupatta, blouse or collar.' }),
          moustacheChance: share,
          gamchha: z.strictObject({ chance: share, colours: z.array(colourName).min(1) }).optional().meta({ description: 'A thin cotton towel round the neck. Only on shirts and kurtas.' }),
          bag: z.strictObject({ chance: share, colours: z.array(colourName).min(1) }).optional().meta({ description: 'A school or delivery bag on the back. Only with a shirt.' }),
        })
        .meta({ description: 'Each person gets one of each, picked by the seed.' }),
      walkMetresPerSecond: range,
      heightShare: z.number().positive().meta({ description: 'How tall this kind of person is against the body types in character.json, which are sized for a grown man: 1 = the same, 0.93 = an aunty (women in India average about 1.53 m against 1.65 m for men).' }),
      shareOutByHour: sharesByHour.meta({ description: 'The day of this kind of person: what share of them is out on the street at each hour.' }),
      pauseSeconds: range.meta({ description: 'How long they stop when they stop.' }),
      pauseChance: share.meta({ description: 'Chance of stopping at each point they reach.' }),
      smallTalk: z.array(z.string()).min(1).meta({ description: 'What they say when the player talks to them. People in the colony speak Hindi (written in Roman letters).' }),
      note,
    }),
  ),
});

const tripChoices = z.array(weighted(z.enum(['seller', 'meetingPlace', 'doorstep']))).min(1);

export const npcSpawnsSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  seed: z.string().meta({ description: 'Change it for a different crowd: other names, looks and places.' }),
  activeWithinMetres: positiveMetres.meta({ description: 'People further than this from the player are paused and hidden, to keep the game fast.' }),
  dayRhythm: z.strictObject({
    note,
    changeOnlyBeyondMetres: metres.meta({ description: 'A person goes in or comes out only while further than this from the player.' }),
  }),
  drawing: z.strictObject({
    note,
    recheckEverySeconds: z.number().positive().meta({ description: 'How often "who is nearest" is worked out again.' }),
    newPeoplePerFrame: z.number().int().positive().meta({ description: 'At most this many new figures are built in one frame.' }),
    plainSightShareOfCrowd: share.meta({ description: 'When only few people are drawn, someone may appear or vanish beyond this share of the distance to the furthest of them.' }),
  }),
  residents: z.strictObject({
    note,
    peoplePerBuilding: z.number().nonnegative().meta({ description: 'People per building on the map; 1 = as many people as houses.' }),
    mix: z.array(weighted(id)).min(1).meta({ description: 'Which kinds of people, and how common each is.' }),
  }),
  crowd: z.strictObject({
    trips: z.strictObject({
      note,
      metres: range.meta({ description: 'How far off the next place to go may be, as the crow flies.' }),
      turnBackCostMetres: metres.meta({ description: 'People take a way this much longer rather than turn straight round.' }),
      alreadyThereShare: share.meta({ description: 'The share of people who are standing about somewhere when first seen.' }),
      standClearOfJunctionMetres: metres.meta({ description: 'How far from the roads meeting at a junction people stand.' }),
      goesTo: z
        .object({ everyoneElse: tripChoices })
        .catchall(tripChoices)
        .meta({ description: 'Where each kind of person (ids from npc-types.json) goes, by weight; everyoneElse for kinds not listed.' }),
      doorstepRoadKinds: z.array(roadKind).min(1).meta({ description: 'The kinds of road people live on.' }),
      doorstepSeconds: range,
      meetingPlaces: z.strictObject({
        everySoManiethJunction: z.number().int().positive().meta({ description: 'One junction in this many is a place where people stand and talk.' }),
        seconds: range,
        atMostPeople: z.number().int().min(2).meta({ description: 'More than this do not fit in one ring; the next one stands apart.' }),
        standApartMetres: positiveMetres.meta({ description: 'How wide the ring they stand in is.' }),
        joinWithinMetres: metres,
        joinChance: share,
        startWithinMetres: metres,
      }),
    }),
    pace: z.strictObject({
      note,
      walkMetresPerSecond: z.number().positive(),
      secondsToFullPace: z.number().positive(),
      slowDownWithinMetres: positiveMetres,
      arriveAtShare: share,
      settleSeconds: z.number().positive(),
      standingBelowEffort: z.number().nonnegative(),
      mostEffort: z.number().positive(),
    }),
    makeWayForPlayer: z.strictObject({ note, withinMetres: positiveMetres, metresPerSecond: z.number().positive() }),
    dodge: z.strictObject({
      note,
      fasterThanMetresPerSecond: z.number().positive(),
      withinSeconds: z.number().positive(),
      clearByMetres: metres,
      metresPerSecond: range,
    }),
    stopForPlayerMetres: positiveMetres.meta({ description: 'People stop when the player is this close in front of them, to let them pass or talk.' }),
    bodyWidthMetres: positiveMetres.meta({ description: 'How wide a person is, for bumping into.' }),
    strideMetres: positiveMetres,
    walkingBandShareOfHalfWidth: z
      .strictObject({ min: share, max: share })
      .meta({ description: 'People walk between these two distances from the middle of the road, as shares of half its width (0 = the middle, 1 = the edge).' }),
    turnDegreesPerSecond: z.number().positive().meta({ description: 'How fast a person turns to face the way they are moving.' }),
    turnOnlyAboveShareOfPace: share.meta({ description: 'A move smaller than this share of a normal step does not turn them.' }),
    spotWaitsBeyondMetres: positiveMetres.meta({ description: 'The spot a person walks towards stops moving on while they are further than this behind it, so someone held up never chases it through a parked vehicle.' }),
    goRound: z.strictObject({
      lookAheadMetres: positiveMetres.meta({ description: 'A parked vehicle or pole this close ahead on their line makes them step round it, on the road side.' }),
      clearanceMetres: metres.meta({ description: 'The gap they leave between themselves and the thing they walk round.' }),
    }),
    blocked: z.strictObject({
      belowShareOfPace: share.meta({ description: 'Walking but covering less than this share of a normal step counts as being blocked.' }),
      giveUpAfterSeconds: z.number().positive().meta({ description: 'Blocked for this long, they try the other side of the road.' }),
      trySidesTimes: z.number().int().nonnegative().meta({ description: 'After this many tries on one stretch of road they turn back and go somewhere else.' }),
      squeezeSeconds: z.number().nonnegative().meta({ description: 'On the last try they squeeze between the parked vehicles for this long.' }),
      squeezeSizeShare: share.meta({ description: 'How big parked things count while squeezing past them.' }),
    }),
    catchUpSpeedShare: z
      .number()
      .min(1)
      .meta({ description: 'After a corner, people walk this many times their pace (at most) to get back to their side of the road, instead of jumping there.' }),
    noticeSolidThingsWithinMetres: positiveMetres.meta({ description: 'A person only checks parked vehicles and poles this close to them for walking into.' }),
    following: z.strictObject({
      note,
      spaceMetres: positiveMetres,
      withinMetres: positiveMetres,
      besideMetres: positiveMetres,
      sameWayWithinDegrees: z.number().min(0).max(180),
      strength: z.number().nonnegative(),
      sharpness: z.number().positive(),
      slowestShare: share,
    }),
    personalSpace: z
      .strictObject({
        note,
        metres: positiveMetres.meta({ description: 'A walker closer than this to someone else (middle to middle) gives way.' }),
        giveWayShare: share.meta({ description: 'How much of the overlap they move straight away from the other person each frame.' }),
        sidestepShare: share.meta({ description: 'How much of the overlap they move to their own left, so two people meeting head-on pass each other.' }),
      })
      .meta({ description: 'How walkers keep from walking through other people.' }),
    stops: z
      .strictObject({
        note,
        notAgainForSeconds: range.meta({ description: 'After a stop, a person walks at least this long before stopping anywhere again.' }),
        makeWayOnRoadsNarrowerThanMetres: metres.meta({ description: 'On a road narrower than this (edge to edge), a vehicle coming through ends the stop and they walk on at the edge.' }),
        arriveWithinMetres: positiveMetres.meta({ description: 'This close to the spot they chose to stand on counts as being there.' }),
        standHereAfterBlockedSeconds: z.number().positive().meta({ description: 'A customer kept from their spot by something solid for this long stands where they got to. Keep it below blocked.giveUpAfterSeconds.' }),
        atSellers: z.strictObject({
          noticeWithinMetres: positiveMetres.meta({ description: 'A walker passing this close to a shopkeeper or thela vendor may stop to buy.' }),
          stopChance: share.meta({ description: 'The chance they do, asked once each time they pass a seller.' }),
          standAwayMetres: positiveMetres.meta({ description: 'How far from the seller the customer stands, on the side they came from.' }),
          inFrontOfShopsMetres: positiveMetres.meta({ description: 'The same for a shopkeeper inside a shop, straight out to the front: far enough to be outside the shop.' }),
          seconds: range.meta({ description: 'How long buying takes, the walk over included.' }),
        }),
        toChat: z.strictObject({
          meetWithinMetres: positiveMetres.meta({ description: 'Two walkers this close to each other may stop and talk.' }),
          stopChance: share.meta({ description: 'The chance they do, asked once each time the two meet.' }),
          seconds: range.meta({ description: 'How long they stand talking.' }),
        }),
      })
      .meta({ description: 'Stops people make on purpose: buying from a seller, chatting with someone they meet.' }),
    stepAsideForVehiclesMetres: positiveMetres.meta({ description: 'With a moving vehicle this close, people walk at the very edge of the road.' }),
    crossing: z
      .strictObject({
        note,
        atCornerBeyondMetres: positiveMetres.meta({ description: 'After a corner, a next spot further away than this means walking over open road: they look before they go.' }),
        sameSideTurnShare: share.meta({ description: 'A corner turned this sharply towards their own side of the road (1 = a square turn) keeps them on the same edge: no crossing.' }),
        halfAtATimeBeyondMetres: positiveMetres.meta({ description: 'A crossing longer than this is done one half at a time, with a stop in the middle to check the far half.' }),
        midRoad: z.strictObject({
          timesPerMinute: z.number().nonnegative().meta({ description: 'How often a walker decides to cross to the other side of the road they are on; 0 = never.' }),
          onRoadsWiderThanMetres: metres.meta({ description: 'Narrower than this (edge to edge), there is no other side worth crossing to.' }),
        }),
        lookSeconds: z.number().positive().meta({ description: 'How long the look left and right takes.' }),
        lookDegrees: z.number().positive().max(120).meta({ description: 'How far they turn each way while looking.' }),
        noticeVehiclesWithinMetres: positiveMetres,
        ignoreVehiclesSlowerThanMetresPerSecond: z.number().nonnegative().meta({ description: 'A vehicle slower than this counts as stopped: safe to cross in front of.' }),
        besideLineMetres: metres.meta({ description: 'Extra room either side of the line they will walk; a vehicle passing inside it counts as crossing their path.' }),
        safetyMarginSeconds: z.number().nonnegative().meta({ description: 'They only go if no vehicle would arrive until this long after they are across.' }),
        showHandAfterWaitingSeconds: z.number().nonnegative().meta({ description: 'Waiting this long for a gap, they hold a hand out to the traffic.' }),
        showHandOnlyToVehiclesBeyondMetres: z.number().nonnegative().meta({ description: 'A vehicle nearer than this is too close to stop for them, so no hand goes out to it (and one already out comes down).' }),
        doneWithinMetres: positiveMetres.meta({ description: 'This close to their spot on the far side, the crossing is over and the hand comes down.' }),
        walkAcrossAtMostSeconds: z.number().positive().meta({ description: 'A crossing that takes longer than this (held up half-way) is called off.' }),
        impatience: z.strictObject({
          note,
          marginShrinksPerSecondWaited: z.number().nonnegative().meta({ description: 'Each second spent waiting at the edge takes this many seconds off safetyMarginSeconds: the longer the wait, the smaller the gap they take.' }),
          leastMarginSeconds: z.number().nonnegative().meta({ description: 'The safety margin never shrinks below this.' }),
        }),
        hurry: z.strictObject({
          note,
          whenVehicleWithinSeconds: z.number().nonnegative().meta({ description: 'While crossing, a vehicle due at their line within this long (plus the safety margin) makes them walk faster.' }),
          paceShare: z.number().min(1).meta({ description: 'How many times their usual pace they walk while hurrying across.' }),
        }),
      })
      .meta({ description: 'How people cross a road: look, wait for a gap, show a hand.' }),
    note,
  }),
  spawns: z.array(
    z.strictObject({
      type: id,
      count: z.number().int().positive(),
      near: latLon,
      radiusMetres: positiveMetres,
      note,
    }),
  ),
});

// ---------------------------------------------------------------------------
// items.json and progression.json
// ---------------------------------------------------------------------------

export const itemsSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  items: z.record(id, z.strictObject({ name: z.string(), description: z.string(), colour: colourName.meta({ description: 'The dot shown next to it in the inventory.' }) })),
});

export const progressionSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  startingMoney: z.number().int().nonnegative(),
  xpPerLevel: z.number().int().positive(),
  autosaveSeconds: positiveMetres,
  talkReachMetres: positiveMetres,
  questMarker: z
    .strictObject({
      colour: colourName,
      widthMetres: positiveMetres,
      heightMetres: positiveMetres,
      aboveHeadMetres: positiveMetres,
      bobMetres: z.number().nonnegative().meta({ description: 'How far it floats up and down.' }),
      bobsPerSecond: z.number().nonnegative(),
      turnsPerSecond: z.number().nonnegative().meta({ description: 'How fast it spins.' }),
      note,
    })
    .meta({ description: 'The marker floating over whoever the current quest step needs you to go to.' }),
  text: z
    .strictObject({
      talkPrompt: z.string(),
      talkButton: z.string(),
      questStarted: z.string(),
      levelUp: z.string(),
      moneyGained: z.string(),
      moneySpent: z.string(),
      itemGained: z.string(),
      itemGiven: z.string(),
      importFailed: z.string(),
      saveLoaded: z.string(),
      dialogueHint: z.string(),
      goodbye: z.string().meta({ description: 'What the player says to end small talk with a passer-by.' }),
    })
    .meta({ description: 'On-screen text, in English. {placeholders} are filled in by the game; [E] is drawn as a key.' }),
});

// ---------------------------------------------------------------------------
// data/story/*.json: one quest per file, with its characters and dialogue
// ---------------------------------------------------------------------------

/** Something that must be true for a dialogue or choice to be offered. */
export const conditionSchema = z.union([
  z.strictObject({ questNotStarted: id }),
  z.strictObject({ questAtStep: z.tuple([id, id]) }),
  z.strictObject({ questDone: id }),
  z.strictObject({ hasItem: id }),
  z.strictObject({ moneyAtLeast: z.number().int().nonnegative() }),
  z.strictObject({ flag: id }),
  z.strictObject({ notFlag: id }),
]);

/** Something that happens when the player picks a choice. */
export const actionSchema = z.union([
  z.strictObject({ startQuest: id }),
  z.strictObject({ goToStep: z.tuple([id, id]) }),
  z.strictObject({ completeQuest: id }),
  z.strictObject({ giveItem: id }),
  z.strictObject({ takeItem: id }),
  z.strictObject({ giveMoney: z.number().int().positive() }),
  z.strictObject({ takeMoney: z.number().int().positive() }),
  z.strictObject({ giveXp: z.number().int().positive() }),
  z.strictObject({ setFlag: id }),
]);

const placement = latLon.extend({ headingDegrees: z.number().min(0).max(360), note });

export const questSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  id,
  title: z.string(),
  description: z.string().meta({ description: 'A sentence or two about the quest, shown in the pause menu.' }),
  completedLine: z.string().meta({ description: 'What got done, shown on the quest-complete banner.' }),
  hook: z
    .strictObject({ objective: z.string(), target: id })
    .meta({ description: 'Shown before the quest starts, so the player knows whom to talk to.' }),
  steps: z
    .array(z.strictObject({ id, objective: z.string(), target: id, note }))
    .min(1)
    .meta({ description: 'In order. Starting the quest goes to the first step; each step marks whom to go to.' }),
  rewards: z.strictObject({ xp: z.number().int().nonnegative(), money: z.number().int().nonnegative() }),
  characters: z.record(
    id,
    z.strictObject({
      name: z.string(),
      looks,
      standAt: placement,
      props: z
        .array(z.strictObject({ vehicle: z.string(), colour: colourName, at: placement }))
        .default([])
        .meta({ description: 'Things standing with them (e.g. a sabzi thela). Not drivable.' }),
      conversations: z
        .array(z.strictObject({ when: z.array(conditionSchema).default([]), dialogue: id }))
        .min(1)
        .meta({ description: 'Tried in order; the first whose conditions all hold is the one used. Put a fallback with no conditions last.' }),
    }),
  ),
  dialogues: z.record(
    id,
    z.strictObject({
      start: id,
      lines: z.record(
        id,
        z.strictObject({
          speaker: id.meta({ description: 'A character id from this file.' }),
          text: z.string().meta({ description: 'What they say, in Hindi (Roman letters). {playerName} is filled in.' }),
          choices: z
            .array(
              z.strictObject({
                say: z.string().meta({ description: 'What the player answers, in English.' }),
                when: z.array(conditionSchema).default([]),
                do: z.array(actionSchema).default([]),
                next: id.nullable().meta({ description: 'The next line’s id, or null to end the conversation.' }),
              }),
            )
            .min(1),
        }),
      ),
    }),
  ),
});

export type NpcTypes = z.infer<typeof npcTypesSchema>;
export const streetAnimalsSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  seed: z.string().min(1).meta({ description: 'Change it for a different, but again repeatable, set of animals.' }),
  drawing: z.strictObject({
    activeWithinMetres: positiveMetres.meta({ description: 'Only animals this close to the player are drawn and move.' }),
    drawnAtMostAnimals: z.number().int().positive().meta({ description: 'At most this many, the nearest ones, are drawn at a time.' }),
    recheckEverySeconds: z.number().positive().meta({ description: 'How often the nearest animals are picked again.' }),
  }),
  keepClearOfPlayerMetres: metres.meta({ description: 'A walking animal waits rather than step this close to the player.' }),
  arriveWithinMetres: positiveMetres.meta({ description: 'This close to the spot it was walking to counts as being there.' }),
  givesUpAfterSeconds: z.number().positive().meta({ description: 'Held up this long by a vehicle, a fence or anything else it cannot walk through, it stays where it is.' }),
  turnDegreesPerSecond: z.number().positive().meta({ description: 'How fast an animal turns to face the way it walks.' }),
  placed: z
    .array(
      z.strictObject({
        name: z.string(),
        kind: z.string().meta({ description: 'One of kinds.' }),
        coatNumber: z.number().int().nonnegative().meta({ description: 'Which of its coats, counting from 0.' }),
        at: latLon,
        headingDegrees: z.number(),
        upMetres: metres.meta({ description: 'How far above the ground it is: the height of the heap it is on.' }),
        isLyingDown: z.boolean(),
        evidence: z.array(z.string()).min(1),
      }),
    )
    .meta({ description: 'Animals put at a spot by hand. They never leave it.' }),
  kinds: z
    .record(
      id,
      z.strictObject({
        count: z.number().int().nonnegative().meta({ description: 'How many of this kind live on the map.' }),
        roadKinds: z.array(roadKind).min(1).meta({ description: 'The kinds of road they are found on.' }),
        timesAsManyOn: z.partialRecord(roadKind, z.number().positive()).optional().meta({ description: 'Kinds of road where they stand closer together than elsewhere, and how many times so. The count on the whole map stays the same.' }),
        minRoadHalfWidthMetres: positiveMetres.meta({ description: 'Only on roads at least this wide from the middle to the edge, so traffic can get round them.' }),
        sideShare: range.meta({ description: 'Where across the road they keep, as a share of half its width: 0 = the middle, 1 = the very edge.' }),
        roamMetres: positiveMetres.meta({ description: 'A walk takes them at most this far along their road.' }),
        walkMetresPerSecond: range,
        strideMetres: positiveMetres.meta({ description: 'Ground covered in one swing of the legs.' }),
        restSeconds: range.meta({ description: 'How long they stay put between walks.' }),
        liesDownChance: share.meta({ description: 'The chance a rest is spent lying down rather than standing.' }),
        walkChanceByHour: sharesByHour.meta({ description: 'When a rest ends, the chance they go for a walk rather than rest again, by hour of the game clock.' }),
        horn: z
          .strictObject({ heardWithinMetres: positiveMetres, heedsItChance: share, reactsAfterSeconds: range, asideMetres: positiveMetres, hurryMetresPerSecond: z.number().positive(), edgeShareOfRadius: share.meta({ description: 'How near the edge of the road its middle may get, as a share of its solid radius.' }), clearEnoughShare: share.meta({ description: 'This much of asideMetres will do, where the road is narrow.' }) })
          .meta({ description: 'What a horn blown behind or in front of it does: it gets up and walks asideMetres out of the way, or shows no interest.' }),
        chases: z
          .strictObject({
            fastFromMetresPerSecond: z.number().positive(),
            noticesWithinMetres: positiveMetres,
            chance: share.meta({ description: 'Made up once for each vehicle that goes by.' }),
            atMostTogether: z.number().int().positive().meta({ description: 'No more than this many run at the same time.' }),
            runMetresPerSecond: z.number().positive(),
            seconds: range,
            givesUpAfterMetres: positiveMetres,
            boredBelowShareOfFast: share.meta({ description: 'It stops when the vehicle slows below this share of fastFromMetresPerSecond.' }),
            behindMetres: positiveMetres.meta({ description: 'How far behind the vehicle it stays.' }),
            strideMetres: positiveMetres,
            legSwingDegrees: z.number().positive(),
          })
          .optional()
          .meta({ description: 'Runs after vehicles that go by fast. Left out = never.' }),
        bark: z
          .strictObject({
            barkersShare: share.meta({ description: 'How many of them also bark for no reason.' }),
            idleEverySeconds: range,
            chasingEverySeconds: range,
            pitchHz: range.meta({ description: 'Each has its own voice.' }),
            risesTimes: z.number().positive(),
            dropsToShare: share,
            mouthHz: z.number().positive(),
            breathShare: share,
            seconds: z.number().positive(),
            volume: share,
            heardWithinMetres: positiveMetres,
            headTossDegrees: z.number().nonnegative(),
            headTossSeconds: z.number().positive(),
            risesForShare: share,
            mouthSharpness: z.number().positive(),
            startsWithinSeconds: z.number().positive(),
          })
          .optional()
          .meta({ description: 'Left out = it is never heard.' }),
        solidRadiusMetres: positiveMetres.meta({ description: 'The round space traffic and people keep out of.' }),
        coats: z
          .array(
            z.strictObject({
              main: colourName,
              patches: colourName.meta({ description: 'The blotches on a cow, the darker back of a dog; the same as main for a plain coat.' }),
              underside: colourName.meta({ description: "Belly and muzzle; also a dog's chest and socks." }),
            }),
          )
          .min(1)
          .meta({ description: 'Each animal gets one, picked by the seed; list a coat twice to make it more common.' }),
        hornColour: colourName,
        hoofAndNoseColour: colourName.meta({ description: 'Hooves, nose, eyes and the tuft of the tail.' }),
        bodyLengthMetres: positiveMetres.meta({ description: 'How long the solid body is that the player bumps into. The drawn shape is in public/models/animals.glb.' }),
        bodyWidthMetres: positiveMetres,
        headReachMetres: positiveMetres.meta({ description: 'From the middle of the body to the tip of the nose; solid too.' }),
        lyingSinkMetres: z.number().nonnegative().meta({ description: 'How much lower the lying shape is drawn, so that the belly touches the road.' }),
        legTimings: z
          .strictObject({ frontLeft: share, frontRight: share, backLeft: share, backRight: share })
          .meta({ description: 'When each leg starts its step, as a share of one full stride. A cow walks one leg at a time; a dog trots on two opposite legs.' }),
        kneeBendDegrees: z.number().nonnegative().meta({ description: 'How far the knees fold while a leg comes forward.' }),
        idle: z
          .strictObject({
            headTurnDegrees: z.number().nonnegative(),
            headTurnSeconds: z.number().positive(),
            tailSwingDegrees: z.number().nonnegative(),
            tailSwingSeconds: z.number().positive(),
          })
          .meta({ description: 'The small movements while standing or lying about: how far, and how long one swing there and back takes.' }),
      }),
    )
    .meta({ description: 'Each kind of street animal, by id.' }),
});

export type NpcSpawns = z.infer<typeof npcSpawnsSchema>;
export type StreetAnimalKind = z.infer<typeof streetAnimalsSchema>['kinds'][string];
export type Items = z.infer<typeof itemsSchema>;
export type Progression = z.infer<typeof progressionSchema>;
export type Quest = z.infer<typeof questSchema>;
export type Condition = z.infer<typeof conditionSchema>;
export type Action = z.infer<typeof actionSchema>;
export type Looks = z.infer<typeof looks>;
