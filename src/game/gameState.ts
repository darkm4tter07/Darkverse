// Everything the player has earned or done: money, XP, the inventory, story flags
// and quest progress, plus where they stood, the time of day and where the vehicles were when it was last saved. Quest dialogue asks it questions (conditions) and changes it
// (actions); it can be saved in the browser and exported to or imported from a file.
// Starting money, XP per level and the like come from data/config/progression.json.

import { storageKey } from '../config/browserStorage';
import * as z from 'zod';
import { items, progression } from '../config/worldConfig';
import type { Action, Condition, Quest } from '../schema/storySchemas';

/** Something that just happened, for the game to show as a notice. */
export type GameEvent =
  | { kind: 'questStarted'; quest: Quest }
  | { kind: 'questDone'; quest: Quest; xp: number }
  | { kind: 'levelUp'; level: number }
  | { kind: 'moneyGained'; amount: number }
  | { kind: 'moneySpent'; amount: number }
  | { kind: 'itemGained'; itemId: string }
  | { kind: 'itemGiven'; itemId: string };

// World metres (x east, z south), the way the player faces, and the game clock.
const savedPlaceSchema = z.strictObject({
  x: z.number(),
  // Left out of saves made before there were flyovers to stand on.
  y: z.number().optional(),
  z: z.number(),
  headingDegrees: z.number(),
  hourOfDay: z.number().min(0).max(24),
});
export type SavedPlace = z.infer<typeof savedPlaceSchema>;

// The vehicles the player has moved (the starting one, and any taken from the map), where each
// was left, and which one the player was sitting in.
const savedVehiclesSchema = z.strictObject({
  leftAt: z.array(
    z.strictObject({
      id: z.string(),
      type: z.string(),
      colour: z.string(),
      x: z.number(),
      y: z.number().optional(),
      z: z.number(),
      headingDegrees: z.number(),
      // Left out of saves made before vehicles could sink in the nala.
      sunk: z.boolean().optional(),
    }),
  ),
  drivingId: z.string().nullable(),
});
export type SavedVehicles = z.infer<typeof savedVehiclesSchema>;

const saveSchema = z.strictObject({
  version: z.literal(1),
  money: z.number().int().nonnegative(),
  xp: z.number().int().nonnegative(),
  inventory: z.record(z.string(), z.number().int().positive()),
  flags: z.array(z.string()),
  // Quest id → index of the current step, or "done".
  quests: z.record(z.string(), z.union([z.number().int().nonnegative(), z.literal('done')])),
  savedAt: z.string(),
  // Saves made before the game remembered this don't have it, and must still load.
  place: savedPlaceSchema.optional(),
  vehicles: savedVehiclesSchema.optional(),
});
type SaveData = z.infer<typeof saveSchema>;

// Browser storage can be missing or blocked (private windows), so reads and writes never throw.
const STORAGE_KEY = storageKey('save');
// A save the game could not read is kept here, because the next autosave writes over the first key.
const REJECTED_SAVE_KEY = storageKey('save-rejected');

/** What a saved text holds, or null when it isn't JSON at all (which no save can be, so it is rejected like any other bad save). */
function parsedOrNull(savedText: string): unknown {
  try {
    return JSON.parse(savedText);
  } catch {
    return null;
  }
}

function savedTextInBrowser(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export class GameState {
  money = progression.startingMoney;
  xp = 0;
  readonly inventory = new Map<string, number>();
  readonly flags = new Set<string>();
  /** Quest id → index of the current step, or 'done'. Missing = not started. */
  readonly questProgress = new Map<string, number | 'done'>();
  /** When this was last saved (ISO time), for the main menu. Null = never. */
  savedAt: string | null = null;
  /** Where the player stood and what time it was at the last save. Null = start at the spawn, at the starting hour. */
  place: SavedPlace | null = null;
  /** Null = every vehicle is where the map and driving.json put it. */
  vehicles: SavedVehicles | null = null;
  /** The browser's save as this tab last read or wrote it. */
  private lastSeenSave: string | null = null;

  constructor(private readonly quests: Quest[]) {}

  /** Back to a brand-new game. */
  reset(): void {
    this.money = progression.startingMoney;
    this.xp = 0;
    this.inventory.clear();
    this.flags.clear();
    this.questProgress.clear();
    this.savedAt = null;
    this.place = null;
    this.vehicles = null;
  }

  /** Quests the player has started and not finished. */
  get activeQuests(): Quest[] {
    return this.quests.filter((quest) => typeof this.questProgress.get(quest.id) === 'number');
  }

  get completedQuests(): Quest[] {
    return this.quests.filter((quest) => this.questProgress.get(quest.id) === 'done');
  }

  get level(): number {
    return Math.floor(this.xp / progression.xpPerLevel) + 1;
  }

  get xpIntoLevel(): number {
    return this.xp % progression.xpPerLevel;
  }

  private questById(questId: string): Quest {
    const quest = this.quests.find((candidate) => candidate.id === questId);
    if (!quest) throw new Error(`No quest "${questId}" in data/story/`);
    return quest;
  }

  /** The id of the step the player is on in this quest, or null if not started or done. */
  currentStepId(questId: string): string | null {
    const progress = this.questProgress.get(questId);
    if (progress === undefined || progress === 'done') return null;
    return this.questById(questId).steps[progress]?.id ?? null;
  }

  /**
   * What the player should do next: the step of the first quest in progress, or else the
   * hook of the first quest not started yet. Null when every quest is done.
   */
  currentObjective(): { quest: Quest; objective: string; targetCharacterId: string } | null {
    for (const quest of this.quests) {
      const progress = this.questProgress.get(quest.id);
      if (typeof progress === 'number' && quest.steps[progress]) {
        const step = quest.steps[progress];
        return { quest, objective: step.objective, targetCharacterId: step.target };
      }
    }
    const notStarted = this.quests.find((quest) => !this.questProgress.has(quest.id));
    return notStarted ? { quest: notStarted, objective: notStarted.hook.objective, targetCharacterId: notStarted.hook.target } : null;
  }

  check(condition: Condition): boolean {
    if ('questNotStarted' in condition) return !this.questProgress.has(condition.questNotStarted);
    if ('questAtStep' in condition) return this.currentStepId(condition.questAtStep[0]) === condition.questAtStep[1];
    if ('questDone' in condition) return this.questProgress.get(condition.questDone) === 'done';
    if ('hasItem' in condition) return (this.inventory.get(condition.hasItem) ?? 0) > 0;
    if ('moneyAtLeast' in condition) return this.money >= condition.moneyAtLeast;
    if ('flag' in condition) return this.flags.has(condition.flag);
    return !this.flags.has(condition.notFlag);
  }

  checkAll(conditions: Condition[]): boolean {
    return conditions.every((condition) => this.check(condition));
  }

  /** Carries out one action from quest dialogue; returns what happened, for notices. */
  apply(action: Action): GameEvent[] {
    if ('startQuest' in action) {
      if (this.questProgress.has(action.startQuest)) return [];
      this.questProgress.set(action.startQuest, 0);
      return [{ kind: 'questStarted', quest: this.questById(action.startQuest) }];
    }
    if ('goToStep' in action) {
      const [questId, stepId] = action.goToStep;
      const stepIndex = this.questById(questId).steps.findIndex((step) => step.id === stepId);
      this.questProgress.set(questId, stepIndex);
      return [];
    }
    if ('completeQuest' in action) {
      const quest = this.questById(action.completeQuest);
      if (this.questProgress.get(quest.id) === 'done') return [];
      this.questProgress.set(quest.id, 'done');
      const events: GameEvent[] = [{ kind: 'questDone', quest, xp: quest.rewards.xp }];
      if (quest.rewards.money > 0) events.push(...this.apply({ giveMoney: quest.rewards.money }));
      if (quest.rewards.xp > 0) events.push(...this.addXp(quest.rewards.xp));
      return events;
    }
    if ('giveItem' in action) {
      this.inventory.set(action.giveItem, (this.inventory.get(action.giveItem) ?? 0) + 1);
      return [{ kind: 'itemGained', itemId: action.giveItem }];
    }
    if ('takeItem' in action) {
      const count = (this.inventory.get(action.takeItem) ?? 0) - 1;
      if (count > 0) this.inventory.set(action.takeItem, count);
      else this.inventory.delete(action.takeItem);
      return [{ kind: 'itemGiven', itemId: action.takeItem }];
    }
    if ('giveMoney' in action) {
      this.money += action.giveMoney;
      return [{ kind: 'moneyGained', amount: action.giveMoney }];
    }
    if ('takeMoney' in action) {
      this.money = Math.max(0, this.money - action.takeMoney);
      return [{ kind: 'moneySpent', amount: action.takeMoney }];
    }
    if ('giveXp' in action) return this.addXp(action.giveXp);
    this.flags.add(action.setFlag);
    return [];
  }

  private addXp(amount: number): GameEvent[] {
    const levelBefore = this.level;
    this.xp += amount;
    return this.level > levelBefore ? [{ kind: 'levelUp', level: this.level }] : [];
  }

  // -------------------------------------------------------------------------
  // Saving
  // -------------------------------------------------------------------------

  toSaveData(): SaveData {
    return {
      version: 1,
      money: this.money,
      xp: this.xp,
      inventory: Object.fromEntries(this.inventory),
      flags: [...this.flags],
      quests: Object.fromEntries(this.questProgress),
      savedAt: new Date().toISOString(),
      ...(this.place && { place: this.place }),
      ...(this.vehicles && { vehicles: this.vehicles }),
    };
  }

  /** Replaces everything with a save; returns false (and changes nothing) if the save isn't valid. */
  loadSaveData(contents: unknown): boolean {
    const result = saveSchema.safeParse(contents);
    if (!result.success) return false;
    const save = result.data;
    this.money = save.money;
    this.xp = save.xp;
    this.inventory.clear();
    // Items or quests that no longer exist in the data are quietly dropped.
    for (const [itemId, count] of Object.entries(save.inventory)) if (items.items[itemId]) this.inventory.set(itemId, count);
    this.flags.clear();
    for (const flag of save.flags) this.flags.add(flag);
    this.questProgress.clear();
    for (const [questId, progress] of Object.entries(save.quests)) {
      const quest = this.quests.find((candidate) => candidate.id === questId);
      // A step past the quest's end (the quest was made shorter since the save) could never be finished: the quest starts over instead.
      if (!quest || (typeof progress === 'number' && progress >= quest.steps.length)) continue;
      this.questProgress.set(questId, progress);
    }
    this.savedAt = save.savedAt;
    this.place = save.place ?? null;
    this.vehicles = save.vehicles ?? null;
    return true;
  }

  saveInBrowser(): void {
    try {
      const save = this.toSaveData();
      const savedText = JSON.stringify(save);
      window.localStorage.setItem(STORAGE_KEY, savedText);
      this.lastSeenSave = savedText;
      this.savedAt = save.savedAt;
    } catch {
      // Not saved; progress is still in memory, and can be exported to a file.
    }
  }

  /** Whether the game was played on in another tab since: what this tab remembers is out of date. */
  wasSavedInAnotherTab(): boolean {
    return savedTextInBrowser() !== this.lastSeenSave;
  }

  loadFromBrowser(): boolean {
    try {
      const saved = savedTextInBrowser();
      this.lastSeenSave = saved;
      if (!saved) return false;
      if (this.loadSaveData(parsedOrNull(saved))) return true;
      window.localStorage.setItem(REJECTED_SAVE_KEY, saved);
      return false;
    } catch {
      return false;
    }
  }
}
