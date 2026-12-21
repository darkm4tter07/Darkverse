// Every quest in data/story/, checked against the quest schema. Vite gathers the files
// at build time, so adding a quest is just adding a JSON file there.

import { parseDataFile } from '../config/worldConfig';
import { questSchema, type Quest } from '../schema/storySchemas';

const files = import.meta.glob('../../data/story/*.json', { eager: true, import: 'default' });

export const quests: Quest[] = Object.entries(files).map(([path, contents]) => parseDataFile(path.replace('../../', ''), questSchema, contents));

export function questById(questId: string): Quest {
  const quest = quests.find((candidate) => candidate.id === questId);
  if (!quest) throw new Error(`No quest "${questId}" in data/story/`);
  return quest;
}
