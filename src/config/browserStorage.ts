// A test version online in a folder of the live game (/Darkverse/big-map/, see .github/workflows/deploy.yml) is on the same
// website, and a browser keeps one store for a whole website. The folder's name in front of each key keeps their saves apart.
// The map tools read some of these files outside a browser, where there is no address.
const testVersion = (import.meta.env?.BASE_URL ?? '/').split('/').filter(Boolean)[1];

/** The name under which something is kept in this browser (localStorage). */
export function storageKey(name: string): string {
  return testVersion ? `gali-quest:${testVersion}:${name}` : `gali-quest:${name}`;
}
