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
  }),
  residents: z.strictObject({
    note,
    peoplePerBuilding: z.number().nonnegative().meta({ description: 'People per building on the map; 1 = as many people as houses.' }),
    mix: z.array(weighted(id)).min(1).meta({ description: 'Which kinds of people, and how common each is.' }),
  }),
  crowd: z.strictObject({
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
      turnBackAfterSeconds: z.number().positive().meta({ description: 'Blocked for this long, they turn and walk back the way they came.' }),
    }),
    catchUpSpeedShare: z
      .number()
      .min(1)
      .meta({ description: 'After a corner, people walk this many times their pace (at most) to get back to their side of the road, instead of jumping there.' }),
    noticeSolidThingsWithinMetres: positiveMetres.meta({ description: 'A person only checks parked vehicles and poles this close to them for walking into.' }),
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
        atSellers: z.strictObject({
          noticeWithinMetres: positiveMetres.meta({ description: 'A walker passing this close to a shopkeeper or thela vendor may stop to buy.' }),
          stopChance: share.meta({ description: 'The chance they do, asked once each time they pass a seller.' }),
          standAwayMetres: positiveMetres.meta({ description: 'How far from the seller the customer stands, on the side they came from.' }),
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
  turnDegreesPerSecond: z.number().positive().meta({ description: 'How fast an animal turns to face the way it walks.' }),
  legSwingDegrees: z.number().nonnegative().meta({ description: 'How far the legs swing each way from straight down while walking.' }),
  kinds: z
    .record(
      id,
      z.strictObject({
        count: z.number().int().nonnegative().meta({ description: 'How many of this kind live on the map.' }),
        roadKinds: z.array(roadKind).min(1).meta({ description: 'The kinds of road they are found on.' }),
        minRoadHalfWidthMetres: positiveMetres.meta({ description: 'Only on roads at least this wide from the middle to the edge, so traffic can get round them.' }),
        sideShare: range.meta({ description: 'Where across the road they keep, as a share of half its width: 0 = the middle, 1 = the very edge.' }),
        roamMetres: positiveMetres.meta({ description: 'A walk takes them at most this far along their road.' }),
        walkMetresPerSecond: range,
        strideMetres: positiveMetres.meta({ description: 'Ground covered in one swing of the legs.' }),
        restSeconds: range.meta({ description: 'How long they stay put between walks.' }),
        liesDownChance: share.meta({ description: 'The chance a rest is spent lying down rather than standing.' }),
        walkChanceByHour: sharesByHour.meta({ description: 'When a rest ends, the chance they go for a walk rather than rest again, by hour of the game clock.' }),
        solidRadiusMetres: positiveMetres.meta({ description: 'The round space traffic and people keep out of.' }),
        coatColours: z.array(colourName).min(1).meta({ description: 'Each animal gets one, picked by the seed; list a colour twice to make it more common.' }),
        extrasColour: colourName.meta({ description: 'Horns, ears and the tip of the tail.' }),
        shape: z
          .strictObject({
            bodyLengthMetres: positiveMetres,
            bodyHeightMetres: positiveMetres,
            bodyWidthMetres: positiveMetres,
            legLengthMetres: positiveMetres.meta({ description: 'Ground to belly; the back is this plus bodyHeightMetres above the ground.' }),
            legThicknessMetres: positiveMetres,
            neckLengthMetres: metres,
            headLengthMetres: positiveMetres,
            headHeightMetres: positiveMetres,
            headWidthMetres: positiveMetres,
            headDropMetres: z.number().meta({ description: 'How far the top of the head sits below the line of the back; negative carries it above, as a dog does.' }),
            earMetres: metres,
            hornLengthMetres: metres.meta({ description: '0 for no horns.' }),
            humpHeightMetres: metres.meta({ description: 'The hump over the shoulders of an Indian cow; 0 for none.' }),
            tailLengthMetres: metres,
            tailThicknessMetres: metres,
            tailRaisedDegrees: z.number().min(0).max(180).meta({ description: '0 = hanging straight down, 90 = straight out behind, more = carried up.' }),
          })
          .meta({ description: 'The animal as boxes, in real sizes.' }),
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
