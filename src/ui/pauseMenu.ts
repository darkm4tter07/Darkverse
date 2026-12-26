// The pause menu: tabs for the map, quests, inventory and settings. The Map tab has no panel
// of its own: the 2D or the 3D map shows through (src/main.ts puts them there), with a switch between the two.
// Every word, tab and settings row is in data/config/screens.json.

import { colourHex, fillIn, items, screens } from '../config/worldConfig';
import type { GameState } from '../game/gameState';
import type { MapViewId, MenuAction, PauseTabId } from '../schema/screenSchemas';
import type { Quest } from '../schema/storySchemas';
import { buildRowList, make, withKeycaps, type RowList } from './dom';
import { isTouchScreen } from '../game/controlPreferences';

const pauseMenu = document.querySelector<HTMLDivElement>('#pause-menu')!;
const { pause } = screens;

export interface PauseCallbacks {
  onTab(tab: PauseTabId): void;
  onResume(): void;
  onMapView(mapView: MapViewId): void;
  onSettingsRow(action: MenuAction): void;
  onShowOnMap(quest: Quest): void;
  /** Metres from the player to where this quest wants them next, or null if nowhere. */
  distanceTo(quest: Quest): number | null;
}

let settingsRows: RowList | null = null;
// Which quest the Quests tab is showing; null picks the first one there is.
let selectedQuestId: string | null = null;

export function showPauseMenu(tab: PauseTabId, mapView: MapViewId, state: GameState, callbacks: PauseCallbacks): void {
  settingsRows = null;

  const tabs = make('div', 'tabs');
  for (const tabChoice of pause.tabs) {
    if (tabChoice.id === 'controls' && !isTouchScreen) continue;
    const tabButton = make('button', 'tab', tabChoice.label);
    tabButton.classList.toggle('on', tabChoice.id === tab);
    tabButton.addEventListener('click', () => callbacks.onTab(tabChoice.id));
    tabs.append(tabButton);
  }
  const resumeButton = make('button', 'btn btn-quiet resume-button');
  resumeButton.append(withKeycaps(pause.resume));
  resumeButton.addEventListener('click', callbacks.onResume);
  const header = make('header', 'pause-header');
  header.append(tabs, resumeButton);

  const body = make('div', 'pause-body');
  if (tab === 'quests') body.append(...buildQuestsTab(state, callbacks));
  else if (tab === 'inventory') body.append(buildInventoryTab(state));
  else if (tab === 'settings' || tab === 'controls') {
    settingsRows = buildRowList(tab === 'settings' ? pause.settingsRows : pause.controlsRows, callbacks.onSettingsRow);
    body.append(settingsRows.element);
  }

  const footer = make('footer', 'screen-hints');
  const mapViewShown = pause.mapViews.find((view) => view.id === mapView);
  footer.append(withKeycaps(tab === 'map' && mapViewShown ? mapViewShown.hint : pause.switchTabHint));

  pauseMenu.replaceChildren(make('div', 'shade'), header, body, footer);
  if (tab === 'map') pauseMenu.append(buildMapViewSwitch(mapView, callbacks));
  pauseMenu.hidden = false;
}

export function hidePauseMenu(): void {
  pauseMenu.hidden = true;
  settingsRows = null;
}

/** Arrow keys and Enter on the Settings tab. */
export function handlePauseKey(event: KeyboardEvent): void {
  settingsRows?.handleKey(event);
}

/** The 2D / 3D switch on the Map tab. */
function buildMapViewSwitch(mapView: MapViewId, callbacks: PauseCallbacks): HTMLElement {
  const viewSwitch = make('div', 'map-view-switch');
  for (const viewChoice of pause.mapViews) {
    const viewButton = make('button', 'map-view-button', viewChoice.label);
    viewButton.classList.toggle('on', viewChoice.id === mapView);
    viewButton.addEventListener('click', () => callbacks.onMapView(viewChoice.id));
    viewSwitch.append(viewButton);
  }
  return viewSwitch;
}

// ---------------------------------------------------------------------------
// Quests tab: the list on the left, the selected quest on the right
// ---------------------------------------------------------------------------

function buildQuestsTab(state: GameState, callbacks: PauseCallbacks): HTMLElement[] {
  const { activeQuests, completedQuests } = state;
  const knownQuests = [...activeQuests, ...completedQuests];
  const selectedQuest = knownQuests.find((quest) => quest.id === selectedQuestId) ?? knownQuests[0] ?? null;

  const questRow = (quest: Quest) => {
    const row = make('button', 'row quest-row', quest.title);
    row.classList.toggle('on', quest === selectedQuest);
    row.addEventListener('click', () => {
      selectedQuestId = quest.id;
      callbacks.onTab('quests');
    });
    return row;
  };
  const list = make('div', 'quest-list');
  list.append(make('div', 'label muted', fillIn(pause.quests.activeHeading, { count: activeQuests.length })), ...activeQuests.map(questRow));
  if (activeQuests.length === 0) list.append(make('p', 'muted small', pause.quests.nothingActive));
  list.append(make('div', 'label muted', fillIn(pause.quests.completedHeading, { count: completedQuests.length })), ...completedQuests.map(questRow));
  if (completedQuests.length === 0) list.append(make('p', 'muted small', pause.quests.nothingCompleted));

  return selectedQuest ? [list, buildQuestDetail(selectedQuest, state, callbacks)] : [list];
}

function buildQuestDetail(quest: Quest, state: GameState, callbacks: PauseCallbacks): HTMLElement {
  const text = pause.quests;
  const progress = state.questProgress.get(quest.id);
  const isDone = progress === 'done';
  const currentStepIndex = typeof progress === 'number' ? progress : quest.steps.length;
  const giverName = quest.characters[quest.hook.target].name;

  const steps = make('div', 'steps');
  const addStep = (line: string, status: 'done' | 'now' | 'next') => {
    const step = make('div', `step ${status}`);
    step.append(make('i'), make('span', '', line));
    steps.append(step);
    return step;
  };
  // Talking to whoever gives the quest is what started it, so that step is always done.
  addStep(fillIn(text.firstStep, { name: giverName }), 'done');
  quest.steps.forEach((questStep, stepIndex) => {
    const status = stepIndex < currentStepIndex ? 'done' : stepIndex === currentStepIndex ? 'now' : 'next';
    const step = addStep(questStep.objective, status);
    const metres = status === 'now' ? callbacks.distanceTo(quest) : null;
    if (metres !== null) step.append(make('span', 'muted small step-distance', fillIn(screens.hud.distance, { metres: Math.round(metres) })));
  });

  const rewardLines = [fillIn(text.rewardXp, { xp: quest.rewards.xp })];
  if (quest.rewards.money > 0) rewardLines.push(fillIn(text.rewardMoney, { money: quest.rewards.money }));
  const reward = make('div', 'quest-reward');
  reward.append(make('span', 'muted', text.reward), make('strong', '', rewardLines.join(' · ')));
  const rewardRow = make('div', 'quest-reward-row');
  rewardRow.append(reward);
  if (!isDone) {
    const showOnMapButton = make('button', 'btn btn-main', text.showOnMap);
    showOnMapButton.addEventListener('click', () => callbacks.onShowOnMap(quest));
    rewardRow.append(showOnMapButton);
  }

  const detail = make('section', 'quest-detail');
  detail.append(
    make('div', 'label', isDone ? text.completedLabel : text.activeLabel),
    make('h1', 'title', quest.title),
    make('div', 'muted small', fillIn(text.givenBy, { name: giverName })),
    make('p', 'quest-description', quest.description),
    steps,
    rewardRow,
  );
  return detail;
}

// ---------------------------------------------------------------------------
// Inventory tab
// ---------------------------------------------------------------------------

function buildInventoryTab(state: GameState): HTMLElement {
  const tab = make('section', 'inventory-tab');
  tab.append(make('div', 'label', pause.inventory.heading));
  for (const [itemId, count] of state.inventory) {
    const item = items.items[itemId];
    if (!item) continue;
    const dot = make('span', 'item-dot');
    dot.style.background = colourHex(item.colour);
    const words = make('div');
    words.append(make('strong', '', count > 1 ? `${item.name} ×${count}` : item.name), make('div', 'muted small', item.description));
    const itemRow = make('div', 'item-row');
    itemRow.append(dot, words);
    tab.append(itemRow);
  }
  if (state.inventory.size === 0) tab.append(make('p', 'muted', pause.inventory.empty));
  return tab;
}
