// The screens before play starts: the title, the main menu (with its Settings and Credits
// pages) and the loading screen. Every word and every menu row is in data/config/screens.json.

import { fillIn, progression, screens } from '../config/worldConfig';
import { isTouchScreen } from '../game/controlPreferences';
import { isNewUpdate } from '../game/gameUpdates';
import type { MenuAction, MenuPageId } from '../schema/screenSchemas';
import { buildRowList, make, withKeycaps, type RowList } from './dom';

const titleScreen = document.querySelector<HTMLDivElement>('#title-screen')!;
const menuScreen = document.querySelector<HTMLDivElement>('#menu-screen')!;
const loadingScreen = document.querySelector<HTMLDivElement>('#loading-screen')!;

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------

// Up while the title waits for the map: until then Enter does nothing.
let titleUpdateLine: HTMLElement | null = null;

export function showTitleScreen(onStart: () => void): void {
  const { title } = screens;
  const startPrompt = make('p', 'title-prompt');
  startPrompt.append(withKeycaps(isTouchScreen ? title.startPromptOnPhones : title.startPrompt));
  const block = make('div', 'title-block');
  block.append(make('div', 'label', title.placeLine), make('h1', 'title game-name', screens.gameName), make('div', 'accent-line'), startPrompt);
  if (isNewUpdate()) {
    titleUpdateLine = make('p', 'title-update', screens.updates.downloading);
    block.append(titleUpdateLine);
  }

  titleScreen.replaceChildren(make('div', 'shade-soft'), block, make('div', 'version-line', title.versionLine));
  titleScreen.hidden = false;
  titleScreen.onclick = onStart;
}

/** The game can be started now. */
export function hideTitleUpdate(): void {
  titleUpdateLine?.remove();
}

export function hideTitleScreen(): void {
  titleScreen.hidden = true;
}

// ---------------------------------------------------------------------------
// Main menu
// ---------------------------------------------------------------------------

/** What the "Last save" block shows. */
export interface LastSave {
  playerName: string;
  level: number;
  money: number;
  xpIntoLevel: number;
  activeQuestTitle: string | null;
  savedAt: string | null;
}

// These rows only make sense once there is a character to continue with, restyle or export.
const ROWS_NEEDING_A_CHARACTER: MenuAction[] = ['continue', 'changeLooks', 'exportSave'];

let menuRows: RowList | null = null;

/** Shows one page of the menu. `lastSave` is null when this browser has no character yet. */
export function showMenu(pageId: MenuPageId, lastSave: LastSave | null, onPick: (action: MenuAction) => void): void {
  const { menu } = screens;
  const page = menu.pages[pageId];

  const navigation = make('nav', 'menu-nav');
  const scrolling = make('div', 'menu-scroll');
  if (page.heading) scrolling.append(make('div', 'label', page.heading));
  for (const line of page.lines) scrolling.append(make('p', 'menu-line', line));
  menuRows = buildRowList(
    page.rows.filter((row) => (lastSave !== null || !ROWS_NEEDING_A_CHARACTER.includes(row.id)) && (row.id !== 'controls' || isTouchScreen)),
    onPick,
  );
  scrolling.append(menuRows.element);
  navigation.append(scrolling);
  // The way back stays in sight, however long the page above it is.
  if (page.rows.at(-1)?.id === 'back') navigation.append(menuRows.element.lastElementChild!);

  const hints = make('div', 'screen-hints');
  hints.append(withKeycaps(menu.hints));

  menuScreen.replaceChildren(make('div', 'shade-menu'), make('div', 'title menu-game-name', screens.gameName), navigation, hints);
  if (lastSave) menuScreen.append(buildLastSaveBlock(lastSave));
  menuScreen.hidden = false;
}

function buildLastSaveBlock(lastSave: LastSave): HTMLElement {
  const text = screens.menu.lastSave;
  const xpBar = make('div', 'bar');
  const xpFill = make('i');
  xpFill.style.width = `${(lastSave.xpIntoLevel / progression.xpPerLevel) * 100}%`;
  xpBar.append(xpFill);
  // The save time is shown the way this computer usually writes dates.
  const savedWhen = lastSave.savedAt ? new Date(lastSave.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null;

  const block = make('aside', 'last-save');
  block.append(
    make('div', 'label', text.label),
    make('div', 'last-save-name', lastSave.playerName),
    make('div', 'last-save-stats', fillIn(text.stats, { level: lastSave.level, money: lastSave.money })),
    xpBar,
    make('div', 'muted small', fillIn(text.xp, { xp: lastSave.xpIntoLevel, xpForNextLevel: progression.xpPerLevel })),
    make('div', 'thin-line'),
    make('div', 'last-save-quest', lastSave.activeQuestTitle ? fillIn(text.activeQuest, { title: lastSave.activeQuestTitle }) : text.noActiveQuest),
    make('div', 'muted small', savedWhen ? fillIn(text.savedAt, { when: savedWhen }) : text.notSavedYet),
  );
  return block;
}

export function hideMenu(): void {
  menuScreen.hidden = true;
  menuRows = null;
}

export function handleMenuKey(event: KeyboardEvent): void {
  menuRows?.handleKey(event);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

let loadingStatus: HTMLElement | null = null;
let loadingPercent: HTMLElement | null = null;
let loadingFill: HTMLElement | null = null;
const loadingWords = () => (isNewUpdate() ? screens.updates.downloading : screens.loading.status);

export function showLoadingScreen(): void {
  const { loading } = screens;
  const heading = make('div', 'loading-heading');
  heading.append(make('div', 'label', loading.label), make('h1', 'title loading-place', loading.placeName), make('div', 'muted', loading.regionLine));

  const tip = make('div', 'loading-tip');
  const tips = isTouchScreen ? loading.tipsOnPhones : loading.tips;
  tip.append(make('div', 'label', loading.tipLabel), make('p', '', tips[Math.floor(Math.random() * tips.length)]));

  loadingStatus = make('span', '', loadingWords());
  loadingPercent = make('span');
  const statusRow = make('div', 'loading-status');
  statusRow.append(loadingStatus, loadingPercent);
  const bar = make('div', 'bar');
  loadingFill = make('i');
  bar.append(loadingFill);
  const progress = make('div', 'loading-progress');
  progress.append(statusRow, bar);

  loadingScreen.replaceChildren(make('div', 'shade'), heading, tip, progress);
  loadingScreen.hidden = false;
  showLoadingProgress(0);
}

/** `share`: 0 to 1. */
export function showLoadingProgress(share: number): void {
  if (!loadingStatus || !loadingPercent || !loadingFill) return;
  const percent = Math.round(share * 100);
  loadingStatus.textContent = share >= 1 ? screens.loading.statusReady : loadingWords();
  loadingPercent.textContent = fillIn(screens.loading.percent, { percent });
  loadingFill.style.width = `${percent}%`;
}

export function hideLoadingScreen(): void {
  loadingScreen.hidden = true;
}
