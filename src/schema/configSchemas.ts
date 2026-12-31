// Schemas for the hand-edited files in data/config/. One schema per file.

import * as z from 'zod';
import { entranceKind, areaKind, colourName, footbridgeDeckKind, latLon, metres, note, positiveMetres, range, roadKind, schemaPointer, share, sharesByHour, wallFinish, weighted } from './common';

// ---------------------------------------------------------------------------
// map-area.json: which real place the game covers
// ---------------------------------------------------------------------------

export const mapAreaSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  centre: latLon,
  box: z.strictObject({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
  chunkSizeMetres: positiveMetres,
  outerArea: z
    .strictObject({
      note,
      box: z.strictObject({ south: z.number(), west: z.number(), north: z.number(), east: z.number() }),
      chunksPerTileSide: z.number().int().positive().meta({ description: 'One file holds this many chunks from west to east, and as many from north to south.' }),
      tilesPerDistrictSide: z.number().int().positive().meta({ description: 'What the game has to know well before the player is there (land heights, flyovers, the roads of the traffic) comes in one file for so many tiles each way.' }),
      districtMarginMetres: positiveMetres.meta({ description: 'The map builder works out one district at a time and looks this far beyond its border, so that what it makes there fits the next one.' }),
      mostDownloadMegabytes: z.number().positive().meta({ description: 'npm run map:download-outer stops before it downloads more than this.' }),
    })
    .meta({ description: 'The city round the detailed map: only simple houses and roads, worked out from open data and never corrected by hand.' }),
  focusArea: z
    .strictObject({ south: z.number(), west: z.number(), north: z.number(), east: z.number(), note })
    .meta({ description: 'The part of the map being made accurate first. Surveys and the 2D layout start here.' }),
  referencePicture: z
    .strictObject({
      note,
      tileUrl: z.string().meta({ description: 'Where the picture comes from, one square tile at a time. {level}, {row} and {column} are filled in by the layout view.' }),
      credit: z.string().meta({ description: 'Who the picture belongs to. Shown in the corner of the layout view while the picture is on.' }),
      tilePixels: z.number().int().positive().meta({ description: 'Width and height of one tile of the picture, in pixels.' }),
      deepestLevel: z.number().int().min(0).max(22).meta({ description: 'The most detailed zoom level the picture has here. Each level is twice as detailed as the one before; asking for a deeper one gives blank tiles.' }),
      roadEdgePixels: z.number().positive().meta({ description: 'How thick each edge line of a road is drawn over the picture, in screen pixels.' }),
    })
    .meta({ description: 'A satellite picture the 2D layout view can show under the map, to check roads against the real ground. Look-only: never copied into the map.' }),
});

// ---------------------------------------------------------------------------
// palettes.json: every colour in the game, by name
// ---------------------------------------------------------------------------

export const palettesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  colours: z.record(
    z.string().regex(/^[a-z0-9-]+$/, 'Colour names use lowercase letters, digits and dashes'),
    z.strictObject({ hex: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour like #a0583f'), surface: z.string().optional().meta({ description: 'What things of this colour are made of: a kind from surfaces.json. Left out = whatever the thing it is on is made of.' }), note }),
  ),
});

// ---------------------------------------------------------------------------
// generation-rules.json: how the map builder turns raw data into a world
// ---------------------------------------------------------------------------

const waterDepths = z.strictObject({ belowLandMetres: positiveMetres, deepestMetres: positiveMetres, bankMetres: positiveMetres });

export const generationRulesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  roadTypes: z
    .record(
      z.string(),
      z.strictObject({ kind: roadKind, widthMetres: positiveMetres, speedKmh: z.number().positive().meta({ description: 'How fast traffic drives there when the road is free, where OpenStreetMap has no speed limit.' }), housesAlongside: z.boolean(), note }),
    )
    .meta({ description: 'Keyed by the OSM "highway" tag. Roads with other tags are left out.' }),
  paintedLanes: z
    .strictObject({
      note,
      onRoadKinds: z.array(roadKind),
      laneMetres: positiveMetres,
      narrowestLaneMetres: positiveMetres.meta({ description: 'A road too narrow for the lanes the data gives it gets fewer, down to this width each.' }),
      edgesMetres: metres.meta({ description: 'What a road is wider than its lanes, both edges together.' }),
    })
    .meta({ description: 'Which roads have white lines, and how many lanes.' }),
  junctions: z
    .strictObject({
      note,
      togetherMetres: positiveMetres,
      zebraDepthMetres: positiveMetres.meta({ description: 'How long its white bars are, along the road.' }),
      zebraBeyondCrossingRoadMetres: metres.meta({ description: 'Kept free between the zebra and the road that crosses.' }),
      stopLineBeforeZebraMetres: metres,
    })
    .meta({ description: 'Traffic signals, stop lines and zebra crossings.' }),
  shopChanceByRoadKind: z.record(roadKind, share),
  outerArea: z
    .strictObject({
      note,
      otherRoadTypes: z.record(z.string(), z.string()).meta({ description: 'Kinds of road the data has that roadTypes does not list, and the entry there that stands in for each.' }),
      roadTypesLeftOut: z.array(z.string()).meta({ description: 'What the data has among its roads but nobody can drive or walk on: not built yet, or inside a building.' }),
      smallestHouseSquareMetres: positiveMetres,
      waterWidthsMetres: z.record(z.string(), positiveMetres).meta({ description: 'How wide water drawn as a line is, by its kind. A kind that is not here is left out: rivers have an outline of their own.' }),
      nalaKinds: z.array(z.string()).meta({ description: 'The kinds of water that are dirty and dark.' }),
      poleRoadKinds: z.array(roadKind),
      cablesBelowPoleTopMetres: metres,
      parkedGapTimes: z.number().positive().meta({ description: 'Vehicles are parked this many times farther apart than on the detailed map.' }),
      heightsFromRadar: z
        .strictObject({ note, fromSquareMetres: positiveMetres, metresPerFloor: positiveMetres, mostFloors: z.number().int().positive(), lookShareToCorners: share })
        .meta({ description: 'How tall big houses are whose floors the data does not know: from the radar heights of data/sources/terrain, which include roofs.' }),
      wallColours: z.array(weighted(colourName).extend({ finish: wallFinish })).min(1).meta({ description: 'As in buildings → wallColours, for the houses outside the detailed map: the calmer colours of a whole city.' }),
      groundCover: z
        .strictObject({
          note,
          cellMetres: positiveMetres,
          parcelMetres: z.strictObject({ east: positiveMetres, south: positiveMetres }),
          inParks: z.string().meta({ description: 'The kind (id) that open ground inside a park is, whatever the satellite saw there.' }),
          kinds: z
            .array(
              z.strictObject({
                id: z.string(),
                landCover: z.array(z.number().int()).meta({ description: 'Class numbers of ESA WorldCover.' }),
                colours: z.array(colourName).min(1),
                farColour: colourName,
                trees: z.strictObject({ share, heightMetres: range }),
              }),
            )
            .min(1)
            .max(26),
        })
        .refine(({ inParks, kinds }) => kinds.some(({ id }) => id === inParks), { message: 'inParks must be the id of one of the kinds' })
        .meta({ description: 'The open ground of the whole city: its colour and its trees. The first kind is what is there when the data says nothing.' }),
      balconyShare: share.meta({ description: 'Houses with a road in front that have balconies.' }),
      overview: z
        .strictObject({ roadKinds: z.array(roadKind), bendMetres: positiveMetres, areasFromSquareMetres: positiveMetres })
        .meta({ description: 'What the 2D map shows of the whole city: roads of these kinds, without bends smaller than bendMetres, and parks and water from this size on.' }),
      emptyBlocks: z
        .strictObject({ note, fromStreetMetres: positiveMetres, housesPerHundredStreetMetres: z.number().positive(), share, frontageMetres: range, depthMetres: range })
        .meta({ description: 'Made-up houses where the data has streets but no houses.' }),
      lanes: z.strictObject({
        note,
        laneMetres: positiveMetres,
        edgesMetres: metres.meta({ description: 'What a road is wider than its lanes, both edges together.' }),
        narrowestLaneMetres: positiveMetres,
        medianMetres: metres,
        whenUnknown: z.record(z.string(), z.number().int().positive()),
      }),
      flyovers: z.strictObject({
        note,
        levelMetres: positiveMetres,
        slope: z.number().positive(),
        steepestSlope: z.number().positive(),
        smoothedTimes: z.number().int().nonnegative().meta({ description: 'How often the creases at the foot and the top of a ramp are rounded off.' }),
        pointEveryMetres: positiveMetres,
        longestPieceMetres: positiveMetres.meta({ description: 'A long flyover is cut into pieces of this length: the game builds only those near the player.' }),
        raisedFromMetres: positiveMetres.meta({ description: 'A road less high than this simply lies on the ground.' }),
        overWater: z.strictObject({ note, aboveBanksMetres: metres }),
        metro: z
          .strictObject({ heightMetres: positiveMetres, widthMetres: positiveMetres, singleTrackWidthMetres: positiveMetres, tracksApartAtMostMetres: positiveMetres, slope: z.number().positive() })
          .meta({ description: 'The metro line on its pillars: both tracks share one deck. It goes higher where it crosses a flyover.' }),
      }),
      trafficNetwork: z.strictObject({
        note,
        joinsRoadKinds: z.array(roadKind).meta({ description: 'The kinds of road of the detailed map a road from outside may go on as.' }),
        joinWithinMetres: positiveMetres,
        closesGapsWithinMetres: metres,
        longestLinkMetres: positiveMetres.meta({ description: 'A straight road gets a point for traffic at least this often.' }),
        bendMetres: positiveMetres.meta({ description: 'A point less than this off the straight line is left out.' }),
      }),
      roadside: z.strictObject({
        note,
        reachMetres: positiveMetres.meta({ description: 'Something marked further than this from the edge of a bigger road does not belong to one.' }),
        onRoadWithinMetres: positiveMetres.meta({ description: 'Something marked this near the middle of a road lies on it.' }),
        dividers: z
          .strictObject({
            pieceMetres: positiveMetres,
            narrowestGapMetres: positiveMetres.meta({ description: 'Two carriageways nearer to each other than this get no kerb between them.' }),
            plants: z.strictObject({ onKerbsFromMetres: positiveMetres, share, everyMetres: range, sizeMetres: range, kinds: z.array(z.string()).min(1) }).meta({ description: 'Bushes stand on kerbs at least this wide; share = how many of the pieces have some. kinds are from street-styles.json → nala → litter. Works at once.' }),
            lamps: z.strictObject({ kind: z.string(), everyMetres: positiveMetres }),
          })
          .meta({ description: 'The kerb between two carriageways. How wide it gets is in roadDetails → dividers.' }),
        busStops: z.strictObject({
          note,
          kind: z.string(),
          pastRoadEdgeMetres: metres,
          lengthMetres: positiveMetres,
          depthMetres: positiveMetres,
          slidesAtMostMetres: metres,
          slideStepMetres: positiveMetres,
          madeUpOnKinds: z.array(roadKind),
          madeUpEveryMetres: positiveMetres.meta({ description: 'A place for one is looked for this often along the road.' }),
          madeUpApartMetres: positiveMetres,
          boardOutMetres: metres,
          board: z.strictObject({ lines: z.array(z.string()).min(1), bottomMetres: metres, widthMetres: positiveMetres, heightMetres: positiveMetres, boardColour: colourName, letteringColour: colourName }),
        }),
        petrolPumps: z
          .strictObject({
            lengthMetres: positiveMetres,
            depthMetres: positiveMetres,
            things: z.array(z.strictObject({ kind: z.string(), aheadMetres: z.number(), leftMetres: z.number(), turnDegrees: z.number() })),
          })
          .meta({ description: 'The ground a petrol pump takes up beside the road, and what stands on it: how far ahead and to the left of its middle, for who drives past.' }),
        directionBoards: z
          .strictObject({
            beforeSignalMetres: positiveMetres.meta({ description: 'How far before the stop line.' }),
            fromHalfWidthMetres: positiveMetres.meta({ description: 'Only on roads at least twice this wide.' }),
            postKind: z.string(),
            pastRoadEdgeMetres: metres,
            boardOverRoadMetres: metres.meta({ description: 'From the post to the middle of the board.' }),
            boardBeforePostMetres: metres,
            looksRoundMetres: positiveMetres.meta({ description: 'Where a road leads is read off this far from the junction.' }),
            straightWithinDegrees: z.number().positive().max(90),
            arrows: z.strictObject({ ahead: z.string(), left: z.string(), right: z.string() }),
            board: z.strictObject({ bottomMetres: metres, widthMetres: positiveMetres, heightMetres: positiveMetres, boardColour: colourName, letteringColour: colourName }),
          })
          .meta({ description: 'Green boards over the road before a signal, with the names of the roads that lead on from there.' }),
      }),
    })
    .meta({ description: 'The simple city round the detailed map (map-area.json → outerArea).' }),
  clearedRoads: z.strictObject({
    dropWhenShareOnRoadAtLeast: share.meta({ description: 'A real building is dropped from a cleared road when at least this share of its footprint stands on the road.' }),
    dropWhenCoversMiddleMetres: positiveMetres.meta({ description: 'A real building is dropped when at least this many metres of the middle of a painted road run through it.' }),
    note,
  }),
  gapBetweenRoadAndHouseMetres: metres,
  trimOffRoads: z
    .strictObject({ keepAtLeastShareOfGround: share, keepFromSquareMetres: positiveMetres, note })
    .meta({ description: 'Real outlines that lie over a road are cut back to its edge. One with less than this left over is left out.' }),
  houseWalls: z.strictObject({
    note,
    closeGapsUpToMetres: metres.meta({ description: 'House walls move out to meet the neighbour across gaps up to this wide.' }),
    closeLastGapsUpToMetres: metres.meta({ description: 'The same once more, after the strips left along the roads have been built on.' }),
    vergeFromRoadWidthMetres: metres,
    clearOfRoadMetres: metres.meta({ description: 'A moved wall may come this close to a road. A little less than gapBetweenRoadAndHouseMetres, or a corner beside a slightly bent lane could never close.' }),
    mostOverlapSquareMetres: metres.meta({ description: 'A moved house that covers more than this of a neighbour goes back to where it was.' }),
  }),
  leftoverPlots: z
    .strictObject({ shortestFrontageMetres: positiveMetres, minDepthMetres: positiveMetres, lookEveryMetres: positiveMetres })
    .meta({ description: 'The smallest plots that still get a house on the second pass along the roads; the rest is as in plots.' }),
  emptyPlots: z.strictObject({
    note,
    share: share.meta({ description: 'How many of the plots the builder would put a made-up house on stay empty.' }),
    pockets: z.strictObject({ shortestFrontageMetres: positiveMetres, minDepthMetres: positiveMetres, note }),
    walls: z.strictObject({
      shareOfPlots: share,
      pieceLengthMetres: positiveMetres,
      clearOfFrontsMetres: metres.meta({ description: 'No piece this close to the front of a house.' }),
      kinds: z.array(weighted(z.string().nullable())).min(1).meta({ description: 'What each piece of the boundary is: a kind from street-styles.json → fences, or null where it has fallen.' }),
    }),
    dump: z.strictObject({
      shareOfPlots: share,
      kinds: z.record(z.string(), z.strictObject({ perHundredSquareMetres: z.number().nonnegative(), sizeMetres: range })).meta({ description: 'Each needs a look in street-styles.json → nala → litter → kinds.' }),
    }),
  }),
  canalBankClearanceMetres: metres,
  waterwayWidthsMetres: z
    .record(z.string(), positiveMetres)
    .meta({ description: 'Width for canals and drains that OSM gives no width for. Keyed by the OSM "waterway" tag.' }),
  nala: z
    .strictObject({
      note,
      osmWayId: z.number().int().meta({ description: 'The OSM waterway that is the nala. It must be one the builder draws (a waterway kind listed in waterwayWidthsMetres).' }),
      sunkenBeyondMapMetres: metres.meta({ description: 'The channel is dug into the ground along the map and this far past its edges; beyond that it is painted flat.' }),
      sunkenNote: note,
      sampleEveryMetres: positiveMetres.meta({ description: 'The centre line and the bed’s depths are written out once every this many metres.' }),
      bankWidthMetres: positiveMetres.meta({ description: 'The strip of dirt between each wall and the water.' }),
      waterSurfaceBelowGroundMetres: positiveMetres.meta({ description: 'How far below street level the water stands; the bank slopes down by this much.' }),
      bedDepthMetres: range.meta({ description: 'How deep the water is away from the edges.' }),
      bedChangesEveryMetres: positiveMetres.meta({ description: 'A new depth is picked once every this many metres along the channel.' }),
      bedNote: note,
      wall: z.strictObject({
        note,
        pieceLengthMetres: range,
        heightMetres: range.meta({ description: 'Each standing piece picks its own height, so the top of the wall is uneven.' }),
        crumbledShare: share.meta({ description: 'How many pieces have fallen to low rubble that anyone can cross.' }),
        crumbledHeightMetres: range,
        missingShare: share.meta({ description: 'How many pieces are gone altogether.' }),
        brokenPieceAtLeastMetres: positiveMetres.meta({ description: 'A crumbled or missing piece is never shorter than this, so a vehicle fits through.' }),
      }),
      litter: z.strictObject({
        note,
        kinds: z
          .record(
            z.string(),
            z.strictObject({
              perHundredMetres: z.number().nonnegative().meta({ description: 'How many lie along 100 m of one bank.' }),
              sizeMetres: range,
              fromWallShare: range.meta({ description: '0 = against the wall, 1 = at the water’s edge, more than 1 = floating on the water.' }),
            }),
          )
          .meta({ description: 'Keyed by kind of litter; each needs a look in street-styles.json → nala → litter.' }),
      }),
    })
    .meta({ description: 'The nala: the one canal the player can climb down into.' }),
  areaTags: z
    .array(z.strictObject({ tag: z.string(), value: z.string(), kind: areaKind }))
    .meta({ description: 'Which OSM tags make a park, water or wetland.' }),
  plots: z.strictObject({
    frontageMetres: range,
    shortestFrontageMetres: positiveMetres,
    minDepthMetres: positiveMetres,
    maxDepthMetres: range.meta({ description: 'Each plot picks its own depth limit between these.' }),
    maxOverlapSquareMetres: metres.meta({ description: 'How much a generated house may overlap buildings already placed. Keep it tiny: this only absorbs rounding.' }),
    note,
  }),
  realBuildingOverlaps: z.strictObject({
    note,
    dropSmallerWhenCoveredShare: share.meta({ description: 'Two real outlines sometimes cover the same ground (the same house traced twice, or a small outline inside a big one). When more than this share of the smaller one lies inside the bigger one, the smaller one is left out.' }),
    sampleStepMetres: positiveMetres.meta({ description: 'The shared ground is measured by testing points this far apart. Smaller = more exact and slower.' }),
    pullCornerBackAtMostMetres: positiveMetres.meta({ description: "A corner of one real outline that pokes into its neighbour is pulled back onto the neighbour's wall, but only when that moves it this far at most. Deeper overlaps are left alone and show up in npm run map:check." }),
    keepAtLeastShareOfGround: share.meta({ description: 'A house keeps its old outline when pulling its corners back would leave it less than this share of its ground.' }),
  }),
  buildings: z.strictObject({
    floors: z.array(weighted(z.number().int().positive())).min(1),
    mostFloorsByFootprint: z
      .array(
        z.strictObject({
          fromSquareMetres: z.number().min(0).meta({ description: 'This limit holds for footprints from this size up to the next entry.' }),
          mostFloors: z.number().int().positive(),
        }),
      )
      .min(1)
      .meta({ description: 'The tallest a building may be for the ground it stands on, smallest size first (the first entry must start at 0). Stops a room-sized outline from becoming a thin tower. Floors set by hand in data/reality/buildings.json are not limited.' }),
    wallColours: z
      .array(weighted(colourName).extend({ finish: wallFinish }))
      .min(1)
      .meta({ description: 'Each option is a colour plus the wall finish it goes with (bare brick looks different from painted plaster).' }),
    roofColours: z.array(weighted(colourName)).min(1),
    waterTanks: z.strictObject({ shareOfRoofs: share, colours: z.array(weighted(colourName)).min(1), note }),
    frontWallReachMetres: metres.meta({ description: 'A wall of a real outline counts as its front (balconies, wires) when it is this close to a road edge.' }),
    touchesRoadWithinMetres: metres.meta({ description: 'A building with a corner this close to a road edge touches that road: it takes the road\'s shop chance, and buildings.json corrections by facing road match it. At most frontWallReachMetres.' }),
    stairRoom: z.strictObject({ share, minRoofAreaSquareMetres: positiveMetres, note }).meta({ description: 'The small room over the staircase on most roofs (mumty).' }),
    balconies: z.strictObject({
      share,
      laundryShare: share,
      minFrontageMetres: positiveMetres,
      blockWallShare: share.meta({ description: 'How many houses with balconies have a wall of concrete blocks with square holes in front instead of iron bars.' }),
      note,
    }),
    cornerHouses: z.strictObject({ widerRoadAtLeastTimes: z.number().min(1), note }),
    builtOut: z.strictObject({ share, fromFloor: z.number().int().positive(), note }),
    bareBrickSides: z.strictObject({ share, note }).meta({ description: 'Plastered and tiled houses that are painted only where they face a road.' }),
    cementSides: z.strictObject({ share, colours: z.array(weighted(colourName)).min(1), note }).meta({ description: 'Of the houses whose sides are not bare brick: how many have sides of bare cement.' }),
    twoColours: z.strictObject({ share, note }).meta({ description: 'Houses with another colour from the first floor up, picked from wallColours.' }),
    floorHeightMetres: range.meta({ description: 'From one floor to the next; every house gets its own.' }),
    balconyPanelShare: share.meta({ description: 'Of the balconies that are not block walls: how many have a low solid wall instead of bars.' }),
    plinths: z
      .strictObject({
        note,
        shops: z.array(weighted(metres)).min(1).meta({ description: 'How far a house with shops is lifted above the street, in metres.' }),
        homes: z.array(weighted(metres)).min(1),
        shopEntrances: z.array(weighted(entranceKind)).min(1),
        homeEntrances: z.array(weighted(entranceKind)).min(1),
        ontoRoadMetres: metres.meta({ description: 'Steps in a gali come this far onto the road.' }),
        furthestOutMetres: positiveMetres.meta({ description: 'On a wide verge they come out no further than this.' }),
      })
      .meta({ description: 'Houses are not level with the street. How steps and ramps look: building-styles.json → entrances.' }),
  }),
  poles: z.strictObject({
    note,
    onRoadKinds: z.array(roadKind),
    minRoadWidthMetres: positiveMetres,
    pastRoadEdgeMetres: metres.meta({ description: 'How far past the edge of the road the middle of a pole stands. Less than gapBetweenRoadAndHouseMetres, or it would stand in a house.' }),
    pastRoadEdgeNote: note,
    lookAlongMetres: z.array(z.number()).min(1).meta({ description: 'Where a pole goes if its own spot is taken, on another road or under a balcony: so many metres further along (or back), the first that is free.' }),
    clearOfBalconiesMetres: metres,
    spacingMetres: range,
    heightMetres: range,
    cablesBetweenPoles: range.meta({ description: 'How many cables run from one pole to the next; picked per span.' }),
    houseConnectionsPerPole: range,
    houseConnectionReachMetres: positiveMetres,
  }),
  pedestrianRoadKinds: z.array(roadKind).min(1).meta({ description: 'Roads people walk along. Only these stretches of the road network are used by the crowd.' }),
  drivableRoadKinds: z.array(roadKind).min(1).meta({ description: 'Roads traffic drives along (which vehicles use which is in traffic.json → fleet). The road network is every stretch that is walked or driven.' }),
  roadClearance: z.strictObject({
    note,
    checkEveryMetres: positiveMetres,
  }),
  parkedVehicles: z.strictObject({
    note,
    byRoadKind: z.record(
      roadKind,
      z.strictObject({ gapMetres: range, types: z.array(weighted(z.string())) }).nullable().meta({ description: 'null = no parking on this kind of road.' }),
    ),
    twoWheelersOnlyBelowRoadWidthMetres: positiveMetres,
    keepClearOfRoadEndsMetres: metres,
    insetFromRoadEdgeMetres: metres,
    keepClearOfPolesMetres: metres,
    headingWobbleDegrees: metres.meta({ description: 'Parked vehicles are never perfectly straight; each turns up to this much either way.' }),
    colours: z.array(weighted(colourName)).min(1),
  }),
  parkingGrounds: z.strictObject({
    note,
    rowGapMetres: positiveMetres.meta({ description: 'From the middle of one row of vehicles to the middle of the next.' }),
    rowGapNote: note,
    bayWidthMetres: positiveMetres.meta({ description: 'The room one vehicle gets along its row.' }),
    filledShare: share.meta({ description: 'How many of the bays have a vehicle in them.' }),
    types: z.array(weighted(z.string())).min(1).meta({ description: 'The kinds of vehicle that stand here (a kind from street-styles.json → vehicles).' }),
    sheds: z.strictObject({
      note,
      startShare: share.meta({ description: 'The chance that a bay outside a shed is where the next shed begins.' }),
      baysLong: range.meta({ description: 'How many bays one shed covers.' }),
      depthMetres: positiveMetres.meta({ description: 'The roof’s size across the row: enough to cover a car nose to tail.' }),
      heightMetres: range,
    }),
  }),
  roadside: z.strictObject({
    note,
    fencePieceLengthMetres: positiveMetres.meta({ description: 'A fence is stored as straight pieces about this long, so it can follow sloping ground and be cut where a road crosses.' }),
    fenceOpenBeyondRoadEdgeMetres: metres.meta({ description: 'Where a road crosses a fence line, the gap is the road’s width plus this much on each side.' }),
    keepClearOfPeopleMetres: metres.meta({ description: 'No house comes this close to a person or thing placed by hand.' }),
    keepClearOfFencesMetres: metres.meta({ description: 'Generated houses, trees and parked vehicles keep this far from a fence line.' }),
  }),
  shopkeepers: z.strictObject({
    note,
    shareOfShopFronts: share.meta({ description: 'What share of ground-floor shops have their shopkeeper in one of the open shops.' }),
    types: z.array(weighted(z.string())).min(1).meta({ description: 'Who sits there: ids from npc-types.json and how common each is.' }),
    insideShopMetres: metres.meta({ description: 'How far in from the front they are: behind the counter, before the shelves (building-styles.json → shopGroundFloor → inside).' }),
    alongShopShare: range.meta({ description: 'Where in the width of the shop: 0 = its left side, 1 = its right side, seen from the street.' }),
    sittingShare: share.meta({ description: 'How many sit on a stool; the rest stand.' }),
    keepParkedVehiclesClearMetres: metres.meta({ description: 'No vehicle is parked closer than this to someone who stays put (a shopkeeper, a vendor).' }),
  }),
  streetMess: z.strictObject({
    note,
    roadKinds: z.array(roadKind).meta({ description: 'A road kind left out stays clean.' }),
    garbage: z
      .array(z.strictObject({
        note,
        roadKinds: z.array(roadKind),
        minRoadWidthMetres: metres.meta({ description: 'Narrower roads of these kinds stay without it.' }),
        kinds: z.record(
          z.string(),
          z.strictObject({
            perHundredMetres: z.number().nonnegative().meta({ description: 'How many along 100 m of road, both sides together.' }),
            sizeMetres: range,
            acrossShare: range.meta({ description: 'How far from the middle of the road, as a share of half its width: 0 = the middle, 1 = the edge, more = past it.' }),
          }),
        ),
      }))
      .meta({ description: 'Kachra lying along the roads that nobody sweeps, on top of the building rubble. Each kind needs a look in street-styles.json → nala → litter → kinds.' }),
    byRoadWidth: z
      .array(
        z.strictObject({
          fromWidthMetres: metres,
          perHundredMetres: z.number().nonnegative().meta({ description: 'How many heaps or slabs lie along 100 m of road, both sides together.' }),
          sizeMetres: range,
        }),
      )
      .min(1)
      .refine((steps) => steps[0].fromWidthMetres === 0 && steps.every((step, index) => index === 0 || step.fromWidthMetres > steps[index - 1].fromWidthMetres), { message: 'Start at 0 and go up' })
      .meta({ description: 'The last entry that starts at or below the width of the road holds.' }),
    pastRoadEdgeMetres: z.strictObject({ min: z.number(), max: z.number() }).meta({ description: 'How far past the edge of the road the middle of a heap lies. Less than 0 = on the road.' }),
    kinds: z.array(weighted(z.string())).min(1).meta({ description: 'What may lie there; each needs a look in street-styles.json → nala → litter → kinds.' }),
    bits: z
      .strictObject({ onKind: z.string(), kind: z.string(), count: range, sizeMetres: range, withinHeapSizes: z.number().positive() })
      .meta({ description: 'Small pieces scattered on and around each thing of onKind, up to withinHeapSizes times its own size from its middle.' }),
  }),
  galiBoards: z
    .strictObject({
      note,
      lines: z.array(z.string()).min(1).meta({ description: 'What is written on it. {block} and {number} are filled in.' }),
      thing: z.string().meta({ description: 'Its posts: a kind from street-styles.json → roadsideThings.' }),
      bottomMetres: positiveMetres,
      widthMetres: positiveMetres,
      heightMetres: positiveMetres,
      boardColour: colourName,
      letteringColour: colourName,
      besideGaliMetres: range.meta({ description: 'How far from the edge of the gali its middle stands; the nearest free spot is taken.' }),
      pastRoadEdgeMetres: z.strictObject({ min: z.number(), max: z.number() }).meta({ description: 'How far in from the edge of the road the gali leaves; less than 0 = still on that road, at its edge.' }),
      oneWithinMetres: positiveMetres.meta({ description: 'Two galis that leave the road closer together than this share one.' }),
    })
    .meta({ description: 'The blue board with its block and number at the mouth of every gali.' }),
  dumpYards: z.strictObject({
    note,
    kinds: z.record(
      z.string(),
      z.strictObject({
        perHundredSquareMetres: z.number().nonnegative().meta({ description: 'How many lie on every 100 m² of the yard.' }),
        sizeMetres: range,
      }),
    ),
  }),
  terrain: z.strictObject({
    note,
    housesNarrowerThanMetres: positiveMetres.meta({ description: 'What stands out of the land and is narrower than this is taken for houses or trees.' }),
    lowestShare: share.meta({ description: 'The height taken is higher than only this share of the heights around: the streets, not the roofs.' }),
    smoothOverMetres: positiveMetres.meta({ description: 'How widely neighbouring points are blended.' }),
    netEveryMetres: positiveMetres.meta({ description: 'How far apart the points of the finished net are.' }),
    waterLevel: z.strictObject({ note, lowestWithinMetres: positiveMetres, smoothOverMetres: positiveMetres, netEveryMetres: positiveMetres }),
  }),
  water: z.strictObject({
    note,
    open: waterDepths.meta({ description: 'Canals, rivers, lakes and ponds.' }),
    nala: waterDepths.meta({ description: 'Drains and nalas.' }),
    bankAtMostShareOfWidth: share,
    meetsNalaOverMetres: positiveMetres,
    raggedMetres: metres,
    raggedEveryMetres: positiveMetres,
    causewaySideMetres: positiveMetres,
    pondsNote: note,
    pondsAtMostMetres: positiveMetres,
    lineLevels: z.strictObject({ everyMetres: positiveMetres, blendMetres: positiveMetres }),
  }),
  flyovers: z.strictObject({
    note,
    sampleEveryMetres: positiveMetres,
    pillarsEveryMetres: positiveMetres,
    wallFromMetres: positiveMetres.meta({ description: 'From this height on the sides of a ramp can’t be walked or driven through.' }),
    solidBelowMetres: positiveMetres.meta({ description: 'A ramp lower than this is closed at its sides, with earth inside; above it the road stands on pillars and is open underneath.' }),
    noHousesWithinMetres: metres,
    noHousesNote: note,
    pillarClearOfRoadsMetres: metres.meta({ description: 'No pillar stands on a road that passes under, or this close to its edge.' }),
  }),
  footbridges: z.strictObject({
    note,
    sampleEveryMetres: positiveMetres.meta({ description: 'A long ramp is cut into pieces no longer than this, so it follows the slope of the land under it.' }),
    columnsEveryMetres: positiveMetres,
    columnClearOfRoadsMetres: metres.meta({ description: 'No column stands on a road, or this close to its edge.' }),
    solidFromMetres: positiveMetres.meta({ description: 'Whoever is on the ground bumps into a ramp or stairs from this height on; lower than this they step onto it.' }),
    solidUpToMetres: positiveMetres.meta({ description: 'Higher than this there is room to pass underneath.' }),
    keepClearMetres: metres.meta({ description: 'No tree, pole, parked vehicle or rubbish this close to it.' }),
  }),
  raisedRoads: z.strictObject({
    note,
    sampleEveryMetres: positiveMetres.meta({ description: 'The raised road’s line and its heights are written out once every this many metres.' }),
    flatBeyondRoadEdgeMetres: metres.meta({ description: 'The ground stays at the road’s height this far past the road’s edge, so house fronts and parked vehicles beside it stand level.' }),
    sideSlopeMetres: positiveMetres.meta({ description: 'The width of the slope from the flat top down to street level, on both sides.' }),
    sideSlopeNote: note,
    galis: z
      .strictObject({
        note,
        share: share.meta({ description: 'How many of the galis that are long enough are raised.' }),
        heightMetres: range,
        rampMetres: positiveMetres.meta({ description: 'How long the slope is from the road it leaves up to its full height.' }),
        levelAtLeastShare: share.meta({ description: 'A gali of which less than this share would be level, because other lanes keep crossing it, stays as it is.' }),
        flatBeyondRoadEdgeMetres: metres,
        sideSlopeMetres: positiveMetres,
      })
      .meta({ description: 'Galis that were cemented over again and again until they stood higher than the road they leave. Picked by the map builder, by the number of the road.' }),
  }),
  roadDetails: z.strictObject({
    note,
    keepClearOfOtherRoadsMetres: metres.meta({ description: 'Nothing is put this close to where a different road joins or crosses.' }),
    speedBreakers: z.strictObject({
      note,
      byRoadKind: z.record(roadKind, z.strictObject({ gapMetres: range, paintedShare: share }).nullable()),
      minRoadWidthMetres: positiveMetres,
      keepClearOfRoadEndsMetres: metres,
    }),
    manholes: z.strictObject({
      note,
      byRoadKind: z.record(roadKind, z.strictObject({ gapMetres: range }).nullable()),
      sidewaysShareOfHalfWidth: share.meta({ description: 'How far from the middle of the road a cover may sit: 0 = always the middle, 1 = up to the road edge.' }),
      keepClearOfRoadEndsMetres: metres,
    }),
    potholes: z.strictObject({
      note,
      byRoadKind: z.record(roadKind, z.strictObject({ gapMetres: range }).nullable()),
      lengthMetres: range,
      widthMetres: range,
      sidewaysShareOfHalfWidth: share,
      keepClearOfRoadEndsMetres: metres,
    }),
    patches: z
      .strictObject({
        note,
        byRoadKind: z.record(roadKind, z.strictObject({ gapMetres: range, kinds: z.array(weighted(z.string())).min(1) }).nullable()),
        lengthMetres: range,
        widthMetres: range,
        sidewaysShareOfHalfWidth: z.number().positive().meta({ description: 'How far from the middle of the road the middle of a patch may be: 1 = up to the edge.' }),
        keepClearOfRoadEndsMetres: metres,
      })
      .meta({ description: 'Uneven places in the road: new tar on old, trenches filled with cement, bare stones, dried mud, damp spots. How each kind looks is in street-styles.json → roadDetails → patches.' }),
    dividers: z.strictObject({
      note,
      pieceLengthMetres: positiveMetres.meta({ description: 'A divider is saved as short straight pieces of this length.' }),
      kerbWidthMetres: range,
      furthestApartMetres: positiveMetres,
      openBeyondCrossingMetres: metres,
      lowKerbAtMostMetres: positiveMetres.meta({ description: 'How wide the low kerb without a railing gets at most (roads.json → dividers → withRailing).' }),
      lamps: z.strictObject({ note, kind: z.string().min(1).meta({ description: 'A kind from street-styles.json → roadsideThings → kinds; its long side goes across the road.' }), everyMetres: positiveMetres }),
    }),
    drains: z.strictObject({
      note,
      onRoadKinds: z.array(roadKind),
      minRoadWidthMetres: positiveMetres,
      bothSidesFromRoadWidthMetres: positiveMetres,
      centreInsetFromRoadEdgeMetres: metres.meta({ description: 'From the road edge to the middle of the drain.' }),
      pieceLengthMetres: positiveMetres.meta({ description: 'A drain is saved as short straight pieces of this length, each one open or covered.' }),
      coveredShare: share,
      piecesPerStretch: range.meta({ description: 'How many pieces in a row stay open or stay covered before it is picked again.' }),
    }),
    pavements: z.strictObject({
      note,
      onRoadKinds: z.array(roadKind),
      widthMetres: positiveMetres,
      pieceLengthMetres: positiveMetres.meta({ description: 'Saved as short straight pieces of this length, so it can stop for a side road or a house.' }),
      clearOfOtherRoadsMetres: metres,
      clearOfPillarsMetres: metres,
    }),
  }),
  landCover: z.strictObject({
    builtUpClass: z.number().int(),
    treesClass: z.number().int(),
    note,
  }),
  trees: z.strictObject({ perTreeCell: z.number().int().nonnegative(), heightMetres: range, clearanceMetres: metres, note }),
  takenGridCellMetres: positiveMetres.meta({ description: 'Size of the squares used to track which land is already used.' }),
  observedRoadWidths: z.strictObject({
    note,
    spotBelongsWithinMetres: positiveMetres.meta({ description: 'A marked spot belongs to the nearest road if the road passes within this distance of it.' }),
  }),
  paintedRoads: z.strictObject({
    note,
    brush: z
      .strictObject({ startMetres: positiveMetres, stepMetres: positiveMetres, smallestMetres: positiveMetres, widestMetres: positiveMetres })
      .meta({ description: 'The marker and eraser of the 2D layout view: how wide the brush starts, how much one key press changes it, and its limits. All on the ground, in metres.' }),
    cellMetres: positiveMetres.meta({ description: 'Size of the squares the paint is laid on when the builder reads it. Smaller is finer and slower.' }),
    lookEveryMetres: positiveMetres.meta({ description: 'How often along a road the builder looks across it for paint.' }),
    lookSidewaysUpToMetres: positiveMetres.meta({ description: 'How far to each side of a road the builder looks for paint.' }),
    stripBelongsWithinMetres: metres.meta({ description: 'A strip of paint counts for a road only if its near edge is this close to the road\'s line. Keeps a road from taking the paint of the next road over.' }),
    pieceMetres: positiveMetres.meta({ description: 'Looks are taken together in pieces about this long, each giving one width and one middle.' }),
    looksNeededPerPiece: z.number().int().positive().meta({ description: 'A piece with fewer looks that found paint than this is not used.' }),
    furthestMoveMetres: positiveMetres.meta({ description: 'The furthest a road point is moved to reach the middle of the paint.' }),
    addPointWhenOffMetres: positiveMetres.meta({ description: 'Where the middle of the paint lies this far off the road’s line, the road gets a point of its own there.' }),
    addPointNoNearerThanMetres: positiveMetres.meta({ description: 'No such point this close to one the road already has.' }),
    newStretchFromDifferenceMetres: positiveMetres.meta({ description: 'Where the painted width changes by this much, a new stretch with its own width begins.' }),
  }),
  roadWidthMeasurement: z.strictObject({
    note,
    sampleEveryMetres: positiveMetres,
    lookSidewaysUpToMetres: positiveMetres,
    minimumSamples: z.number().int().positive(),
    percentile: share.meta({ description: 'Which of the measured gaps to trust. Low, because gaps from missing houses only make roads look wider.' }),
    widestGaliBelievedMetres: z
      .strictObject({ note, metres: positiveMetres })
      .meta({ description: 'A gali that measures wider than this is not believed: missed roofs in the traced outlines make galis look wide. It gets the guess for its road type instead, until someone confirms it by hand.' }),
    widthMetres: range,
    stretches: z.strictObject({
      note,
      lengthMetres: positiveMetres.meta({ description: 'A road is measured in pieces about this long.' }),
      newStretchFromDifferenceMetres: positiveMetres.meta({ description: 'A piece this much wider or narrower than the stretch before it begins a new stretch.' }),
    }),
    centring: z.strictObject({
      note,
      minimumSamples: z.number().int().positive(),
      ignoreGapsWiderByMetres: metres,
      turnNeedsLooksOverShare: share.meta({ description: 'A piece of road is turned, not just moved sideways, only if its looks are spread over at least this share of its length.' }),
      turnJudgedOverMetres: positiveMetres,
      furthestMoveMetres: positiveMetres,
      smallestMoveMetres: metres,
    }),
  }),
});

// ---------------------------------------------------------------------------
// building-styles.json: how buildings look (sizes in metres, colours by name)
// ---------------------------------------------------------------------------

const box = z.strictObject({ leftMetres: metres, bottomMetres: metres, widthMetres: positiveMetres, heightMetres: positiveMetres });

/** A machine on a wall: how often, and its size [along the wall, up, out from it]. */
const wallUnit = z.strictObject({ shareOfWindows: share, sizeMetres: z.tuple([positiveMetres, positiveMetres, positiveMetres]), colour: colourName, grilleColour: colourName });

/** A spot on a wall where plaster may fall off, and how far the patch may reach from its middle. */
const patchPlace = z.strictObject({ along: metres, up: metres, reachAlong: positiveMetres, reachUp: positiveMetres });

export const buildingStylesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  floorHeightMetres: positiveMetres,
  bayWidthMetres: positiveMetres.meta({ description: 'One window, door or shop per this many metres of wall.' }),
  texturePixelsPerMetre: z.number().int().positive(),
  upperFloor: z.strictObject({
    slabEdge: z.strictObject({ heightMetres: metres, colour: colourName }),
    windowFrame: z.strictObject({
      frameMetres: metres,
      glassColour: colourName,
      skyGlassColour: colourName,
      skyShareOfPane: share.meta({ description: 'How much of a pane, from its top, mirrors the sky.' }),
      frameColour: colourName,
    }),
    windowKinds: z
      .array(
        z.strictObject({
          name: z.string(),
          weight: z.number().positive().meta({ description: 'How common this kind is.' }),
          widthMetres: positiveMetres,
          heightMetres: positiveMetres,
          sillHeightMetres: metres,
          panes: z.number().int().positive(),
          hasGrill: z.boolean(),
          curtainColours: z.array(colourName).meta({ description: 'Empty = no curtains.' }),
          frameColour: colourName.optional().meta({ description: 'Left out = windowFrame → frameColour.' }),
          isArched: z.boolean().optional().meta({ description: 'Its top is a half circle.' }),
        }),
      )
      .min(1)
      .meta({ description: 'The windows and balcony doors mixed along the upper floors. The pattern repeats every nightLights → windows → patternBays by patternFloors.' }),
    grill: z.strictObject({ barEveryMetres: positiveMetres, barWidthMetres: positiveMetres, colour: colourName }),
    ledge: z.strictObject({
      overhangMetres: metres,
      thicknessMetres: positiveMetres,
      gapAboveWindowMetres: metres,
      colour: colourName,
      shadowMetres: metres,
      shadowColour: colourName,
    }),
  }),
  wallFitting: z.strictObject({ note, blankUnderMetres: metres }),
  grime: z.strictObject({
    note,
    streaksPerWindow: range,
    streakWidthMetres: range,
    streakLengthMetres: range,
    streakDarkness: range,
    splashHeightMetres: metres,
    splashDarkness: share,
  }),
  homeGroundFloor: z.strictObject({
    bays: z.array(z.enum(['door', 'window', 'gate'])).min(1).meta({ description: 'What stands side by side along a house’s ground floor, repeating. Start with a door: a narrow house shows only the first.' }),
    plinth: z.strictObject({ heightMetres: metres, colour: colourName }),
    door: box.extend({ frameMetres: metres, openingColour: colourName, paintColours: z.array(colourName).min(1) }),
    gate: box.extend({ colour: colourName, barColour: colourName, barEveryMetres: positiveMetres }).meta({ description: 'The wide iron gate a scooter is wheeled through.' }),
    window: box.extend({ glassColour: colourName, grillColour: colourName }),
    ledge: box.extend({ colour: colourName }),
  }),
  shopGroundFloor: z.strictObject({
    wallColour: colourName,
    step: z.strictObject({ heightMetres: metres, colour: colourName }),
    shutterTints: z.array(colourName).min(1).meta({ description: 'Shutters fade and rust differently: the colour of each is multiplied by one of these.' }),
    boardKinds: z
      .array(weighted(z.enum(['over the shutter', 'high', 'none'])))
      .min(1)
      .meta({ description: 'Where a house has the boards of its shops: a low one over each shutter, big ones in front of the balcony, or none.' }),
    highBoard: z.strictObject({ bottomMetres: positiveMetres, heightMetres: positiveMetres, wordsColourNote: note, smallPrintShare: share }).meta({ description: 'The big boards. smallPrintShare: how much of its height the line under the name takes.' }),
    shutter: z.strictObject({
      sideGapMetres: metres,
      heightMetres: positiveMetres,
      ribEveryMetres: positiveMetres,
      ribDarkness: share,
      boxDarkness: share,
    }),
    signboard: z.strictObject({
      gapAboveShutterMetres: metres,
      sideGapMetres: metres,
      heightMetres: positiveMetres,
      standsOutMetres: metres.meta({ description: 'How far the board stands out from the wall over an open shop.' }),
      font: z.string(),
      nameHeightShare: share.meta({ description: 'Height of the lettering as a share of the board; a long name is drawn smaller so it fits.' }),
    }),
    texturePixelsPerMetre: z.number().int().positive().meta({ description: 'Sharper than the house walls, so the names can be read.' }),
    glowPixelsPerMetre: z.number().int().positive().meta({ description: 'How sharp the light of the open shops and their boards is. Light is soft: half of texturePixelsPerMetre looks the same and takes a quarter of the memory.' }),
    openHours: z.strictObject({ from: z.number().min(0).max(24), to: z.number().min(0).max(24) }).meta({ description: 'Hours of the game clock.' }),
    openShare: share.meta({ description: 'The share of shops on the road that open at all; the rest keep their shutter down.' }),
    inside: z.strictObject({
      note,
      depthMetres: positiveMetres,
      needsBuildingDepthMetres: positiveMetres.meta({ description: 'A shop in a shallower building than this stays shut: its back wall would stick out behind.' }),
      sideDarkness: share,
      ceilingDarkness: share,
      counter: z.strictObject({ heightMetres: positiveMetres, depthMetres: positiveMetres, widthShare: share, backFromFrontMetres: metres, colour: colourName }),
      crates: z.strictObject({ count: z.number().int().positive(), heightMetres: range, depthMetres: positiveMetres, colour: colourName }),
      shelfColour: colourName,
      glowByDay: share.meta({ description: 'How strongly the lights inside show by day.' }),
      glowAtNight: share,
      signGlowShare: share.meta({ description: 'How bright a lit signboard is compared with the inside of the shop.' }),
      plainRoomGlowShare: share.meta({ description: 'The same for the rooms of the ground floors put in by hand: their bare light walls would be one white patch at full strength.' }),
      unlitRoomColours: z.array(colourName).meta({ description: 'Rooms of the ground floors put in by hand that stay dark at night: those with this colour inside.' }),
    }),
    shops: z
      .array(
        z.strictObject({
          name: z.string().min(1).meta({ description: 'Painted on the board. Keep it general: never the name of a real shop.' }),
          boardColour: colourName,
          letteringColour: colourName,
          shutterColour: colourName,
          wallColour: colourName,
          shelves: z.number().int().nonnegative().meta({ description: '0 = bare walls: a workshop, a store room.' }),
          smallPrint: z.string().min(1).meta({ description: 'The line under the name on a big board: what the shop deals in. Never a real name or number.' }),
          itemWidthMetres: range,
          goodsColours: z.array(colourName).min(1),
          shutterAdvert: z
            .strictObject({ lines: z.array(z.string().min(1)).min(1).max(3), colour: colourName })
            .optional()
            .meta({ description: 'Painted across the closed shutter. Keep it general: never a real brand, person or phone number.' }),
          front: z.enum(['crates', 'counter', 'packets', 'garments', 'glass', 'workshop', 'sacks', 'stove', 'furniture']).meta({ description: 'What stands at the front of the open shop: crates of vegetables, a counter, a counter behind strings of packets, clothes on a rail, a glass front, a bench with tools, piled sacks, a stove with a big pan, sofas and cupboards.' }),
          crateColours: z.array(colourName).meta({ description: 'What is heaped in the crates.' }),
        }),
      )
      .min(1)
      .meta({ description: 'The kinds of shop, side by side in one picture; each building starts at a different one.' }),
  }),
  entrances: z
    .strictObject({
      note,
      highestStepMetres: positiveMetres,
      treadMetres: range.meta({ description: 'How deep a step is, by how much room there is.' }),
      steepestRampRisePerMetre: positiveMetres,
      rampSlices: z.number().int().positive().meta({ description: 'Feet follow a ramp in this many small steps.' }),
      rampWidthMetres: positiveMetres,
      terraceDepthMetres: range,
      terraceStepsWidthMetres: positiveMetres,
      besideDoorMetres: metres.meta({ description: 'How much wider than the door its steps are, on each side.' }),
      colours: z.array(weighted(colourName)).min(1),
      plinthColours: z.array(weighted(colourName)).min(1),
    })
    .meta({ description: 'Steps, ramps and terraces in front of the houses (src/world/entrances.ts). How high the houses stand: generation-rules.json → buildings → plinths.' }),
  waterTank: z.strictObject({
    radiusMetres: positiveMetres,
    heightMetres: positiveMetres,
    sides: z.number().int().min(3),
    farSides: z.number().int().min(3).meta({ description: 'The same for tanks more than farBeyondChunks chunks away.' }),
    farBeyondChunks: z.number().int().nonnegative(),
  }),
  finishes: z.strictObject({
    brick: z.strictObject({
      note,
      brickColours: z.array(colourName).min(1),
      mortarColour: colourName,
      brickLengthMetres: positiveMetres,
      brickHeightMetres: positiveMetres,
      mortarMetres: positiveMetres,
    }),
    tiles: z.strictObject({ note, tileSizeMetres: positiveMetres, groutMetres: positiveMetres, groutDarkness: share }),
    patternTiles: z.strictObject({ note, tileSizeMetres: positiveMetres, groutMetres: positiveMetres, groutDarkness: share, darknesses: z.array(share).min(2).meta({ description: 'How dark the tiles are, by turns, along a diagonal.' }) }),
    cladding: z.strictObject({ note, tileLengthMetres: positiveMetres, tileHeightMetres: positiveMetres, groutMetres: positiveMetres, groutDarkness: share, darkness: range }),
  }),
  rooftop: z.strictObject({
    parapetHeightMetres: positiveMetres,
    stairRoom: z.strictObject({
      widthMetres: positiveMetres,
      depthMetres: positiveMetres,
      heightMetres: positiveMetres,
      gapFromBackWallMetres: metres,
      doorColour: colourName,
    }),
  }),
  balcony: z.strictObject({
    depthMetres: positiveMetres,
    sharesOfFrontage: z.array(weighted(share)).min(1).meta({ description: 'How much of the front a balcony takes; every house has its own.' }),
    slabThicknessMetres: positiveMetres,
    slabColour: colourName,
    railing: z.strictObject({ heightMetres: positiveMetres, barEveryMetres: positiveMetres, barWidthMetres: positiveMetres, colours: z.array(colourName).min(1) }),
    panel: z.strictObject({ heightMetres: positiveMetres, railAboveMetres: positiveMetres, colours: z.array(colourName).min(1) }).meta({ description: 'The low solid wall of a balcony, and how far above it its steel rail runs.' }),
    blockWall: z
      .strictObject({
        note,
        heightMetres: positiveMetres,
        holeEveryMetres: positiveMetres.meta({ description: 'From one hole to the next in a row. Every other row is shifted by half of this, as bricks are laid.' }),
        holeWidthMetres: positiveMetres,
        holeHeightMetres: positiveMetres,
        rowEveryMetres: positiveMetres,
        holesFromBottomMetres: metres,
        rowsOfHoles: z.number().int().positive(),
        bleached: z.strictObject({ towards: colourName, share }).meta({ description: 'The wall is bare or sun-bleached cement more than paint: its colour is the house colour moved this far towards another.' }),
        copingHeightMetres: positiveMetres,
        copingOutMetres: metres,
      })
      .meta({ description: 'The other kind of balcony front: a low wall of concrete blocks with square holes, in the colour of the house, the full width of the front.' }),
    builtOut: z
      .strictObject({ note, endPanelShare: share.meta({ description: 'How much of the front is solid brick at each end; the opening is between.' }), beamMetres: positiveMetres, brickTint: colourName, blockWallColour: colourName, bricksStandOutMetres: positiveMetres })
      .meta({ description: 'Upper floors built out to the edge of the balcony (generation-rules.json → buildings → builtOut).' }),
    laundry: z.strictObject({
      colours: z.array(colourName).min(1),
      itemsPerBalcony: range,
      itemWidthMetres: range,
      itemDropMetres: range,
    }),
  }),
  corridor: z
    .strictObject({
      note,
      depthMetres: positiveMetres,
      band: z.strictObject({ belowFloorMetres: metres, aboveFloorMetres: metres, aboveRoofMetres: metres, colour: colourName }).meta({ description: 'The thick painted edge along the outside of every floor and of the roof.' }),
      floorColour: colourName,
      railingColour: colourName,
      pillars: z.strictObject({ everyMetres: positiveMetres, widthMetres: positiveMetres, colours: z.array(colourName).min(1) }),
      lowerWall: z.strictObject({ heightMetres: positiveMetres, colour: colourName, lineMetres: positiveMetres, lineColour: colourName }).meta({ description: 'The ground floor wall up to hip height, and the line of paint on top of it.' }),
      doors: z.strictObject({ everyMetres: positiveMetres, widthMetres: positiveMetres, heightMetres: positiveMetres, colour: colourName }),
      boards: z.strictObject({ widthMetres: positiveMetres, heightMetres: positiveMetres, bottomMetres: metres, colours: z.array(colourName).min(1) }).meta({ description: 'Boards between the doors on the ground floor.' }),
    })
    .meta({ description: 'Open corridors in front of the rooms, one above the other: a school (buildings.json → traced → corridorWalls).' }),
  oldHouses: z.strictObject({
    note,
    patch: z.strictObject({
      corners: z.number().int().min(5),
      smallestCornerShare: share.meta({ description: 'How ragged the edge is: 1 = round.' }),
      outMetres: positiveMetres.meta({ description: 'How far in front of the wall it is drawn, so the two do not flicker.' }),
      cementColour: colourName,
      bricksShowShare: share.meta({ description: 'In how many patches the bricks show; in the others only the cement under the paint.' }),
      bricksSizeShare: share,
    }),
    patchPlaces: z
      .strictObject({ door: z.array(patchPlace), gate: z.array(patchPlace), window: z.array(patchPlace), upperFloor: z.array(patchPlace) })
      .meta({ description: 'Where plaster may fall off in one bay of the ground floor (by what stands in the bay) and of an upper floor: clear of doors and windows.' }),
    door: z.strictObject({ outMetres: positiveMetres, plankMetres: positiveMetres, plankGapDarkness: share }),
    stoneSlabs: z.strictObject({
      colours: z.array(colourName).length(2).meta({ description: 'The slab people sit on, and what it lies on.' }),
      outMetres: positiveMetres,
      stepHeightMetres: positiveMetres,
      benchHeightMetres: positiveMetres,
      benchLengthMetres: positiveMetres,
      legMetres: positiveMetres,
      topMetres: positiveMetres,
    }),
    looseBricks: z.strictObject({ count: range, sizeMetres: z.array(positiveMetres).length(3), outMetres: range, colours: z.array(colourName).min(1) }).meta({ description: 'Along the foot of the front; count is for a house that is worn all over. sizeMetres: length, height, width.' }),
  }),
  closeUpDetails: z.strictObject({
    note,
    visibleWithinChunks: z.number().int().nonnegative(),
    windowLedge: z.strictObject({ outMetres: positiveMetres, thicknessMetres: positiveMetres }),
    trim: z.strictObject({ shareOfBuildings: share, outMetres: positiveMetres, heightMetres: positiveMetres, colours: z.array(colourName).min(1) }).meta({ description: 'A painted band along the front at every floor and on top of the parapet.' }),
    windowSurround: z.strictObject({ shareOfBuildings: share, widthMetres: positiveMetres, outMetres: positiveMetres, colours: z.array(colourName).min(1) }).meta({ description: 'A raised painted border round every window.' }),
    pillars: z.strictObject({ shareOfTrimmed: share, widthMetres: positiveMetres }).meta({ description: 'Upright bands in the trim colour at both ends of the front.' }),
    drainPipe: z.strictObject({ shareOfBuildings: share, thicknessMetres: positiveMetres, fromCornerMetres: metres, colours: z.array(colourName).min(1) }),
    cooler: wallUnit.meta({ description: 'The tin desert cooler standing in front of a window.' }),
    standColour: colourName.meta({ description: 'The iron bracket a cooler or air conditioner sits on.' }),
    airConditioner: wallUnit.meta({ description: 'The outdoor unit of an air conditioner, beside a window.' }),
    awnings: z
      .array(
        z.strictObject({
          kind: z.enum(['none', 'tin', 'tarpaulin', 'striped cloth']),
          weight: z.number().positive(),
          outMetres: range,
          bottomHeightMetres: positiveMetres.meta({ description: 'Of its outer edge: high enough to walk under.' }),
          dropMetres: range.meta({ description: 'How much lower the outer edge is than the wall edge.' }),
          valanceMetres: metres,
          stripes: z.number().int().positive(),
          colourPairs: z.array(z.tuple([colourName, colourName])).min(1),
          hasPoles: z.boolean(),
        }),
      )
      .min(1)
      .meta({ description: 'What hangs over the shops of a house; one kind for the whole front.' }),
    roofPillars: z.strictObject({
      shareOfBuildings: share,
      widthMetres: positiveMetres,
      aboveParapetMetres: metres,
      colour: colourName,
      rodsMetres: positiveMetres,
      rodThicknessMetres: positiveMetres,
      rodColour: colourName,
    }),
    tvDish: z.strictObject({ shareOfBuildings: share, radiusMetres: positiveMetres, poleMetres: positiveMetres, pointsToDegrees: z.number(), tiltUpDegrees: z.number(), colour: colourName }),
  }),
  nightLights: z.strictObject({
    note,
    windows: z.strictObject({
      litShare: share.meta({ description: 'The share of upper-floor windows with a light on at night.' }),
      colours: z.array(weighted(colourName)).min(1),
      brightness: z.number().positive(),
      patternBays: z.number().int().positive(),
      patternFloors: z.number().int().positive(),
    }),
    doorBulbs: z.strictObject({
      shareOfBuildings: share,
      outFromWallMetres: metres,
      poolRadiusMetres: positiveMetres,
      strengthShareOfStreetLamp: share,
    }),
  }),
});

/** One piece of a vehicle. Sizes and offsets are [along, up, across] in metres from the vehicle's centre on the ground. */
const vehiclePart = z.strictObject({
  size: z.tuple([positiveMetres, positiveMetres, positiveMetres]),
  offset: z.tuple([z.number(), z.number(), z.number()]),
  colour: z.string().meta({ description: 'A palette colour name, or "body" for the vehicle’s own randomly picked colour.' }),
  shape: z.enum(['box', 'wheel', 'tube', 'bar', 'ring']).optional().meta({ description: 'box (default); wheel = a disc with its axle across the vehicle; tube = a cylinder lying along it; bar = a cylinder lying across it; ring = a steering wheel facing the rear, its size being [thickness of the rim, height, width].' }),
  topInset: z
    .tuple([metres, metres, metres])
    .optional()
    .meta({ description: 'Boxes only: how far the top face is pulled in at the [front, rear, each side]. Makes slopes such as a windscreen or a bonnet.' }),
  tiltDegrees: z.number().min(-90).max(90).optional().meta({ description: 'Leans the part: positive = its top goes towards the rear.' }),
  driverHolds: z.boolean().optional().meta({ description: 'The driver’s hands close round this part: a bar near both its ends, a ring at both sides.' }),
});

/** A body shape that several vehicle models share. */
const vehicleBody = z.strictObject({
  note,
  drawnAt: z
    .strictObject({ lengthMetres: positiveMetres, widthMetres: positiveMetres, heightMetres: positiveMetres })
    .meta({ description: 'The size the parts below were drawn at. A model that uses this body is stretched from here to its own size.' }),
  seatUpMetres: positiveMetres.optional().meta({ description: 'How high the driver’s hips are, at the drawn size. Left out = as driving.json says for its kind.' }),
  passengerSeatUpMetres: positiveMetres.optional().meta({ description: 'The same for whoever sits behind, on a body whose rear seat is raised. Left out = as driving.json says, moved with the driver’s seat.' }),
  parts: z.array(vehiclePart).min(1),
});

const vehicleModel = z
  .strictObject({
    note,
    name: z.string().optional().meta({ description: 'What this model is called on screen. Left out = the name of its kind in driving.json.' }),
    kind: z.string().min(1).meta({ description: 'The group it belongs to: a key of driving.json → vehicles, and what generation-rules.json → parkedVehicles asks for.' }),
    commonness: z.number().positive().optional().meta({ description: 'How often this model is picked among its kind when parking. Left out = 1.' }),
    lengthMetres: positiveMetres,
    widthMetres: positiveMetres,
    heightMetres: positiveMetres.optional().meta({ description: 'Needed with body: how tall to stretch it.' }),
    twoWheeler: z.boolean(),
    body: z.string().optional().meta({ description: 'A key of vehicleBodies to borrow the shape from.' }),
    parts: z.array(vehiclePart).min(1).optional().meta({ description: 'The vehicle’s own shape, when it doesn’t borrow a body.' }),
    colours: z.array(weighted(colourName)).min(1).optional().meta({ description: 'Paint colours this model comes in. Left out = the colours in generation-rules.json → parkedVehicles.' }),
  })
  .refine((model) => (model.parts === undefined) !== (model.body === undefined), { message: 'A vehicle needs either its own parts or a body, not both' })
  .refine((model) => model.body === undefined || model.heightMetres !== undefined, { message: 'A vehicle that borrows a body needs heightMetres' });

// ---------------------------------------------------------------------------
// street-styles.json: how roads, parks, water, ground and trees look
// ---------------------------------------------------------------------------

/** How worn one kind of surface looks; see street-styles.json → roadSurface for what each part draws. */
const surfaceWear = z.strictObject({
  note,
  baseBrightness: share.meta({ description: '1 = the clean parts show the road colour exactly; lower darkens the whole surface so light specks can stand out.' }),
  grain: z.strictObject({ perSquareMetre: z.number().nonnegative(), sizeMetres: range, strength: share }).meta({ description: 'Small light and dark specks: the stones in tar, the roughness of cement.' }),
  stains: z.strictObject({ count: z.number().int().nonnegative(), radiusMetres: range, strength: share, colour: colourName }),
  dustDrifts: z.strictObject({ count: z.number().int().nonnegative(), radiusMetres: range, strength: share, colour: colourName }),
  repairPatches: z.strictObject({ count: z.number().int().nonnegative(), sizeMetres: range, darkness: share }).meta({ description: 'Darker rectangles where the road was dug up and filled again.' }),
  cracks: z.strictObject({ count: z.number().int().nonnegative(), lengthMetres: range, widthMetres: positiveMetres, darkness: share }),
  slabJoints: z
    .strictObject({ everyMetres: positiveMetres, widthMetres: positiveMetres, darkness: share })
    .nullable()
    .meta({ description: 'Lines across the road where one poured slab ends and the next starts. null = none.' }),
  centreLine: z.strictObject({ dashMetres: positiveMetres, gapMetres: positiveMetres, widthMetres: positiveMetres, colour: colourName, opacity: share }).nullable(),
  bumpScale: z.number().nonnegative(),
});
export type SurfaceWear = z.infer<typeof surfaceWear>;

export const surfaceKind = z.enum([...roadKind.options, 'ground']);
export type SurfaceKind = z.infer<typeof surfaceKind>;

/**
 * A railing or fence drawn as one flat upright picture that repeats along its length: a post, then thin
 * upright bars between a top and a bottom rail. Used for the highway divider and for every kind of fence.
 */
const railingLook = z.strictObject({
  thicknessMetres: positiveMetres.optional().meta({ description: 'How thick a wall is drawn. Left out = one flat picture, which is enough for a fence of bars.' }),
  note,
  heightMetres: positiveMetres.meta({ description: 'From its foot to the top rail.' }),
  footMetres: positiveMetres.optional().meta({ description: 'How high its foot is: for a railing that stands on top of a wall. Left out = on the ground.' }),
  postEveryMetres: positiveMetres,
  postWidthMetres: positiveMetres,
  postColour: colourName,
  railThicknessMetres: positiveMetres,
  railColour: colourName,
  barEveryMetres: positiveMetres.meta({ description: 'How far apart the thin upright bars stand. The same as postEveryMetres = no bars, only posts and rails.' }),
  barWidthMetres: positiveMetres,
  barColour: colourName,
  triangles: z
    .strictObject({ colour: colourName, postColour: colourName })
    .optional()
    .meta({ description: 'Given = the upper part of the bars is painted this colour in hanging triangles, each two panels wide, with every second post in postColour.' }),
  fillColour: colourName.optional().meta({ description: 'Given = a solid wall of this colour behind the posts and rails. Left out = see-through between the bars.' }),
  fillFinish: wallFinish.optional().meta({ description: 'brick = the wall behind the posts shows its bricks, in place of fillColour.' }),
});

export const streetStylesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  roadColours: z.record(roadKind, colourName),
  areaColours: z.record(areaKind, colourName),
  groundColour: colourName,
  groundBeyondMapMetres: positiveMetres.meta({ description: 'The bare ground goes on this far past the edge of the map, so that the edge does not look like a cliff.' }),
  surfaceHeightsMetres: z.strictObject({ park: metres, water: metres, road: metres, note }),
  roundJointSides: z.number().int().min(3),
  fences: z.strictObject({
    note,
    solidThicknessMetres: positiveMetres.meta({ description: 'How thick a fence is for bumping into, unless its kind says so itself (thicknessMetres).' }),
    kinds: z.record(z.string(), railingLook).meta({ description: 'Every kind of fence or wall that data/reality/roadside.json may ask for.' }),
  }),
  stillPeople: z.strictObject({
    note,
    stool: z.strictObject({
      heightMetres: positiveMetres.meta({ description: 'Seat height. The sitting figure is set down so its hips rest on it.' }),
      widthMetres: positiveMetres,
      colour: colourName,
    }),
    solidWidthMetres: positiveMetres.meta({ description: 'How wide a square the player and vehicles cannot pass through, round each person who stays put.' }),
  }),
  signs: z.strictObject({
    note,
    font: z.string(),
    dotsPerMetre: positiveMetres.meta({ description: 'How many dots of the picture there are to a metre of board.' }),
    pictureWidthDots: z.number().int().positive(),
    letterHeightShare: share.meta({ description: 'Height of the letters as a share of their line; a long line is drawn smaller so it fits.' }),
    widestLineShare: share,
    thicknessMetres: positiveMetres,
  }),
  roadsideThings: z.strictObject({
    note,
    kinds: z
      .record(
        z.string(),
        z.strictObject({
          note,
          solidAlongMetres: metres.meta({ description: 'The size of the part nobody can walk or drive through, along its long side. 0 = nothing of it is within reach.' }),
          solidAcrossMetres: metres,
          openingMetres: positiveMetres.optional().meta({ description: 'For a gate that stands open: this much in the middle is free to walk and drive through.' }),
          parts: z
            .array(
              z.strictObject({
                what: z.string().meta({ description: 'Which part this is, for whoever reads the file. Not used by the game.' }),
                colour: colourName,
                alongMetres: positiveMetres.meta({ description: 'Its size along the thing’s long side.' }),
                upMetres: positiveMetres.meta({ description: 'Its height.' }),
                acrossMetres: positiveMetres,
                bottomMetres: z.number().meta({ description: 'How high its underside is above the ground; negative = it goes on into the ground, for a base standing on a slope.' }),
                offsetAlongMetres: z.number().optional().meta({ description: 'How far its middle is from the thing’s middle, along the long side. Left out = 0.' }),
                offsetAcrossMetres: z.number().optional(),
                turnDegrees: z.number().optional().meta({ description: 'Swung round the middle of the whole thing, offset and all, seen from above: for parts that spread out in all directions.' }),
                tiltDegrees: z.number().optional().meta({ description: 'Turned round its own middle, one end of its long side up: for a curve built from short straight pieces.' }),
              }),
            )
            .min(1)
            .meta({ description: 'Every thing is built from plain coloured boxes.' }),
        }),
      )
      .meta({ description: 'Every kind of single thing that data/reality/roadside.json may ask for.' }),
  }),
  sheds: z.strictObject({
    note,
    roofColours: z.array(colourName).min(1).meta({ description: 'Each shed takes one of these.' }),
    roofThicknessMetres: positiveMetres,
    roofOverhangMetres: metres.meta({ description: 'How far the roof sticks out past the posts on every side.' }),
    roofTiltDegrees: z.number().meta({ description: 'A tin roof slopes a little to one long side so rain runs off.' }),
    postColour: colourName,
    postThicknessMetres: positiveMetres,
    postEveryMetres: positiveMetres.meta({ description: 'Roughly how far apart the posts stand along each long side.' }),
  }),
  raisedGround: z.strictObject({
    note,
    squareMetres: positiveMetres.meta({ description: 'The size of the squares the bank’s surface is made of. Smaller follows the slope more smoothly and costs more to draw.' }),
    longestFlatPieceMetres: positiveMetres.meta({ description: 'On a bank, road surfaces are cut into triangles with no side longer than this.' }),
    sinkMetres: metres.meta({ description: 'The bank is drawn this far below its true height.' }),
    sinkNote: note,
  }),
  land: z
    .strictObject({
      note,
      cellMetres: positiveMetres,
      patchMetres: positiveMetres.meta({ description: 'A square is built in patches this wide, one a frame. cellMetres has to be a whole number of them.' }),
      fineWithinMetres: positiveMetres,
      coarseWithinMetres: positiveMetres,
      farPieceMetres: positiveMetres.meta({ description: 'cellMetres has to be a whole number of these.' }),
      farSinksMetres: metres,
      skirtMetres: metres,
      errorMetres: positiveMetres.meta({ description: 'How far a flat piece may lie from the true slope. Roads lie only a few centimetres above the ground, so much more would let the ground through.' }),
      shortestPieceMetres: positiveMetres,
      longestPieceMetres: positiveMetres,
      waterBankPieceMetres: positiveMetres.meta({ description: 'No piece of the bank of a canal, river or pond is longer than this.' }),
      coverEdgeWandersMetres: metres.meta({ description: 'The colour of the ground comes in squares (generation-rules.json → outerArea → groundCover); their edges wander about by this much.' }),
    })
    .refine((land) => land.cellMetres % land.patchMetres === 0 && land.cellMetres % land.farPieceMetres === 0, { message: 'cellMetres must be a whole number of patchMetres and of farPieceMetres' }),
  footbridges: z.strictObject({
    note,
    shownWithinMetres: positiveMetres.meta({ description: 'Drawn only when the player is this close to some part of it: thousands of thin bars nobody can make out from further away.' }),
    steelColour: colourName,
    deckColour: colourName,
    deckThicknessMetres: positiveMetres,
    beamMetres: positiveMetres.meta({ description: 'How thick the steel beams along both edges of the deck are.' }),
    stepHeightMetres: positiveMetres,
    railing: railingLook,
    roof: z.strictObject({ topColour: colourName, undersideColour: colourName, thicknessMetres: positiveMetres, postEveryMetres: positiveMetres, postMetres: positiveMetres }),
    braces: z.strictObject({ onKinds: z.array(footbridgeDeckKind), metres: positiveMetres }).meta({ description: 'The diagonal steel between the roof posts.' }),
    column: z.strictObject({ metres: positiveMetres, footingMetres: positiveMetres, footingHeightMetres: positiveMetres, footingColour: colourName }).meta({ description: 'The columns; those that carry the span over a road stand on a block of cement.' }),
  }),
  flyovers: z.strictObject({
    note,
    shownWithinMetres: positiveMetres.meta({ description: 'A flyover is drawn only when the player is this close to some part of it; further off only its simple shape is.' }),
    keptMetresLonger: metres.meta({ description: 'It is thrown away only this much farther off, or somebody going to and fro would have it built again and again.' }),
    deckColour: colourName,
    concreteColour: colourName,
    deckThicknessMetres: positiveMetres,
    parapet: z.strictObject({ heightMetres: positiveMetres, thicknessMetres: positiveMetres, pieceMetres: positiveMetres.meta({ description: 'The wall is built in pieces about this long; one that would stand on another flyover’s road is left out.' }), atOpeningsPieceMetres: positiveMetres.meta({ description: 'Where another road joins, the wall is cut in pieces this short, so that it ends right at the opening.' }) }),
    slabThicknessMetres: positiveMetres.meta({ description: 'The part of the deck people drive on; the rest of deckThicknessMetres is girders.' }),
    girders: z.strictObject({ note, apartMetres: positiveMetres, widthMetres: positiveMetres, fromEdgeMetres: metres, railwayWidthMetres: positiveMetres }),
    joints: z.strictObject({ note, widthMetres: positiveMetres, colour: colourName }),
    pillar: z.strictObject({ widthMetres: positiveMetres, depthMetres: positiveMetres, twoFromRoadWidthMetres: positiveMetres.meta({ description: 'A road at least this wide stands on two pillars side by side.' }), twoApartShareOfRoadWidth: share, railwayDiameterMetres: positiveMetres.meta({ description: 'The round pillars of the metro.' }) }),
    stripes: z.strictObject({ note, fromMetres: metres, bandMetres: positiveMetres, bands: z.number().int().nonnegative(), colours: z.array(colourName).min(1) }),
    lamps: z.strictObject({ note, fromRoadWidthMetres: positiveMetres, everyMetres: positiveMetres, heightMetres: positiveMetres, armMetres: positiveMetres, poleMetres: positiveMetres, colour: colourName }),
    crossbeam: z.strictObject({ heightMetres: positiveMetres, shareOfRoadWidth: share }),
      tracks: z.strictObject({ note, fromMiddleMetres: positiveMetres, bedWidthMetres: positiveMetres, bedHeightMetres: positiveMetres, bedColour: colourName, railGaugeMetres: positiveMetres, railWidthMetres: positiveMetres, railHeightMetres: positiveMetres, railColour: colourName }),
  }),
  nala: z
    .strictObject({
      note,
      waterColour: colourName,
      waterOpacity: share.meta({ description: '1 = solid; lower lets the bed, and whoever is in the water, show through.' }),
      bankColour: colourName.meta({ description: 'The dry dirt at the foot of the wall.' }),
      mudColour: colourName.meta({ description: 'The wet edge where the bank meets the water.' }),
      bedColour: colourName,
      wall: z.strictObject({
        thicknessMetres: positiveMetres,
        colours: z.array(colourName).min(1).meta({ description: 'Each standing piece takes one of these.' }),
        crumbledColour: colourName,
      }),
      litter: z.strictObject({
        solid: z
          .strictObject({
            note,
            kinds: z.array(z.string()).meta({ description: 'Which of the kinds below are hard.' }),
            fromHeightMetres: metres.meta({ description: 'People have to walk around the ones at least this tall; a lower one is a step to them.' }),
          })
          .meta({ description: 'The litter that is hard, on the streets, along the nala and in the dump yards.' }),
        lumpUnevenness: share.meta({ description: 'How far a heap or bush is pushed in and out of a plain ball.' }),
        note,
        kinds: z
          .record(
            z.string(),
            z.strictObject({
              shape: z.enum(['lump', 'pile', 'pebble', 'scrap', 'disc']).meta({ description: 'lump = a rough ball, part buried; pile = something tipped off a trolley, like sand: a round top and long slopes; pebble = a small lump; scrap = a flat bit; disc = a low round pat.' }),
              heightShareOfSize: z.number().positive().meta({ description: 'How tall it is, as a share of its size (its width).' }),
              colours: z.array(colourName).min(1).meta({ description: 'Each one takes one of these.' }),
            }),
          )
          .meta({ description: 'How each kind of litter in generation-rules.json → nala → litter is drawn.' }),
      }),
    })
    .meta({ description: 'How the nala looks.' }),
  roadSurface: z.strictObject({
    note,
    tileMetres: positiveMetres.meta({ description: 'The wear picture covers a square of road this big, then repeats.' }),
    texturePixels: z.number().int().min(64).max(2048),
    drawOrder: z
      .array(roadKind)
      .refine((kinds) => roadKind.options.every((kind) => kinds.filter((listed) => listed === kind).length === 1), { message: 'List every road kind exactly once' }),
    drawOrderNote: note,
    shoulder: z.strictObject({ note, colour: colourName, heightMetres: metres, extraWidthMetres: z.record(roadKind, metres) }),
    crossings: z
      .strictObject({ note, barMetres: positiveMetres, gapMetres: positiveMetres, stopLineMetres: positiveMetres })
      .meta({ description: 'Zebra crossings and stop lines; how long the bars are is in generation-rules.json → junctions.' }),
    laneLines: z
      .strictObject({ note, colour: colourName, widthMetres: positiveMetres, dashMetres: positiveMetres, gapMetres: positiveMetres, edgeInsetMetres: metres, aboveDeckMetres: positiveMetres, stopAtCrossing: z.strictObject({ fromDegrees: z.number().positive().max(90), fromWidthShare: share }) })
      .meta({ description: 'The white paint on roads that have lanes (generation-rules.json → paintedLanes, or roads.json → roads → lanes): dashes between the lanes, a line along both edges. aboveDeckMetres: how high it lies on a flyover. stopAtCrossing: there is no paint where a road at least this share as wide lies across.' }),
    edgeDust: z
      .strictObject({
        note,
        colour: colourName,
        everyMetres: positiveMetres,
        strength: range.meta({ description: 'How thick it lies at the edge: 0 = not at all, 1 = the road cannot be seen.' }),
        roadKinds: z.array(roadKind),
        ontoRoadShareOfWidth: range.meta({ description: 'How far in the dust reaches, as a share of the width of the road; picked anew every everyMetres.' }),
        pastRoadMetres: metres,
        aboveRoadMetres: metres,
      })
      .meta({ description: 'Dust blown over the edges of the roads, thick at the edge and fading out unevenly towards the middle.' }),
    wear: z.record(surfaceKind, surfaceWear),
  }),
  roadDetails: z.strictObject({
    note,
    speedBreakers: z.strictObject({
      note,
      depthAlongRoadMetres: positiveMetres,
      heightMetres: positiveMetres,
      roundSides: z.number().int().min(2),
      pieceMetres: positiveMetres.meta({ description: 'About how long, across the road, each piece of the hump is.' }),
      keepClearOfRoadEdgeMetres: metres,
      colours: z.array(colourName).min(1).meta({ description: 'Each piece takes one of these.' }),
      wear: z.strictObject({
        heightShare: range.meta({ description: 'A piece is this share of heightMetres tall: 1 = as built, lower = worn down.' }),
        missingMiddlePieceShare: share.meta({ description: 'How many pieces away from the ends have broken off.' }),
        missingEndPieceShare: share.meta({ description: 'How many of the pieces at the two ends have broken off.' }),
      }),
    }),
    manholes: z.strictObject({
      note,
      coverRadiusMetres: positiveMetres,
      coverHeightMetres: positiveMetres,
      coverColour: colourName,
      coverSides: z.number().int().min(3),
      frameSizeMetres: positiveMetres,
      frameHeightMetres: positiveMetres,
      frameColour: colourName,
    }),
    potholes: z.strictObject({ heightMetres: positiveMetres, colour: colourName }),
    patches: z.strictObject({
      note,
      sides: z.number().int().min(5).meta({ description: 'How many corners the ragged outline has.' }),
      raggedness: share.meta({ description: '0 = round, 1 = very ragged.' }),
      outlines: z.number().int().positive().meta({ description: 'How many different outlines there are; every patch takes one of them.' }),
      kinds: z.record(
        z.string(),
        z.strictObject({
          colours: z.array(colourName).min(1),
          heightMetres: positiveMetres.meta({ description: 'How far its top is drawn above the road.' }),
          feltMetres: z.number().meta({ description: 'What wheels feel: more than 0 = a rise, less = a dip.' }),
        }),
      ),
    }),
    dividers: z.strictObject({
      note,
      kerbHeightMetres: positiveMetres,
      kerbBandLengthMetres: positiveMetres.meta({ description: 'The kerb is painted in bands about this long.' }),
      kerbstoneMetres: positiveMetres.meta({ description: 'How wide the painted stone along each edge is. What is left between the two is dirt.' }),
      dirt: z.strictObject({
        note,
        minWidthMetres: positiveMetres.meta({ description: 'A strip narrower than this is kerb only.' }),
        belowKerbMetres: metres,
        colours: z.array(colourName).min(1),
        scattered: z.array(z.strictObject({ colours: z.array(colourName).min(1), perPiece: range, sizeMetres: range, heightMetres: positiveMetres })).meta({ description: 'What lies on it: patches of grass, bits of litter. perPiece = how many on each straight piece (generation-rules.json → roadDetails → dividers → pieceLengthMetres).' }),
      }),
      kerbColours: z.array(colourName).min(1).meta({ description: 'The bands of paint take these in turn.' }),
      railing: railingLook,
    }),
    drains: z.strictObject({
      note,
      channelWidthMetres: positiveMetres,
      channelHeightMetres: positiveMetres,
      channelColour: colourName,
      edgeWidthMetres: positiveMetres,
      edgeHeightMetres: positiveMetres,
      edgeColour: colourName,
      slabLengthMetres: positiveMetres,
      slabGapMetres: metres,
      slabHeightMetres: positiveMetres,
      slabColours: z.array(colourName).min(1),
    }),
    pavements: z.strictObject({
      note,
      heightMetres: positiveMetres.meta({ description: 'Above the road. People step up onto it; every vehicle is stopped by it.' }),
      kerbBandMetres: positiveMetres, jointSlackMetres: metres.meta({ description: 'Pieces of pavement lie end to end with hair cracks between them; this far over its end a wheel still rolls on the same pavement.' }),
      kerbColours: z.array(colourName).min(1).meta({ description: 'The bands painted on the kerb, one after the other.' }),
      slabMetres: positiveMetres,
      slabColour: colourName,
      jointColour: colourName,
      jointMetres: positiveMetres,
    }),
  }),
  trees: z.strictObject({
    trunkColour: colourName,
    canopyColours: z.array(colourName).min(1),
    trunkShareOfHeight: share,
    trunkRadiusMetres: z.strictObject({ top: positiveMetres, bottom: positiveMetres }),
    canopyRadiusShareOfHeight: share,
    canopyFlattening: share,
    canopyDetail: z.number().int().min(0).max(3),
    farCanopyDetail: z.number().int().min(0).max(3).meta({ description: 'The same for trees far away: a quarter of the triangles for each step down.' }),
    farBeyondChunks: z.number().int().nonnegative().meta({ description: 'Trees more than this many chunks away get the simpler shape.' }),
    canopyLobes: z
      .array(z.strictObject({ offset: z.tuple([z.number(), z.number(), z.number()]), radius: z.number().positive() }))
      .min(1)
      .meta({ description: 'The balls of leaves that make up a canopy, as shares of its radius. Every tree uses them, each turned a different way.' }),
    canopyUnevenness: share.meta({ description: 'How far the leaves are pushed in and out at random, so a canopy is not a smooth ball.' }),
    canopyUndersideBrightness: share.meta({ description: 'How bright the bottom of a canopy is compared with its top.' }),
    trunkSides: z.number().int().min(3),
    grown: z.strictObject({
      note,
      withinMetres: positiveMetres,
      drawnAtMost: z.number().int().positive(),
      lookAgainAfterMetres: positiveMetres.meta({ description: 'Which trees are nearest is worked out again after the player has moved this far.' }),
      sinkMetres: metres,
      mostTriangles: z.number().int().positive().meta({ description: 'npm run trees:grow stops if a tree is heavier than this.' }),
      changesToAll: z.record(z.string(), z.unknown()).meta({ description: 'Settings of ez-tree laid over every preset below.' }),
      trees: z.array(z.strictObject({ preset: z.string().meta({ description: 'A preset of ez-tree, e.g. Ash Medium.' }), seed: z.number().int(), changes: z.record(z.string(), z.unknown()) })).min(1),
      leafletPairs: z.number().int().positive(),
      leafPicturePixels: z.number().int().positive(),
      leavesInFarPicture: z.number().int().positive(),
      farPictureRepeats: z.number().positive(),
      maskBelow: share.meta({ description: 'Alpha mask: dots of the leaf picture less solid than this are left out.' }),
    }),
  }),
  poles: z.strictObject({ radiusMetres: z.strictObject({ top: positiveMetres, bottom: positiveMetres }), sides: z.number().int().min(3), colour: colourName }),
  trafficSignals: z.strictObject({
    note,
    drawnWithinMetres: positiveMetres,
    lookAgainAfterMetres: positiveMetres,
    besideRoadMetres: metres.meta({ description: 'From the edge of the road to the middle of the pole.' }),
    pole: z.strictObject({ heightMetres: positiveMetres, widthMetres: positiveMetres, bandMetres: positiveMetres, colours: z.array(colourName).min(1), bandsUpToMetres: positiveMetres, colourAbove: colourName }).meta({ description: 'Painted in bands up to bandsUpToMetres.' }),
    box: z.strictObject({ bottomMetres: positiveMetres, heightMetres: positiveMetres, widthMetres: positiveMetres, depthMetres: positiveMetres, colour: colourName }).meta({ description: 'What the lamps sit in.' }),
    lampRadiusMetres: positiveMetres,
    lamps: z.strictObject({ red: colourName, amber: colourName, green: colourName }),
    unlitBrightness: share,
  }),
  streetLamps: z.strictObject({
    note,
    onEveryNthPole: z.number().int().min(1),
    heightShareOfPole: share,
    head: z.strictObject({ widthMetres: positiveMetres, heightMetres: positiveMetres, sides: z.number().int().min(3) }),
    headColour: colourName,
    lightColour: colourName,
    pool: z.strictObject({
      radiusMetres: positiveMetres,
      brightestShare: share.meta({ description: 'How strong the light on the ground is right under the lamp; it fades to nothing at radiusMetres.' }),
      heightMetres: metres.meta({ description: 'How far above the ground the patch of light is drawn: just over the road, so the road does not hide it.' }),
      fadeNote: note,
      fade: z
        .array(z.strictObject({ at: share, strength: share }))
        .min(2)
        .meta({ description: 'How the light dies away from under the lamp (at 0) to the edge of the patch (at 1).' }),
    }),
    comeOnBelowSunDegrees: z.number(),
    fullyOnBelowSunDegrees: z.number(),
  }),
  headlights: z.strictObject({
    note,
    onKinds: z.array(z.string().min(1)).meta({ description: 'Kinds of vehicle (street-styles.json → vehicles → kind) that have lights.' }),
    oneLampKinds: z.array(z.string().min(1)).meta({ description: 'Kinds with one lamp in the middle; the others have a pair.' }),
    lampHeightMetres: positiveMetres,
    pairApartShareOfWidth: share.meta({ description: 'How far apart a pair of lamps is, as a share of the vehicle’s width.' }),
    headColour: colourName,
    headGlowMetres: positiveMetres,
    tailColour: colourName,
    tailGlowMetres: positiveMetres,
    beam: z.strictObject({ lengthMetres: positiveMetres, widthMetres: positiveMetres, brightestShare: share, heightMetres: metres }),
  }),
  wires: z.strictObject({
    colour: colourName,
    sagShareOfSpan: share.meta({ description: 'How far a cable droops in the middle, as a share of the distance it spans.' }),
    pointsPerSpan: z.number().int().min(2),
    cableSpacingMetres: positiveMetres,
  }),
  standIns: z.strictObject({
    note,
    sides: z.number().int().min(2).meta({ description: 'From how many sides each model is photographed on its left; the right side is the same, mirrored.' }),
    emptyEdgeShare: share.meta({ description: 'Left empty round each picture, or its neighbour would show at the edge from far away.' }),
    shadeTestPastEdgeMetres: metres.meta({ description: 'Whether a card is in the shade is asked this far beside it towards the sun, clear of its own shadow.' }),
    maskBelow: share.meta({ description: 'Dots of a picture less solid than this are left out.' }),
    vehicles: z.strictObject({ fromLengths: z.number().positive(), fromAtLeastMetres: positiveMetres, picturePixels: z.tuple([z.number().int().positive(), z.number().int().positive()]) }),
    heaps: z.strictObject({ picturePixels: z.tuple([z.number().int().positive(), z.number().int().positive()]), withinMetres: positiveMetres }),
    trees: z.strictObject({
      picturePixels: z.tuple([z.number().int().positive(), z.number().int().positive()]),
      crownMiddleShareOfHeight: share.meta({ description: 'Leaves are lit as if the crown were a ball round this height.' }),
      singleLeafLightShare: share.meta({ description: 'How much each leaf’s own direction still counts.' }),
    }),
  }),
  vehicleDrawing: z.strictObject({
    note,
    glass: z.strictObject({ note, colour: colourName, opacity: share }).meta({ description: 'Every part of this colour is a see-through window.' }),
    roundSides: z.number().int().min(6),
    steeringWheel: z.strictObject({ note, rimSides: z.number().int().min(3), aroundSides: z.number().int().min(6) }),
    trackShareOfWidth: share.meta({ description: 'How far apart the left and right wheels are, as a share of the vehicle’s width.' }),
    roundSidesNote: note,
    grips: z.strictObject({ note, fromBarEndMetres: metres, aboveWheelMiddleDegrees: z.number().min(-90).max(90) }),
    wheelSpokes: z.strictObject({ note, bars: z.number().int().min(1), colour: colourName, lengthShare: share, thicknessMetres: positiveMetres, standsProudMetres: metres }),
  }),
  vehicleBodies: z.record(z.string(), vehicleBody),
  vehicles: z.record(z.string(), vehicleModel),
});

// ---------------------------------------------------------------------------
// scene.json: camera, sky, light and loading settings
// ---------------------------------------------------------------------------

export const sceneSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  camera: z.strictObject({
    start: latLon.extend({ note }),
    startDistanceMetres: positiveMetres,
    startHeadingDegrees: z.number().min(0).max(360),
    startTiltDegrees: z.number().min(0).max(90),
    fieldOfViewDegrees: z.number().min(10).max(120),
    nearMetres: positiveMetres,
    farMetres: positiveMetres,
    minDistanceMetres: positiveMetres,
    maxDistanceMetres: positiveMetres,
    maxTiltDegrees: z.number().min(0).max(90),
  }),
  skyColour: colourName,
  fog: z.strictObject({ colour: colourName, startMetres: metres, endMetres: positiveMetres, note }),
  ambientLight: z.strictObject({ skyColour: colourName, groundColour: colourName, intensity: z.number().nonnegative() }),
  sun: z.strictObject({
    colour: colourName,
    intensity: z.number().nonnegative(),
    shadowMapSize: z.number().int().positive(),
    shadowsAnewAfterMetres: positiveMetres.meta({ description: 'Shadows are drawn anew at once when the player has moved this far, whatever shadowsEveryFrames says.' }),
    shadowNormalBiasDots: z.number().nonnegative().meta({ description: 'How far shadow tests are pushed off each surface, in dots of the shadow picture.' }),
    shadowReachMetres: range,
    note,
  }),
  smallThings: z.strictObject({ note, litterWithinMetres: positiveMetres, heapsWithinMetres: positiveMetres, houseDetailsWithinMetres: positiveMetres, dustWithinMetres: positiveMetres }),
  behindHouses: z.strictObject({
    note,
    directions: z.number().int().positive().meta({ description: 'Into how many directions the skyline round the camera is cut.' }),
    ringMetres: positiveMetres.meta({ description: 'The skyline is kept for this step of distance after the other.' }),
    wallsWithinMetres: positiveMetres.meta({ description: 'Only houses this near hide what is behind them.' }),
    shortestWallMetres: positiveMetres.meta({ description: 'Shorter walls are not looked at: they hide next to nothing.' }),
    marginMetres: positiveMetres.meta({ description: 'Everything is taken to be this much bigger than it is, all round.' }),
    lookAgainAfterMetres: positiveMetres.meta({ description: 'The skyline is worked out anew when the camera has moved this far.' }),
  }),
  chunkLoading: z.strictObject({
    radiusPerViewDistance: z.number().positive(),
    radiusChunks: range,
    retryFailedAfterSeconds: z.number().positive().meta({ description: 'How long to wait before asking again for a chunk that failed to load.' }),
    framesBetweenParts: z.number().int().positive().meta({ description: 'While playing, a new piece of the map is built in parts, with this many frames drawn between one part and the next.' }),
    note,
  }),
  famousPlaces: z.strictObject({
    note,
    builtWithinMetres: positiveMetres.meta({ description: 'From the edge of its ground. Further away its simple shape stands there.' }),
    stationsBuiltWithinMetres: positiveMetres.meta({ description: 'The same for metro stations, of which one passes many.' }),
    forgottenBeyondMetres: positiveMetres.meta({ description: 'Must be more than builtWithinMetres, or it would come and go.' }),
    fineWithinMetres: positiveMetres.meta({ description: 'Small work (isFine) is only drawn this close.' }),
    lampColours: z.array(colourName).meta({ description: 'What has one of these colours shines by itself, by night too: lamps, and the ceilings they light up.' }),
    stationGlowAtNight: share.meta({ description: 'Everything in a station of the metro or the railway shines this much in its own colour after dark: it is full of lamps.' }),
    clearColours: z.array(colourName).meta({ description: 'Glass one can see through.' }),
    clearOpacity: share.meta({ description: '1 = one sees nothing through it.' }),
    sectionMetres: positiveMetres.meta({ description: 'It is drawn in squares of this size, so that those behind the camera can be left out.' }),
    buildMillisecondsPerFrame: z.number().positive().meta({ description: 'So much of every frame may go into building one.' }),
  }),
  outerCity: z.strictObject({
    note,
    districtsWithinMetres: positiveMetres.meta({ description: 'Land heights, flyovers and the roads of the traffic are read this far ahead. Must be more than street-styles.json → land → coarseWithinMetres by a few cells.' }),
    farRoofBrightness: share.meta({ description: 'The top of a far house against its walls.' }),
    farHouseSinksMetres: metres.meta({ description: 'How deep a far house stands in the ground, which may slope under it.' }),
    farRoofEdgeMetres: metres.meta({ description: 'The walls go up this much past the roof.' }),
    farHousesPerFrame: z.number().int().positive().meta({ description: 'About this many are worked out in one frame.' }),
    windows: z.strictObject({
      note,
      everyMetres: positiveMetres,
      share,
      widthShare: share,
      heightShare: share,
      floorEdgeColour: colourName,
      sillColour: colourName,
      glassColours: z.array(colourName).min(1),
      litShare: share,
      litColours: z.array(colourName).min(1),
      brightness: z.number().nonnegative(),
    }),
    farRoads: z.strictObject({ note, fromWidthMetres: metres, liftMetres: z.record(roadKind, metres) }),
  }),
  graphics: z
    .strictObject({
      note,
      keepSmooth: z.strictObject({
        note,
        tooFewFramesPerSecond: z.number().positive(),
        twoStepsBelowShare: share,
        smoothFramesPerSecond: z.number().positive(),
        asGoodAsBestShare: share,
        stepsHelpedShare: z.number().min(1),
        tryStepsAgainBelowShare: share,
        lookEverySeconds: z.number().positive(),
        tryBetterAfterSeconds: z.number().positive(),
        hitchSeconds: z.number().positive().meta({ description: 'A single frame longer than this is not counted.' }),
        hitchesThatCount: z.number().int().positive().meta({ description: 'This many of them in a row are no hitch any more: the computer is that slow.' }),
        behindAnotherTabSeconds: z.number().positive().meta({ description: 'Frames longer than this mean the browser holds the page back, and are not counted.' }),
        tryStepsAgainAfterSeconds: z.number().positive(),
        neverBelowPixelRatio: z.number().positive(),
        steps: z.array(
          z.strictObject({
            sharpnessShare: share.meta({ description: 'Of the sharpness of the player’s level.' }),
            peopleShare: share,
            groundDepth: z.boolean().optional(),
            shadowsEveryFrames: z.number().int().positive(),
            camera: z
              .strictObject({ cornerShade: z.boolean(), hazeSteps: z.number().int().nonnegative(), mirrors: z.boolean(), motionBlur: z.boolean() })
              .partial()
              .meta({ description: 'false = off, whatever the level says; left out = as the level says.' }),
          }),
        ),
      }),
      touchDeviceLimits: z.strictObject({ note, spareChunks: z.number().int().nonnegative(), edgeSamples: z.union([z.literal(0), z.literal(2), z.literal(4)]) }).meta({ description: 'The most of what costs memory that a phone or tablet gets on any level.' }),
      handmadeWallDotsPerMetre: z.number().int().positive().meta({ description: 'How sharp words, bricks and shutters on the ground floors put in by hand are (data/reality/buildings.json → handmadeFronts). Only these need a picture, one for all the walls of a chunk; plain paint takes none.' }),
      handmadeSheetWidthDots: z.number().int().positive().meta({ description: 'How wide that picture may be; it gets as high as it needs.' }),
      trialSeconds: z.number().positive().meta({ description: 'Until the game has been played this long, a page that closes by itself counts as a crash, and the next start takes the graphics level below.' }),
      startLevel: z.strictObject({ note, computers: z.string(), touchDevices: z.string(), weakGraphicsChips: z.array(z.string().min(1)), weakComputers: z.string() }).meta({ description: 'The level id used until the player picks one.' }),
      levels: z
        .array(
          z.strictObject({
            id: z.string(),
            name: z.string().meta({ description: 'Shown in Settings.' }),
            maxPixelRatio: z.number().positive().meta({ description: 'Sharpness cap: screen pixels drawn per point, at most.' }),
            shadows: z.boolean().meta({ description: 'Where the Shadows switch starts when this level is picked.' }),
            edgeSamples: z.union([z.literal(0), z.literal(2), z.literal(4)]).meta({ description: 'Antialiasing: softens the stair-step look of slanted edges. Starts after a reload.' }),
            shadowSharpnessShare: share,
            shadowsEveryFrames: z.number().int().positive(),
            grownTreesAtMost: z.number().int().nonnegative(),
            richSurfaces: z.boolean().meta({ description: 'Bumps, shine, stains, rust and wet streets (surfaces.json). Off = flat colours, for phones. Starts after a reload.' }),
            spareChunks: z.number().int().nonnegative(),
            farHousesWithinMetres: positiveMetres.meta({ description: 'Beyond the streets, every house this near is drawn as a plain box.' }),
            camera: z
              .strictObject({
                cornerShade: z.boolean(),
                hazeSteps: z.number().int().nonnegative().meta({ description: 'How finely the haze is worked out; 0 = none.' }),
                mirrors: z.boolean(),
                motionBlur: z.boolean(),
              })
              .meta({ description: 'What the camera does (camera-look.json). All off = the picture is shown as drawn, only in film colours.' }),
            drawnAtMostPeople: z.number().int().positive().meta({ description: 'Only this many people, the nearest ones, are drawn and walk at a time.' }),
          }),
        )
        .min(1)
        .meta({ description: 'Cheapest first; Settings steps through them in this order.' }),
    })
    .refine((graphics) => [graphics.startLevel.computers, graphics.startLevel.touchDevices].every((startId) => graphics.levels.some((level) => level.id === startId)), {
      message: 'startLevel must name a level id from levels',
    }),
});

// ---------------------------------------------------------------------------
// character.json: what the player can look like, how they move, the follow camera, UI text
// ---------------------------------------------------------------------------

const labelledOption = z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), label: z.string() });

/** A place in the people model: [out from the body, up, back] in metres. */
const modelSpot = z.tuple([z.number(), z.number(), z.number()]);
const legPose = z.strictObject({
  legRadians: z.number().nullable().meta({ description: 'How far the legs turn forward from hanging straight down; null = keep walking.' }),
  kneeRadians: z.number().nonnegative().meta({ description: 'How far the knees fold back; ignored while the legs keep walking.' }),
  legsOutRadians: z.number().nonnegative().meta({ description: 'How far each leg is turned out to its side.' }),
});
const handsOnLapPose = legPose.extend({
  elbowRadians: z.number().nonnegative(),
  armRadians: z.number().meta({ description: 'How far the arms reach forward.' }),
  armsOutRadians: z.number().optional().meta({ description: 'How far they are lifted to the sides; left out, as in walking.' }),
});
const standingPose = handsOnLapPose.extend({ legRadians: z.null() });
const drivingPose = legPose.extend({
  leanRadians: z.number().nonnegative().meta({ description: 'How far the back leans forward.' }),
  elbowsOut: z.number().nonnegative().meta({ description: 'How far the elbows point out to the sides: 0 = straight down, 1 = as far out as down.' }),
});

export const characterSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  options: z.strictObject({
    outfits: z.array(labelledOption).min(1).meta({ description: 'Each id is an outfit modelled by tools/models/people-and-animals/people.py.' }),
    bodyTypes: z.array(labelledOption.extend({ heightMetres: positiveMetres, widthScale: z.number().positive() })).min(1),
    skinColours: z.array(colourName).min(1),
    hairStyles: z.array(labelledOption.extend({ shape: z.enum(['short', 'long', 'none', 'cap']) })).min(1),
    hairColours: z.array(colourName).min(1),
    shirtColours: z.array(colourName).min(1),
    trouserColours: z.array(colourName).min(1),
  }),
  defaults: z.strictObject({
    outfit: z.string(),
    bodyType: z.string(),
    skinColour: colourName,
    hairStyle: z.string(),
    hairColour: colourName,
    shirtColour: colourName,
    trouserColour: colourName,
  }),
  nameLengthMax: z.number().int().positive(),
  // How far the creator pushes the view sideways so the figure is not behind the panel (share of the screen width).
  creatorViewShiftShare: z.number().min(0).max(0.5),
  figure: z
    .strictObject({
      shoeColour: colourName,
      eyeColour: colourName,
      eyeWhiteColour: colourName,
      lipsColour: colourName,
      capColour: colourName,
      accentColour: colourName.meta({ description: 'Collar, dupatta or blouse of anyone who has no colour of their own for it: the player.' }),
      headSizeFollowsHeight: share,
      seatSinkMetres: metres,
      feetAboveGroundMetres: metres,
      raisedHandRadians: z.number().positive().meta({ description: 'How far out to the side an arm is lifted to show a hand to traffic; 1.57 is level with the shoulder.' }),
      ownEyes: z.strictObject({ note, hiddenAboveMetres: positiveMetres.meta({ description: 'Measured on the model as it was made (1.67 m tall), from its feet.' }) }),
    drawing: z.strictObject({
        note,
        levels: z.array(z.strictObject({ model: z.enum(['near', 'mid', 'far', 'tiny']), upToMetres: positiveMetres, castsShadow: z.boolean() })).min(1),
        unseenBeyondMetres: positiveMetres,
      }),
      standing: z.strictObject({
        note,
        swayRadians: z.number().nonnegative(),
        swaySeconds: z.number().positive(),
        lookRadians: z.number().nonnegative(),
        lookSeconds: z.number().positive(),
        gestureRadians: z.number().nonnegative(),
        gestureSeconds: z.number().positive(),
        nodRadians: z.number().nonnegative(),
      }),
      walk: z.strictObject({
        note,
        swingRadians: z.number().positive(),
        swingGrowsPerEffort: z.number().nonnegative(),
        kneeShareOfSwing: z.number().nonnegative(),
        armShareOfSwing: z.number().nonnegative(),
        elbowRadians: z.number().nonnegative().meta({ description: 'How far the elbows are bent at a walk.' }),
        elbowGrowsPerEffort: z.number().nonnegative(),
        armsOutRadians: z.number().nonnegative().meta({ description: 'How far the arms hang out from the sides.' }),
        twistRadians: z.number().nonnegative().meta({ description: 'How far the shoulders turn against the hips.' }),
        leanIntoRadians: z.number().nonnegative(),
        leanPerEffortRadians: z.number().nonnegative().meta({ description: 'How far the body leans forward for each step of effort above walking.' }),
        bobMetres: metres.meta({ description: 'How far the body dips with every step.' }),
      }),
      swimming: z
        .strictObject({
          leanRadians: z.number().positive().max(1.57).meta({ description: 'How far the body leans forward while swimming; 1.57 is flat on the water.' }),
          kickRadians: z.number().positive().meta({ description: 'How far each leg kicks up and down.' }),
          note,
        })
        .meta({ description: 'The swimming pose (front crawl).' }),
      jumping: z.strictObject({ frontThighRadians: z.number(), frontKneeRadians: z.number(), backThighRadians: z.number(), backKneeRadians: z.number(), armRadians: z.number(), armsOutRadians: z.number(), note }),
      crouching: z.strictObject({ thighRadians: z.number(), kneeRadians: z.number(), leanRadians: z.number(), swingShare: share, note }),
      hands: z
        .strictObject({
          note,
          sizes: z.record(z.string(), z.strictObject({ scale: z.number().positive(), wrist: modelSpot })).meta({ description: 'For every outfit in options → outfits.' }),
          wristSoftnessMetres: positiveMetres.meta({ description: 'How far above and below the wrist the arm bends with it.' }),
          fingerJoints: z
            .array(z.strictObject({ out: z.number(), up: z.number(), littleFingerRaise: metres.meta({ description: 'How much higher up the little finger’s joint is.' }) }))
            .length(3)
            .meta({ description: 'Knuckle, middle joint and last joint.' }),
          jointSoftnessMetres: positiveMetres,
          littleFinger: z.strictObject({ from: z.number(), to: z.number() }).meta({ description: 'How far back along the hand the little finger begins, and where it is wholly itself.' }),
          thumb: z.strictObject({ inFrontOf: z.number(), above: z.number(), insideOf: z.number() }).meta({ description: 'What counts as thumb, and so does not bend with the fingers.' }),
          closedDegrees: z.array(z.number()).length(3).meta({ description: 'How much further each finger joint bends to close round a bar.' }),
          rightHandModelledBack: z.strictObject({ note, bendDegrees: z.array(z.number()).length(3) }),
          barFromWrist: modelSpot,
          reach: z.strictObject({
            note,
            straightestShare: share,
            leanStepRadians: z.number().positive(),
            mostLeanRadians: z.number().nonnegative(),
            forearmShareOfTurn: share,
            rounds: z.number().int().positive(),
          }),
        })
        .meta({ description: 'Hands that can close round something.' }),
      poses: z
        .strictObject({ note, sitting: drivingPose, lowSeat: drivingPose, astride: drivingPose, pushing: drivingPose, resting: handsOnLapPose, passenger: handsOnLapPose, pillion: handsOnLapPose, searched: standingPose, searching: standingPose })
        .meta({ description: 'Driving poses, and resting: someone sitting still on a stool, like a shopkeeper out front; passenger and pillion: people riding along; searched and searching: at the security check of a metro station. A positive turn swings a hanging limb forward.' }),
      note,
    })
    .meta({ description: 'How people look and move.' }),
  movement: z.strictObject({
    walkMetresPerSecond: positiveMetres,
    runMetresPerSecond: positiveMetres.meta({ description: 'A jog: the speed while holding sprint with no stamina left.' }),
    sprintMetresPerSecond: positiveMetres,
    sprintStrideMetres: positiveMetres.meta({ description: 'Sprinting strides are longer than walking ones.' }),
    stamina: z
      .strictObject({
        sprintSeconds: positiveMetres.meta({ description: 'How long a full bar lasts while sprinting.' }),
        refillSeconds: positiveMetres.meta({ description: 'How long an empty bar takes to fill up again while not sprinting.' }),
        sprintAgainAtShare: share.meta({ description: 'After running out, sprinting comes back once the bar is this full.' }),
      })
      .meta({ description: 'Sprint stamina, shown as a bar under the mini-map.' }),
    turnDegreesPerSecond: z.number().positive(),
    collisionRadiusMetres: positiveMetres,
    stepUpMetres: positiveMetres.meta({ description: 'The highest step one walks up without jumping. A higher edge, like the side of a raised shop floor, is a wall.' }),
    strideMetres: positiveMetres.meta({ description: 'How far one step carries the player; sets how fast the legs swing.' }),
    speedUpMetresPerSecondSquared: z.number().positive().meta({ description: 'How quickly the player gets up to speed; stopping is at once.' }),
    limbsSettleSeconds: z.number().positive().meta({ description: 'How long arms and legs take to go from standing to walking and back.' }),
    jump: z
      .strictObject({
        note,
        heightMetres: positiveMetres.meta({ description: 'How high the feet get.' }),
        gravityMetresPerSecondSquared: z.number().positive(),
        legsUpMetres: metres.meta({ description: 'What is this much higher than the feet is still cleared.' }),
      })
      .meta({ description: 'Jumping, with the space bar.' }),
    crouch: z.strictObject({ note, speedShare: share, secondsToBend: z.number().positive(), cameraDownMetres: metres }).meta({ description: 'Crouching, with C.' }),
    slopes: z
      .strictObject({
        note,
        lookAheadMetres: positiveMetres.meta({ description: 'The slope underfoot is measured over this distance in the direction walked.' }),
        steepnessCost: z.number().positive().meta({ description: 'How quickly the pace falls as the slope gets steeper. Tobler found 3.5 for people on foot.' }),
        easiestSlope: z.number().meta({ description: 'The slope walked fastest, as rise over distance; negative is downhill. Tobler found -0.05.' }),
        slowestShare: share.meta({ description: 'However steep it is, the pace never drops below this share of the pace on flat ground.' }),
        sprintDrainPerSlope: z.number().min(0).meta({ description: 'Sprinting uphill empties stamina faster by this much per unit of slope: 8 means a 0.1 slope costs 1.8 times as much.' }),
      })
      .meta({ description: 'How a ramp or bank changes the pace on foot.' }),
    water: z
      .strictObject({
        note,
        wadeSpeedShare: share.meta({ description: 'Walking speed in shallow water, as a share of the speed on dry ground.' }),
        swimWhenDeeperThanMetres: positiveMetres.meta({ description: 'In water deeper than this the player swims instead of wading.' }),
        swimMetresPerSecond: positiveMetres,
        swimStrokeMetres: positiveMetres.meta({ description: 'How far one arm stroke carries a swimmer; sets how fast the arms go round.' }),
        bodyBelowSurfaceMetres: metres.meta({ description: 'How far under the surface a swimmer’s body lies.' }),
        settleMetresPerSecond: positiveMetres.meta({ description: 'How fast the player rises or drops when the ground or the water under them changes height.' }),
      })
      .meta({ description: 'Wading and swimming in the nala.' }),
    note,
  }),
  camera: z.strictObject({
    distanceMetres: positiveMetres,
    minDistanceMetres: positiveMetres,
    maxDistanceMetres: positiveMetres,
    tiltDegrees: z.number().min(5).max(85).meta({ description: '0 would look straight down, 90 level. Same meaning as in Street View links.' }),
    tiltRangeDegrees: range.meta({ description: 'How far the player can tilt the camera by dragging.' }),
    swingBehindDegreesPerSecond: z
      .number()
      .nonnegative()
      .meta({ description: 'While walking, the camera swings back behind the player at this speed (0 = never), like a third-person chase camera.' }),
    swingBehindAfterSeconds: metres.meta({ description: 'After the player drags the camera, wait this long before swinging back behind.' }),
    portrait: z
      .strictObject({ distanceMetres: positiveMetres, tiltDegrees: z.number().min(5).max(90) })
      .meta({ description: 'How the camera frames the player’s face while the character creator is open.' }),
    lookAtHeightMetres: metres,
    followSharpness: z.number().positive().meta({ description: 'How quickly the camera catches up with the player; higher is snappier.' }),
    firstPerson: z.strictObject({
      note,
      fieldOfViewDegrees: z.number().min(20).max(110),
      sprintWidensDegrees: z.number().nonnegative(),
      eyesBelowTopMetres: metres,
      eyesAheadMetres: metres,
      tiltDegrees: z.number().meta({ description: 'Where the eyes start: 90 looks level, less looks down.' }),
      tiltRangeDegrees: range.meta({ description: 'From nearly straight down to nearly straight up; 90 is level.' }),
      lowestTiltWhileDrivingDegrees: z.number().min(0).max(90).meta({ description: 'A driver looks down no further than this: as far as the dials and the knees. 0 is straight down, 90 is level.' }),
      bobMetres: z.strictObject({ walking: metres, sprinting: metres }),
      crouchDownMetres: metres,
      aboveWaterMetres: metres,
      lookDegreesPerPixel: z.strictObject({ turn: z.number().positive(), tilt: z.number().positive() }),
      turnToSpeakerPerSecond: z.number().positive().meta({ description: 'How quickly the eyes find whoever the player talks to; higher is quicker.' }),
    }),
    sidewaysFollowPower: z.number().positive().meta({ description: 'On foot the camera follows less the more sideways the player walks; higher = it leaves sideways walkers alone sooner.' }),
    dragDegreesPerPixel: z
      .strictObject({
        mouse: z.strictObject({ turn: z.number().positive(), tilt: z.number().positive() }),
        finger: z.strictObject({ turn: z.number().positive(), tilt: z.number().positive() }),
      })
      .meta({ description: 'How far the camera turns (left-right) and tilts (up-down) per pixel dragged. A phone is small, so a finger needs more than a mouse.' }),
    wheelZoomPerPixel: z.number().positive().meta({ description: 'How fast the mouse wheel zooms: the distance is multiplied by e^(this × pixels scrolled).' }),
    belowRoofMetres: metres.meta({ description: 'How far under the roof or the deck of a footbridge the camera stays.' }),
    closestToWallMetres: metres.meta({ description: 'When a building is between camera and player, the camera moves in to this far in front of it.' }),
    chunkRadius: z.number().int().positive(),
    note,
  }),
  spawn: latLon.extend({ headingDegrees: z.number().min(0).max(360), note }),
  miniMap: z.strictObject({ rangeMetres: positiveMetres, redrawEveryFrames: z.number().int().positive(), note }),
  fullMap: z.strictObject({
    startRangeMetres: positiveMetres,
    closestRangeMetres: positiveMetres,
    zoomPerScrollNotch: z.number().gt(1).meta({ description: 'How many times bigger the map gets for one notch of the mouse wheel.' }),
    questDotEdgeMarginPixels: z.number().nonnegative(),
    outerCity: z
      .strictObject({ streetsFromPixelsPerMetre: z.number().positive(), detailedMapFromPixelsPerMetre: z.number().positive(), thinnestRoadPixels: z.number().positive(), tilesKept: z.number().int().positive(), namesApartPixels: z.number().positive() })
      .meta({ description: 'Zoomed out, the city round the detailed map is only its bigger roads, parks and water. From streetsFromPixelsPerMetre on, its galis and houses are read as well (tilesKept squares of 1 km at most). The detailed map’s own galis and houses show from detailedMapFromPixelsPerMetre on.' }),
    names: z.strictObject({ regionPixels: z.number().positive(), roadPixels: z.number().positive(), regionsUntilPixelsPerMetre: z.number().positive(), galisFromPixelsPerMetre: z.number().positive(), sameNameApartPixels: z.number().nonnegative() }),
    note,
  }),
  text: z.record(z.string(), z.string()).meta({ description: 'The character creator’s words, in English.' }),
});

// ---------------------------------------------------------------------------
// driving.json: driving any vehicle, getting in and out, engine sounds and horns
// ---------------------------------------------------------------------------

const alongUpAcross = z.tuple([z.number(), z.number(), z.number()]).meta({ description: '[along, up, across] in metres from the vehicle’s centre on the ground; along is forward, across is to the right.' });

const engineSound = z.strictObject({
  note,
  firesPerSecond: z.strictObject({ idle: z.number().positive(), topSpeed: z.number().positive() }).meta({ description: 'How many beats a second, standing still and at top speed.' }),
  throttleBoostFiresPerSecond: z.number().nonnegative().meta({ description: 'Extra beats a second while the throttle is pressed (revving).' }),
  rumbleCutoffHz: z.strictObject({ idle: z.number().positive(), topSpeed: z.number().positive() }).meta({ description: 'Higher = brighter, rougher sound.' }),
  rattleHz: z.number().positive().meta({ description: 'Pitch of the metallic rattle layered over the beats.' }),
  rattleShare: share,
  volume: z.strictObject({ idle: share, topSpeed: share }),
  startSeconds: positiveMetres.meta({ description: 'How long the engine takes to come up to idle after getting in.' }),
  stopSeconds: positiveMetres.meta({ description: 'How long it takes to fade out after getting out.' }),
  smoothingSeconds: positiveMetres.meta({ description: 'How quickly the sound follows speed changes; small = jumpy.' }),
});

const hornSound = z.strictObject({
  note,
  frequenciesHz: z.array(z.number().positive()).min(1).meta({ description: 'Notes played together for each beep.' }),
  waveform: z.enum(['square', 'sine', 'triangle', 'sawtooth']).meta({ description: 'square = harsh horn, sine = clean bell.' }),
  beepSeconds: positiveMetres,
  gapSeconds: metres,
  beeps: z.number().int().positive(),
  volume: share,
});

const vehicleProfile = z.strictObject({
  note,
  name: z.string().meta({ description: 'What the vehicle is called on screen.' }),
  enterPrompt: z.string().meta({ description: 'Shown when the player is next to one. {name} = the model’s name.' }),
  seat: alongUpAcross.meta({ description: 'Where the driver’s hips go; up = 0 means standing on the ground (e.g. pushing a thela).' }),
  ridersAreHidden: z.boolean().optional().meta({ description: 'Nobody can see in through the glass, so whoever sits inside is not drawn.' }),
  passengerSeats: z
    .array(z.strictObject({ seat: alongUpAcross, facing: z.enum(['forward', 'backward']), pose: z.enum(['passenger', 'pillion']), note }))
    .optional()
    .meta({ description: 'Where passengers sit, for vehicles that carry them in traffic (traffic.json → gettingOnAndOff). Left out = no passengers.' }),
  pose: z.enum(['sitting', 'lowSeat', 'astride', 'pushing']).meta({ description: 'How the figure holds itself while driving; poses are in character.json → figure.poses.' }),
  handling: z.strictObject({
    note,
    topSpeedMetresPerSecond: positiveMetres,
    topReverseSpeedMetresPerSecond: positiveMetres,
    accelerationMetresPerSecondSquared: positiveMetres,
    brakingMetresPerSecondSquared: positiveMetres,
    coastingSlowdownMetresPerSecondSquared: positiveMetres,
    maxSteerDegrees: z.number().positive().max(60),
    steerDegreesPerSecond: z.number().positive().meta({ description: 'How quickly the wheels turn when A/D is pressed; lower = gentler.' }),
    maxTurnDegreesPerSecond: z
      .number()
      .positive()
      .meta({ description: 'The fastest the vehicle may swing round, whatever its speed. Without it, steering gets twitchy at high speed.' }),
    wheelbaseMetres: positiveMetres,
    bounceOnCrash: share.meta({ description: 'Share of speed kept, backwards, after hitting something head on.' }),
  }),
  engine: engineSound.nullable().meta({ description: 'null = no engine (e.g. a handcart).' }),
  horn: hornSound,
});

export const drivingSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  startingVehicle: z
    .strictObject({ type: z.string(), colour: colourName, parkedAt: latLon.extend({ headingDegrees: z.number().min(0).max(360), note }) })
    .meta({ description: 'One vehicle that always waits near the start point, so there’s something to drive straight away.' }),
  enterReachMetres: positiveMetres.meta({ description: 'How close to a vehicle’s edge the player must stand to get in.' }),
  exitGapMetres: positiveMetres.meta({ description: 'How far from the vehicle’s side the player steps out.' }),
  slopes: z
    .strictObject({
      note,
      pullMetresPerSecondSquared: z.number().min(0).meta({ description: 'How hard a slope pulls a vehicle downhill, before the steepness is counted in. Real gravity is 9.81.' }),
      engineStrainPerSlope: z.number().min(0).meta({ description: 'How much harder the engine sounds pressed while climbing, per unit of slope: 5 means a 0.1 slope sounds 1.5 times the throttle.' }),
    })
    .meta({ description: 'Driving up and down a ramp or bank.' }),
  water: z
    .strictObject({
      note,
      speedLostSharePerSecond: share.meta({ description: 'Share of its speed a vehicle loses every second while its wheels are in water.' }),
      stallsDeeperThanMetres: positiveMetres.meta({ description: 'In water deeper than this the engine dies for good: the vehicle has sunk.' }),
      sinkMetresPerSecond: positiveMetres.meta({ description: 'How fast a vehicle goes down through water until it rests on the bed.' }),
      fallMetresPerSecond: positiveMetres.meta({ description: 'How fast a vehicle drops to lower dry ground, such as down the bank.' }),
      sunkNoseDownDegrees: z.number().min(0).max(45).meta({ description: 'How far a sunk vehicle ends up tipped forward.' }),
      noseDownDegreesPerSecond: z.number().positive(),
    })
    .meta({ description: 'What happens to a vehicle driven into the nala.' }),
  steering: z.strictObject({
    note,
    straightensTimesFaster: z.number().min(1).meta({ description: 'After letting go, or steering the other way, the wheels come back this many times faster than they turned in.' }),
  }),
  grip: z.strictObject({
    note,
    sidewaysMetresPerSecondSquared: z.number().positive(),
  }),
  enginePull: z.strictObject({
    note,
    fullPullUpToShare: z.number().positive().max(0.95).meta({ description: 'Up to this share of its top speed an engine pulls evenly; faster than that it pulls less and less.' }),
    leastPullShare: z.number().positive().max(1).meta({ description: 'The share of its pull that is left close to top speed.' }),
  }),
  realPace: z.strictObject({
    note,
    models: z.record(
      z.string(),
      z
        .strictObject({ topSpeedKmh: z.number().positive(), reachesKmh: z.number().positive(), inSeconds: z.number().positive(), source: z.string().meta({ description: 'Tested, listed by the maker or a magazine, or estimated.' }) })
        .refine(({ topSpeedKmh, reachesKmh }) => reachesKmh < topSpeedKmh, { message: 'reachesKmh must be lower than topSpeedKmh' })
        .meta({ description: 'From standing it gets to reachesKmh in this many seconds.' }),
    ),
  }),
  crash: z.strictObject({ note, headOnFromShare: share, scrapeSlowdownShare: z.number().nonnegative(), deflectDegreesPerSecond: z.number().nonnegative(), thudFromMetresPerSecond: metres.meta({ description: 'A crash slower than this makes no sound.' }), cornerRadiusShareOfWidth: z.number().positive().max(0.5).meta({ description: 'How round the corners of a car are where they bump into things, as a share of its width. 0.5 is a half circle at either end.' }) }),
  gettingOut: z.strictObject({ note, belowMetresPerSecond: z.number().positive() }),
  bodyLean: z.strictObject({
    note,
    twoWheelers: z.array(z.string()).meta({ description: 'Kinds of vehicle (street-styles.json) that lean into a turn.' }),
    twoWheelerMaxDegrees: z.number().min(0).max(50),
    rollDegreesPerG: z.number().nonnegative(),
    pitchDegreesPerG: z.number().nonnegative(),
    pitchMaxDegrees: z.number().nonnegative(),
    settleSeconds: z.number().positive(),
  }),
  camera: z.strictObject({ distanceMetres: positiveMetres, timesItsLength: z.number().positive(), tiltDegrees: z.number().min(5).max(85), lookAtHeightMetres: metres, swingBehindDegreesPerSecond: z.number().nonnegative(), note,
    standingEyesMetres: positiveMetres,
    standingEyesNote: note,
    topView: z.strictObject({ note, heightMetres: positiveMetres, tiltDegrees: z.number().min(1).max(60).meta({ description: 'How far from straight down.' }) }),
  }),
  bumps: z.strictObject({
    note,
    potholeDepthMetres: positiveMetres,
    sampleEveryMetres: positiveMetres,
    sampleNote: note,
    suspension: z.strictObject({
      note,
      stiffness: z.number().positive(),
      damping: z.number().positive(),
      stepSeconds: z.number().positive().max(0.02),
      maxBodyTravelMetres: positiveMetres.meta({ description: 'The body never sits further than this from where the wheels put it, however hard the hit.' }),
    }),
    jolt: z.strictObject({
      note,
      comfortableSpeedMetresPerSecond: metres,
      kickMetresPerSecondPerSpeed: metres,
      maxKickMetresPerSecond: metres,
      speedLostSharePerSpeed: share,
      maxSpeedLostShare: share,
    }),
    kerbs: z.strictObject({
      note,
      climbShareOfWheelRadius: share.meta({ description: 'The tallest step the wheels get up onto, as a share of the smallest wheel’s radius.' }),
      speedLostShareUp: share,
      speedLostShareDown: share,
      speedLostSharePerSpeed: share,
      maxSpeedLostShare: share,
      kickMetresPerSecondPerSpeed: metres,
      maxKickMetresPerSecond: metres,
      thudFromShareOfWheelRadius: share.meta({ description: 'A step lower than this share of the wheel’s radius makes no thump.' }),
      quietestThud: share.meta({ description: 'How loud the thump is at a crawl; at speed it is as loud as on a breaker.' }),
      slowOnTopMetresPerSecond: positiveMetres,
      slowOnTopByMetresPerSecondSquared: z.number().positive(),
    }),
    cameraShakeShare: share,
    cameraShakeNote: note,
    thud: z.strictObject({ note, frequencyHz: z.strictObject({ start: z.number().positive(), end: z.number().positive() }), seconds: z.number().positive(), volume: share, fullVolumeAtSpeedMetresPerSecond: positiveMetres }),
  }),
  vehicles: z.record(z.string(), vehicleProfile).meta({ description: 'Keyed by kind of vehicle, matching the kind of the models in street-styles.json → vehicles. Every kind there needs one.' }),
  text: z.record(z.string(), z.string()),
});

// ---------------------------------------------------------------------------
// validation-rules.json: what the map checker treats as a problem
// ---------------------------------------------------------------------------

export const validationRulesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  sampleCellMetres: positiveMetres,
  overlapToleranceSquareMetres: metres,
  roadEdgeToleranceMetres: metres,
  buildingAreaSquareMetres: range,
  examplesPerProblem: z.number().int().positive(),
});

export type MapArea = z.infer<typeof mapAreaSchema>;
export type Palettes = z.infer<typeof palettesSchema>;
export type GenerationRules = z.infer<typeof generationRulesSchema>;
export type BuildingStyles = z.infer<typeof buildingStylesSchema>;
// ---------------------------------------------------------------------------
// traffic.json: NPC vehicles driving around, and the e-rickshaw taxis
// ---------------------------------------------------------------------------

const vehicleKind = z.string().min(1).meta({ description: 'A kind of vehicle: a key of driving.json → vehicles.' });
const npcTypeIds = z.array(z.string().min(1)).min(1).meta({ description: 'Ids from npc-types.json.' });
const metresPerSecond = z.number().positive();
const laneShare = z.number().min(-1).max(1).meta({ description: '0 = middle of the road, 1 = as far left as the vehicle fits, negative = the wrong side.' });

export const trafficSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  seed: z.string().min(1).meta({ description: 'Change it for a different, but again repeatable, set of vehicles.' }),
  dayRhythm: z.strictObject({
    note,
    changeOnlyBeyondMetres: metres.meta({ description: 'A vehicle leaves or joins the traffic only while further than this from the player.' }),
    shareOutByHour: sharesByHour.meta({ description: 'What share of the fleet is on the road at each hour.' }),
  }),
  drawing: z.strictObject({
    note,
    activeWithinMetres: positiveMetres,
    drawnAtMostVehicles: z.number().int().positive().meta({ description: 'Only this many vehicles, the nearest ones, are drawn and drive at a time.' }),
    recheckEverySeconds: z.number().positive(),
    newVehiclesPerFrame: z.number().int().positive().meta({ description: 'At most this many vehicles are built in one frame.' }),
    unseenMovesEverySeconds: z.number().positive(),
    roundPlayer: z
      .strictObject({
        note,
        withinMetres: positiveMetres,
        lookAgainAfterMetres: positiveMetres,
        fleetFillsRoadMetres: positiveMetres.meta({ description: 'With less road than this within reach (each way counted by itself, the kinds of road a vehicle favours), a smaller part of the fleet is out.' }),
      }),
    unseenPaceShare: share,
    joinOnlyBeyondMetres: metres,
    staysDrawnMetres: metres,
    joinGapMetres: metres,
  }),
  fleet: z
    .array(
      z.strictObject({
        kind: vehicleKind,
        count: z.number().int().nonnegative().meta({ description: 'How many of this kind drive around the whole map.' }),
        minRoadHalfWidthMetres: positiveMetres.meta({ description: 'They only use roads at least this wide, measured from the middle to the edge or to the nearest building wall, whichever is closer.' }),
        roadKinds: z.array(roadKind).min(1).meta({ description: 'The kinds of road they drive on (of generation-rules.json → drivableRoadKinds).' }),
        mostlyOn: z
          .strictObject({
            roadKinds: z.array(roadKind).min(1).meta({ description: 'The roads this kind really belongs on, e.g. the main road for cars.' }),
            startShare: share.meta({ description: 'This share of them start out on those roads; the rest anywhere they may drive.' }),
            stayShare: share.meta({ description: 'At a junction that offers one of those roads, the chance they take it over the other turnings.' }),
          })
          .optional()
          .meta({ description: 'Leave out for vehicles that are at home on every road they use.' }),
        ownLaneShare: range.meta({ description: 'Each one gets its own favourite spot across the road from this range (0 = the middle, 1 = the left edge), tried before lanes → tryInOrder.' }),
        filtersPastSlowerTraffic: z.boolean().meta({ description: 'True for kinds that change lane to slip past slower traffic, as two-wheelers do; false for those that just follow it.' }),
        fastestMetresPerSecond: range.meta({ description: 'Each one gets its own top speed from this range, for a big, free road. 10 m/s = 36 km/h. How fast it goes elsewhere is up to the road (speed → roadNote).' }),
        driverTypes: npcTypeIds,
        note,
      }),
    )
    .min(1),
  lanes: z.strictObject({
    note,
    tryInOrder: z.array(laneShare).min(1),
    passWhenSlowerByMetresPerSecond: z.number().nonnegative().meta({ description: 'A vehicle that filters changes lane for traffic going this much slower than its own usual speed.' }),
    edgeGapMetres: metres.meta({ description: 'Kept free between the vehicle and the edge of the road.' }),
    lookAheadMetres: positiveMetres,
    sideGapMetres: metres,
    holdSeconds: z.number().positive(),
    rethinkWhenBlockedSeconds: z.number().positive(),
    waitBeforeGoingRoundSeconds: z.number().nonnegative(),
    sidewaysShareOfSpeed: share,
    sidewaysMetresPerSecond: z.strictObject({ min: z.number().positive(), max: z.number().positive() }),
    painted: z.strictObject({
      note,
      lookAheadSeconds: z.number().positive(),
      clearMetres: metres,
      moveOverSeconds: z.number().nonnegative(),
      bendDegrees: z.number().positive().meta({ description: 'Up to such a bend the road still counts as straight on, and they look for a free lane beyond it.' }),
      turnFromDegrees: z.number().positive(),
      turnRoundFromDegrees: z.number().positive().meta({ description: 'A turn sharper than this is turning right round.' }),
      turnLaneWithinMetres: metres,
    }),
  }),
  signals: z.strictObject({
    note,
    greenSeconds: z.number().positive(),
    amberSeconds: z.number().positive(),
    allRedSeconds: z.number().nonnegative(),
    peopleCrossSeconds: z.number().positive(),
    nextJunctionLaterSeconds: z.number().nonnegative().meta({ description: 'How much later each junction is in its round than the one before it in the list.' }),
    stopBeforeLineMetres: metres,
    passedLineMetres: metres.meta({ description: 'Whoever is this far over the stop line drives on.' }),
    longestQueue: z.number().int().positive().meta({ description: 'So many vehicles, one behind the other, wait patiently for a signal.' }),
  }),
  oneWay: z.strictObject({
    note,
    turnRoundWithinMetres: positiveMetres,
    wideEnoughHalfWidthMetres: positiveMetres,
    neededWidthShare: share.meta({ description: 'Nobody comes the other way there, so a vehicle needs only this share of its minRoadHalfWidthMetres: a truck fits on a ramp of one lane.' }),
    backOffLengths: z.number().positive().meta({ description: 'With a wall at its nose on a one-way road, a vehicle backs this many of its lengths and tries again, instead of reversing to the last junction.' }),
  }),
  steering: z.strictObject({
    note,
    aimAheadMetres: positiveMetres,
    aimAheadSeconds: z.number().positive(),
    aimAheadAtMostMetres: positiveMetres,
    roundCornerTimesRoom: z.number().nonnegative(),
    wheelbaseShare: share,
    mostWheelTurnDegrees: z.number().min(5).max(80),
    shuffleMetresPerSecond: z.number().nonnegative().meta({ description: 'Standing or crawling, a vehicle turns as if it rolled this fast: a driver shuffling back and forth.' }),
    easeOffMetresPerSecondSquared: z.number().positive(),
    bendsFreelyDegrees: z.number().nonnegative().meta({ description: 'Nobody slows for a bend smaller than this.' }),
    arriveWithinMetres: positiveMetres,
    arriveWithinHalfWidths: z.number().positive().meta({ description: 'On a narrow road the turn into the next one starts this many half-widths before the corner instead.' }),
    turnDegreesPerSecond: z.number().positive(),
    turnShareWhenStopped: share.meta({ description: 'A stopped vehicle can still turn this share as fast, so it can get itself pointing the right way.' }),
    fullTurnAtMetresPerSecond: metresPerSecond,
    slowestAtDegrees: z.number().positive(),
    crawlShare: share,
    crawlAtMostMetresPerSecond: metresPerSecond.meta({ description: 'Round a sharp corner nobody goes faster than this, however fast the road is.' }),
  }),
  speed: z.strictObject({
    roadNote: note,
    temper: range.meta({ description: 'Each driver gets a number from this range: 1 = exactly as fast as the road says.' }),
    forEachMetreOfWidth: z.number().positive().meta({ description: 'Metres per second for each metre of width, on every kind of road but main ones.' }),
    note,
    accelerationMetresPerSecondSquared: z.number().positive(),
    brakingMetresPerSecondSquared: z.number().positive(),
    gentleBrakingMetresPerSecondSquared: z.number().positive(),
    overBumpMetresPerSecond: metresPerSecond,
    slowForBumpWithinMetres: positiveMetres,
    bumpAheadMetresPerSecond: metresPerSecond.meta({ description: 'Down to this they slow as soon as they see a breaker or pothole ahead.' }),
    seesBumpWithinSeconds: z.number().positive().meta({ description: 'So many seconds of driving ahead.' }),
  }),
  noAccidents: z.strictObject({
    note,
    sideGapMetres: metres,
    stopGapMetres: positiveMetres,
    squeezeNote: note,
    squeezeAfterSeconds: z.number().nonnegative(),
    squeezeSideGapMetres: metres,
    squeezeMetresPerSecond: z.number().positive(),
    lookAheadMetres: positiveMetres,
    lookAheadSeconds: z.number().positive().meta({ description: 'Going fast they look this many seconds ahead, if that is further than lookAheadMetres.' }),
    followSeconds: z.number().nonnegative().meta({ description: 'The time they keep to whoever drives ahead.' }),
    standingStillBelowMetresPerSecond: metresPerSecond.meta({ description: 'Slower than this counts as standing: others go round it, and it starts counting as stuck.' }),
    patienceTimesForPeople: z.number().min(1),
    giveUpAfterSeconds: range,
  }),
  crossingTraffic: z.strictObject({
    note,
    lookAheadMetres: positiveMetres,
    reachedWithinSeconds: z.number().positive(),
    stopShortMetres: metres,
    slowestMetresPerSecond: z.number().positive(),
  }),
  trips: z.strictObject({
    note,
    metres: range.meta({ description: 'How far off the next place to go may be, as the crow flies.' }),
    otherRoadsCostTimes: z.number().min(1).meta({ description: 'How much longer a road of a kind the vehicle does not favour counts as.' }),
    turnBackCostMetres: metres,
    blockedRoadCostMetres: metres,
    blockedRoadSeconds: z.number().nonnegative(),
    tries: z.number().int().positive(),
    wayAtMostMetres: positiveMetres.meta({ description: 'A place that takes a longer way than this (dearer roads counted as such) is given up.' }),
    wanderRoads: z.number().int().positive().meta({ description: 'Having found no place to go, they take this many turnings by chance.' }),
  }),
  reversing: z.strictObject({
    note,
    metresPerSecond: metresPerSecond,
    turnsRoundIfRoadIsLengthTimes: z.number().positive().meta({ description: 'A road this many times wider than the vehicle is long has room for it to turn round; on anything narrower it reverses out.' }),
    longVehiclesTurnRoundIfRoadIsLengthTimes: z.record(vehicleKind, z.number().positive()).meta({ description: 'The same for the kinds named here, in place of the number for everyone.' }),
    driveOffIfTurnUnderDegrees: z.number().positive().max(180).meta({ description: 'Backing up to a junction, it drives off forwards down a road that needs no more of a turn than this; otherwise it keeps reversing.' }),
    wallWithinMetres: metres.meta({ description: 'A building wall this close in front of its nose counts as driven into: it stops and reverses out.' }),
    wedgedWithinSeconds: z.number().positive().meta({ description: 'Stopped by a wall again so soon after the last time, it is wedged between two.' }),
    scrapesForSeconds: z.number().positive(),
  }),
  givingWay: z.strictObject({
    note,
    seeHandWithinMetres: positiveMetres.meta({ description: 'A driver notices a hand held out this far ahead.' }),
    seeHandBesideMetres: positiveMetres.meta({ description: '…and this far to either side of where it is heading.' }),
    stopShortMetres: metres.meta({ description: 'A driver giving way stops this far before the person.' }),
    chanceByKind: z.record(vehicleKind, share).meta({ description: 'How often each kind of vehicle gives way to a hand: 0 never, 1 always.' }),
    chanceForOtherKinds: share,
    everyoneGivesWayAfterSeconds: z.number().positive().meta({ description: 'A hand held out this long is given way to by the next driver who can still stop.' }),
    waitAtMostSeconds: z.number().positive().meta({ description: 'A driver who stopped for a hand sets off again after this long, crossed or not.' }),
  }),
  honking: z.strictObject({
    note,
    honkWithinMetres: positiveMetres,
    againAfterSeconds: range,
    heardWithinMetres: positiveMetres,
  }),
  playersHorn: z.strictObject({
    note,
    heardWithinMetres: positiveMetres,
    besideMetres: positiveMetres.meta({ description: 'Only those no further than this to either side of where the player is heading.' }),
    sameWayWithinDegrees: z.number().positive().max(180),
    chance: share,
    makesWaySeconds: range,
    paceShare: share,
  }),
  roadsideHalts: z.strictObject({
    note,
    kinds: z.array(vehicleKind).meta({ description: 'The kinds of vehicle that pull over at the roadside now and then (not the taxi kind, which has its own round).' }),
    runSeconds: range.meta({ description: 'How long they drive between two halts.' }),
    waitSeconds: range.meta({ description: 'How long a halt lasts.' }),
  }),
  taxi: z.strictObject({
    note,
    kind: vehicleKind,
    startWaitingShare: share,
    runSeconds: range,
    waitSeconds: range,
    waitAtLaneShare: laneShare,
    pullOverMetresPerSecond: metresPerSecond,
  }),
  haltPlaces: z.strictObject({
    note,
    gapAheadMetres: positiveMetres.meta({ description: 'How much of the edge ahead of its nose must be free of parked vehicles.' }),
    sidewaysMetresPerSecond: metresPerSecond.meta({ description: 'How fast it moves over to the edge.' }),
    alongsideMetres: positiveMetres.meta({ description: 'How near its lane at the edge it must be before it stops.' }),
    alongsideDegrees: z.number().positive().meta({ description: 'How straight along the road it must point.' }),
    clearOfJunctionMetres: metres.meta({ description: 'From its nose or tail to the nearest junction.' }),
    leavesRoomMetres: metres.meta({ description: 'How much of the road’s width must stay free beside it.' }),
    walkableStreetMetres: metres.meta({ description: 'How far the nearest road people walk along may be.' }),
  }),
  gettingOnAndOff: z.strictObject({
    note,
    passengersByKind: z.record(
      vehicleKind,
      z.strictObject({
        chance: share.meta({ description: 'How often one has passengers at all.' }),
        count: z.strictObject({ min: z.number().int().positive(), max: z.number().int().positive() }),
      }),
    ),
    passengerTypes: npcTypeIds,
    climbSeconds: z.number().positive().meta({ description: 'How long one person takes from the road to the seat, or back.' }),
    sitsDownFromShare: share.meta({ description: 'How far on the way to the seat they start to sit down.' }),
    stepUpMetres: metres.meta({ description: 'How far they rise on the way, over the step or the seat.' }),
    secondsBetweenPeople: z.number().nonnegative().meta({ description: 'The pause before the next one gets on or off.' }),
    standBesideMetres: positiveMetres.meta({ description: 'How far from the vehicle’s side they stand before getting on and after getting off.' }),
    standingRoomMetres: metres.meta({ description: 'How far that spot must be from a wall, a pole or a parked vehicle.' }),
    passengersComeFromWithinMetres: positiveMetres.meta({ description: 'How far off somebody may be to be asked along.' }),
    staysDrawnSeconds: z.number().nonnegative().meta({ description: 'How long someone who got down is drawn for certain, even if others are nearer to the player.' }),
    asksPeopleUntilSecondsBefore: z.number().nonnegative().meta({ description: 'Nobody new is asked this shortly before it sets off.' }),
    comesWithinSeconds: z.number().positive().meta({ description: 'A passenger who takes longer to come over is left behind; a driver climbs in from where they are.' }),
    climbsInFromWithinMetres: positiveMetres.meta({ description: 'How near their spot by the vehicle they must be to climb in.' }),
    driver: z.strictObject({
      getsDownChance: share.meta({ description: 'How often the driver gets down too.' }),
      waitsAheadMetres: metres.meta({ description: 'How far along the vehicle they stand, out of the passengers’ way.' }),
      comesBackSecondsBefore: z.number().nonnegative().meta({ description: 'When they walk back to their seat, before it sets off.' }),
    }),
  }),
});

export type StreetStyles = z.infer<typeof streetStylesSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type ValidationRules = z.infer<typeof validationRulesSchema>;
export type CharacterConfig = z.infer<typeof characterSchema>;
export type DrivingConfig = z.infer<typeof drivingSchema>;
