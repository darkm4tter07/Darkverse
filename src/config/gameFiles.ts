// Set by vite.config.ts: a new one for every build.
declare const BUILD_ID: string;
export const thisBuild = BUILD_ID;

/**
 * The address of a file in public/ (map, models). Browsers keep those for a while and their names never change, so without
 * the build in the address a player gets yesterday's map with today's game right after a deploy, and the game cannot start.
 */
export function gameFileAddress(path: string): string {
  return `${import.meta.env.BASE_URL}${path}?build=${thisBuild}`;
}
