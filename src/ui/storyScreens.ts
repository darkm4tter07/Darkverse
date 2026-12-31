// The RPG parts of the screen while playing: money, level and XP, the current objective,
// short notices ("+₹20", "New quest: …"), the dialogue box and the quest-complete banner.
// Text comes from data/config/screens.json and progression.json; item names from items.json.

import { driving, fillIn, items, placeNames, progression, screens } from '../config/worldConfig';
import type { LineOnScreen } from '../game/conversation';
import type { GameEvent, GameState } from '../game/gameState';
import type { Quest } from '../schema/storySchemas';
import { make, withKeycaps } from './dom';

const { text } = progression;
const moneyLine = document.querySelector<HTMLDivElement>('#money')!;
const levelLine = document.querySelector<HTMLSpanElement>('#level')!;
const xpFill = document.querySelector<HTMLElement>('#xp-fill')!;
const objectiveBlock = document.querySelector<HTMLDivElement>('#objective')!;
const objectiveQuest = document.querySelector<HTMLDivElement>('#objective-quest')!;
const objectiveLine = document.querySelector<HTMLDivElement>('#objective-line')!;
const objectiveDistance = document.querySelector<HTMLDivElement>('#objective-distance')!;
const speedometer = document.querySelector<HTMLDivElement>('#speedometer')!;
const speedNumber = document.querySelector<HTMLElement>('#speed-number')!;
document.querySelector<HTMLElement>('#speed-unit')!.textContent = driving.text.speedUnit;
const placeBlock = document.querySelector<HTMLDivElement>('#place')!;
const noticeArea = document.querySelector<HTMLDivElement>('#notices')!;
const dialogueBox = document.querySelector<HTMLElement>('#dialogue-box')!;
const questCompleteBanner = document.querySelector<HTMLDivElement>('#quest-complete')!;

export function showStats(state: GameState): void {
  moneyLine.textContent = fillIn(screens.hud.money, { money: state.money });
  levelLine.textContent = fillIn(screens.hud.level, { level: state.level });
  xpFill.style.width = `${(state.xpIntoLevel / progression.xpPerLevel) * 100}%`;
}

export function showObjective(objective: { questTitle: string; objective: string } | null): void {
  objectiveBlock.hidden = objective === null;
  if (!objective) return;
  objectiveQuest.textContent = objective.questTitle;
  objectiveLine.textContent = objective.objective;
}

/** How far the objective is; null when there is nowhere to go. */
export function showObjectiveDistance(metres: number | null): void {
  const line = metres === null ? '' : fillIn(screens.hud.distance, { metres: Math.round(metres) });
  // Called every frame, so only touch the page when the number changes.
  if (objectiveDistance.textContent !== line) objectiveDistance.textContent = line;
}

/** The speedometer; null hides it. Backwards counts as speed too. */
export function showSpeed(metresPerSecond: number | null): void {
  if (speedometer.hidden !== (metresPerSecond === null)) speedometer.hidden = metresPerSecond === null;
  if (metresPerSecond === null) return;
  const KM_PER_HOUR_PER_METRE_PER_SECOND = 3.6;
  const line = String(Math.round(Math.abs(metresPerSecond) * KM_PER_HOUR_PER_METRE_PER_SECOND));
  if (speedNumber.textContent !== line) speedNumber.textContent = line;
}

const trainLine = document.querySelector<HTMLDivElement>('#train-line')!;
/** The next train or the next stop; null hides it. */
export function showTrainLine(line: string | null): void {
  if (trainLine.hidden !== (line === null)) trainLine.hidden = line === null;
  if (line !== null && trainLine.textContent !== line) trainLine.textContent = line;
}

let regionShown = '';
let vehicleShown: string | null = null;
/** Names the part of town when it changes, or the vehicle just got into; it fades by itself. */
export function showPlace(place: { name: string; area: string | null }, vehicleName: string | null): void {
  const isNewVehicle = vehicleName !== null && vehicleName !== vehicleShown;
  const isNewRegion = place.name !== regionShown;
  vehicleShown = vehicleName;
  regionShown = place.name;
  if (!isNewVehicle && !isNewRegion) return;
  const [firstLine, secondLine] = isNewVehicle ? [vehicleName, place.name] : [place.name, place.area ?? ''];
  const lines = [make('div', '', firstLine), make('div', 'place-area', secondLine)];
  // New elements, so that the fading in style.css starts again.
  placeBlock.replaceChildren(...lines);
  for (const line of lines) line.style.animationDelay = `${placeNames.showSeconds}s`;
}

/** A short notice that fades out by itself. */
export function notify(message: string): void {
  const notice = make('div', 'notice', message);
  noticeArea.append(notice);
  window.setTimeout(() => notice.classList.add('is-leaving'), 2600);
  window.setTimeout(() => notice.remove(), 3200);
}

/** Stays above the other notices until the player picks it. */
export function offerUpdate(onPick: () => void): void {
  const button = make('button', 'update-offer', screens.updates.available);
  button.addEventListener('click', onPick);
  noticeArea.prepend(button);
}

/** Turns what happened in the game into notices. */
export function announce(events: GameEvent[]): void {
  for (const event of events) {
    if (event.kind === 'questStarted') notify(fillIn(text.questStarted, { title: event.quest.title }));
    else if (event.kind === 'levelUp') notify(fillIn(text.levelUp, { level: event.level }));
    else if (event.kind === 'moneyGained') notify(fillIn(text.moneyGained, { amount: event.amount }));
    else if (event.kind === 'moneySpent') notify(fillIn(text.moneySpent, { amount: event.amount }));
    else if (event.kind === 'itemGained') notify(fillIn(text.itemGained, { item: items.items[event.itemId]?.name ?? event.itemId }));
    else if (event.kind === 'itemGiven') notify(fillIn(text.itemGiven, { item: items.items[event.itemId]?.name ?? event.itemId }));
    // A finished quest gets the full banner instead (showQuestComplete).
  }
}

// ---------------------------------------------------------------------------
// The dialogue box
// ---------------------------------------------------------------------------

let pickChoice: ((index: number) => void) | null = null;

/** Shows a line with numbered choices; `onPick` gets the chosen index. */
export function showDialogue(line: LineOnScreen, onPick: (index: number) => void): void {
  const header = make('div', 'dialogue-header');
  header.append(make('div', 'label', line.speakerName), make('div', 'muted small', text.dialogueHint));

  // People in the colony speak Hindi written in Roman letters; saying so helps screen readers.
  const words = make('p', 'dialogue-text', `“${line.text}”`);
  words.lang = 'hi-Latn';

  const choices = make('div', 'dialogue-choices');
  line.choices.forEach((choice, index) => {
    const button = make('button', 'say');
    button.append(make('kbd', 'key', String(index + 1)), choice);
    button.addEventListener('click', () => onPick(index));
    choices.append(button);
  });

  dialogueBox.replaceChildren(header, words, choices);
  dialogueBox.hidden = false;
  pickChoice = (index) => {
    if (index < line.choices.length) onPick(index);
  };
}

export function hideDialogue(): void {
  dialogueBox.hidden = true;
  pickChoice = null;
}

// Number keys pick choices while the dialogue box is open.
window.addEventListener('keydown', (event) => {
  if (!pickChoice || event.target instanceof HTMLInputElement) return;
  const number = Number.parseInt(event.key, 10);
  if (number >= 1 && number <= 9) pickChoice(number - 1);
});

// ---------------------------------------------------------------------------
// The quest-complete banner
// ---------------------------------------------------------------------------

export function showQuestComplete(quest: Quest, state: GameState, onContinue: () => void): void {
  const { questComplete } = screens;
  const xpBar = make('div', 'bar');
  const xpBarFill = make('i');
  xpBarFill.style.width = `${(state.xpIntoLevel / progression.xpPerLevel) * 100}%`;
  xpBar.append(xpBarFill);
  const level = make('div', 'quest-complete-level');
  level.append(
    make('span', '', fillIn(questComplete.level, { level: state.level })),
    xpBar,
    make('span', 'muted small', fillIn(questComplete.xpProgress, { xp: state.xpIntoLevel, xpForNextLevel: progression.xpPerLevel })),
  );

  const rewards = make('div', 'quest-complete-rewards');
  if (quest.rewards.xp > 0) rewards.append(make('span', 'reward', fillIn(questComplete.xp, { xp: quest.rewards.xp })));
  if (quest.rewards.money > 0) rewards.append(make('span', 'reward', fillIn(questComplete.money, { money: quest.rewards.money })));
  rewards.append(make('span', 'muted', quest.completedLine), level);

  const band = make('div', 'quest-complete-band');
  band.append(make('div', 'label', questComplete.label), make('h1', 'title', quest.title), make('div', 'accent-line'), rewards);

  const continueButton = make('button', 'btn btn-quiet');
  continueButton.append(withKeycaps(questComplete.continue));
  continueButton.addEventListener('click', onContinue);

  questCompleteBanner.replaceChildren(band, continueButton);
  questCompleteBanner.hidden = false;
}

export function hideQuestComplete(): void {
  questCompleteBanner.hidden = true;
}
