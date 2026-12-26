// Schema for data/config/screens.json: the words on the title screen, main menu, loading
// screen, HUD, pause menu and quest-complete banner, plus which rows and tabs they have.

import * as z from 'zod';
import { note } from './common';

/** What picking a menu row does. The game decides how (src/main.ts → runMenuAction). */
export const menuAction = z.enum(['continue', 'newGame', 'eraseAndStart', 'settings', 'credits', 'back', 'changeLooks', 'exportSave', 'importSave', 'quitToMenu', 'toggleShadows', 'nextGraphicsLevel', 'dayLength', 'controls', 'nextWalkWith', 'nextSprintWith', 'nextSteerWith', 'nextButtonSize', 'nextTheme']);

const menuRows = z.array(z.strictObject({ id: menuAction, label: z.string() })).min(1);

const menuPage = z.strictObject({
  heading: z.string().optional(),
  lines: z.array(z.string()).default([]).meta({ description: 'Paragraphs shown above the rows.' }),
  rows: menuRows,
});

export const pauseTab = z.enum(['map', 'quests', 'inventory', 'settings', 'controls']);

/** The two ways the Map tab can show the colony: a flat plan seen from above, or the 3D world itself. */
export const mapView = z.enum(['2d', '3d']);

export const screensSchema = z.strictObject({
  $schema: z.string().optional(),
  note,
  gameName: z.string().min(1).meta({ description: 'Shown on the title screen, the main menu and the browser tab.' }),
  saveFileName: z.string().min(1).meta({ description: 'The file name an exported save gets.' }),

  themes: z
    .array(z.strictObject({ id: z.enum(['story', 'paint']), label: z.string() }))
    .min(1)
    .meta({ description: 'The looks of the screens, in the order Settings steps through them; everyone starts with the first.' }),

  title: z.strictObject({
    placeLine: z.string(),
    startPrompt: z.string(),
    startPromptOnPhones: z.string(),
    versionLine: z.string(),
    cameraTurnDegreesPerSecond: z.number(),
    note,
  }),

  updates: z.strictObject({
    note,
    downloading: z.string().meta({ description: 'In place of loading → status, when the game that is loading is newer than the one played last.' }),
    available: z.string().meta({ description: 'The button that refreshes the page to get a newer version.' }),
    checkEveryMinutes: z.number().positive().meta({ description: 'How often the game asks the server whether a newer version is out.' }),
  }),

  menu: z.strictObject({
    hints: z.string(),
    confirmKey: z.string().meta({ description: 'The key drawn on the selected row of a menu.' }),
    pages: z.strictObject({ main: menuPage, confirmNewGame: menuPage, settings: menuPage, controls: menuPage, credits: menuPage }),
    settingWords: z.strictObject({ note, on: z.string(), off: z.string(), levelAfterReload: z.string() }).meta({ description: 'Words a settings row shows for the current choice.' }),
    lastSave: z.strictObject({
      label: z.string(),
      stats: z.string(),
      xp: z.string(),
      activeQuest: z.string(),
      noActiveQuest: z.string(),
      savedAt: z.string(),
      notSavedYet: z.string(),
    }),
  }),

  loading: z.strictObject({
    label: z.string(),
    placeName: z.string(),
    regionLine: z.string(),
    tipLabel: z.string(),
    status: z.string(),
    statusReady: z.string(),
    percent: z.string(),
    minimumSeconds: z.number().nonnegative(),
    streetsShareOfBar: z.number().min(0).max(1),
    beforeLastStepShare: z.number().min(0).max(1),
    waitAtMostSeconds: z.number().positive().meta({ description: 'Pictures and trees that take longer than this turn up later, in the game.' }),
    note,
    tips: z.array(z.string()).min(1).meta({ description: 'One is picked at random each time.' }),
    tipsOnPhones: z.array(z.string()).min(1).meta({ description: 'The same for touch screens, where there are no keys.' }),
  }),

  hud: z.strictObject({
    money: z.string(),
    level: z.string(),
    distance: z.string(),
    inventoryButton: z.string().meta({ description: 'Read out by screen readers; the button itself is an icon.' }),
    pauseButton: z.string(),
    miniMapButton: z.string().meta({ description: 'The tooltip of the mini-map, which opens the full map when clicked.' }),
    welcome: z.string(),
    graphicsLowered: z.string().meta({ description: 'Shown when the game starts again after it crashed: {from} is the Graphics level it crashed on, {to} the lower one it took instead.' }),
    clock: z.string().meta({ description: 'The game time and the weather, under the level. {time} is a 24-hour clock.' }),
    rotatePhone: z.string(),
    frameRate: z.strictObject({
      show: z.boolean().meta({ description: 'How many pictures a second the game draws, small in a corner nothing else uses.' }),
      text: z.string(),
      detailText: z.string().meta({ description: 'Where the time of a frame goes. Not on the screen: only for the report a device sends while developing.' }),
      refreshEverySeconds: z.number().positive().meta({ description: 'The readout is an average over this long, so the number is steady enough to read.' }),
    }),
  }),

  pause: z.strictObject({
    tabs: z.array(z.strictObject({ id: pauseTab, label: z.string() })).min(1),
    resume: z.string(),
    switchTabHint: z.string(),
    mapViews: z
      .array(z.strictObject({ id: mapView, label: z.string(), hint: z.string().meta({ description: 'The line of key hints at the bottom while this map is up.' }) }))
      .min(1)
      .meta({ description: 'The switch at the top of the Map tab, in this order.' }),
    mapOpensAs: z.strictObject({ fromGame: mapView, fromPauseMenu: mapView, note }).meta({ description: 'Which map the Map tab starts on.' }),
    quests: z.strictObject({
      activeHeading: z.string(),
      completedHeading: z.string(),
      nothingActive: z.string(),
      nothingCompleted: z.string(),
      activeLabel: z.string(),
      completedLabel: z.string(),
      givenBy: z.string(),
      firstStep: z.string().meta({ description: 'Every quest starts by talking to whoever gives it.' }),
      reward: z.string(),
      rewardXp: z.string(),
      rewardMoney: z.string(),
      showOnMap: z.string(),
    }),
    inventory: z.strictObject({ heading: z.string(), empty: z.string() }),
    settingsRows: menuRows,
    controlsRows: menuRows.meta({ description: 'The Controls tab, which only touch screens have.' }),
  }),

  questComplete: z.strictObject({
    label: z.string(),
    xp: z.string(),
    money: z.string(),
    level: z.string(),
    xpProgress: z.string(),
    continue: z.string(),
  }),
});

export type Screens = z.infer<typeof screensSchema>;
export type MenuAction = z.infer<typeof menuAction>;
export type MenuPageId = keyof Screens['menu']['pages'];
export type PauseTabId = z.infer<typeof pauseTab>;
export type MapViewId = z.infer<typeof mapView>;
