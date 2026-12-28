// data/config/place-names.json: what the corner of the screen calls the place the player is in.

import * as z from 'zod';
import { metres, note, schemaPointer } from './common';

export const placeNamesSchema = z.strictObject({
  $schema: schemaPointer,
  note,
  neighbourhood: z.string().min(1).meta({ description: 'Shown where no region of data/reality/places.json reaches.' }),
  outside: z
    .strictObject({ name: z.string().min(1), area: z.string().min(1), roadWithinMetres: metres })
    .meta({ description: 'Beyond the detailed map: the name of the nearest road within roadWithinMetres, or `name` where there is none, over `area`.' }),
  pastBorderMetres: metres.meta({ description: 'Only this far past the border is the player in the next region; without it the name would flip back and forth on a road that is the border.' }),
  lookAgainSeconds: z.number().positive().meta({ description: 'How often the place is looked up while moving.' }),
  showSeconds: z.number().positive().meta({ description: 'How long a new name stays up before it fades.' }),
});

export type PlaceNames = z.infer<typeof placeNamesSchema>;
