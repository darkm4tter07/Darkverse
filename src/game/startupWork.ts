// What has to be ready before the player is let in: each part that takes time (pictures drawn beside the game, model
// files) names itself here, and the loading screen (main.ts → updateLoading) waits for all of them.

import { screens } from '../config/worldConfig';

let begun = 0;
let done = 0;

/** The loading screen waits for this. If it fails the game goes on without it, so that counts as done as well. */
export function waitForAtStartup(work: Promise<unknown>): void {
  begun += 1;
  const finish = () => {
    done += 1;
  };
  // A download that hangs without failing must not hold the player for ever.
  const longEnough = new Promise((resolve) => setTimeout(resolve, screens.loading.waitAtMostSeconds * 1000));
  Promise.race([work, longEnough]).then(finish, finish);
}

/** How much of it is done, 0 to 1. */
export const startupShare = (): number => (begun === 0 ? 1 : done / begun);
