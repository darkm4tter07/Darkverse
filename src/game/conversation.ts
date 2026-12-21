// Running a conversation from a quest file: which dialogue a character uses right now,
// which lines and choices show, and what picking a choice does.

import { fillIn, progression } from '../config/worldConfig';
import type { Quest } from '../schema/storySchemas';
import type { GameEvent, GameState } from './gameState';

/** The dialogue a quest character uses now: their first conversation whose conditions all hold. */
export function dialogueFor(quest: Quest, characterId: string, state: GameState): string | null {
  const character = quest.characters[characterId];
  return character.conversations.find((conversation) => state.checkAll(conversation.when))?.dialogue ?? null;
}

export interface LineOnScreen {
  speakerName: string;
  text: string;
  choices: string[];
}

export class Conversation {
  private lineId: string | null;
  private visibleChoices: Quest['dialogues'][string]['lines'][string]['choices'] = [];

  constructor(
    private readonly quest: Quest,
    private readonly dialogueId: string,
    private readonly state: GameState,
    private readonly playerName: string,
  ) {
    this.lineId = quest.dialogues[dialogueId].start;
  }

  get isOver(): boolean {
    return this.lineId === null;
  }

  /** What to show now, or null when the conversation has ended. */
  current(): LineOnScreen | null {
    if (this.lineId === null) return null;
    const line = this.quest.dialogues[this.dialogueId].lines[this.lineId];
    this.visibleChoices = line.choices.filter((choice) => this.state.checkAll(choice.when));
    const choices = this.visibleChoices.map((choice) => fillIn(choice.say, { playerName: this.playerName }));
    // A line whose choices all need something the player lacks would trap them; always leave a way out.
    if (choices.length === 0) choices.push(progression.text.goodbye);
    return {
      speakerName: this.quest.characters[line.speaker]?.name ?? line.speaker,
      text: fillIn(line.text, { playerName: this.playerName }),
      choices,
    };
  }

  /** Picks the choice at `index` (as shown by current()); returns what happened. */
  choose(index: number): GameEvent[] {
    const choice = this.visibleChoices[index];
    if (!choice) {
      // The added goodbye, or a stale index: just end.
      this.lineId = null;
      return [];
    }
    const events = choice.do.flatMap((action) => this.state.apply(action));
    this.lineId = choice.next;
    return events;
  }
}
