import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { observedRoadWidthsSchema, paintedRoadsSchema } from './src/schema/realitySchemas';

/** The files the 2D layout view saves: the address it uses, the file, the list inside the file that it replaces, and the schema the file must still pass after a change. */
const FILES_SAVED_BY_LAYOUT_VIEW = [
  { address: '/observed-road-widths', file: 'data/reality/observed-road-widths.json', listName: 'spots', schema: observedRoadWidthsSchema },
  { address: '/painted-roads', file: 'data/reality/painted-roads.json', listName: 'strokes', schema: paintedRoadsSchema },
];

// Every build gets its own: see src/config/gameFiles.ts.
const buildId = Date.now().toString(36);

// Only while developing: a phone can't show its console, so the game posts its
// measurements to /device-report and they are printed in the dev server's log.
export default defineConfig(({ command }) => ({
  // GitHub Pages serves the site from /Darkverse/; the dev server stays at /.
  base: command === 'build' ? '/Darkverse/' : '/',
  define: { BUILD_ID: JSON.stringify(command === 'build' ? buildId : 'dev') },
  plugins: [
    {
      // For the game to see that a newer build is out (src/game/gameUpdates.ts).
      name: 'build-number',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'build.json', source: JSON.stringify({ build: buildId }) });
      },
    },
    {
      name: 'device-report',
      configureServer(server) {
        server.middlewares.use('/device-report', (request, response) => {
          let report = '';
          request.on('data', (piece) => (report += piece));
          request.on('end', () => {
            console.log(`[device-report] ${report}`);
            response.end();
          });
        });
      },
    },
    {
      // Only while developing: the 2D layout view (/layout.html) reads and saves what a person marks or paints
      // on the satellite picture through these addresses. A browser page cannot write a project file itself.
      name: 'saved-by-layout-view',
      configureServer(server) {
        for (const { address, file, listName, schema } of FILES_SAVED_BY_LAYOUT_VIEW) {
          server.middlewares.use(address, (request, response) => {
            if (request.method !== 'POST') {
              response.setHeader('Content-Type', 'application/json');
              response.end(readFileSync(file));
              return;
            }
            // The page sends one change (add this item, or take the last one back), never its whole list:
            // two open pages, or a page opened before the last save, then cannot wipe out each other's work.
            let sentChange = '';
            request.on('data', (piece) => (sentChange += piece));
            request.on('end', () => {
              const refuse = (status: number, reason: string) => {
                response.statusCode = status;
                response.end(reason);
              };
              // The dev server is open to the whole wifi (--host): only the layout view itself may change a data file, not some other page open in the browser.
              const sentFrom = request.headers.origin;
              if (sentFrom && sentFrom !== `http://${request.headers.host}` && sentFrom !== `https://${request.headers.host}`) return refuse(403, 'Only the layout view may save here');
              const kept = JSON.parse(readFileSync(file, 'utf8'));
              let change: { add?: unknown; takeBackLast?: boolean };
              try {
                change = JSON.parse(sentChange);
              } catch {
                // Thrown here it would stop the whole dev server.
                return refuse(400, 'The change sent is not JSON');
              }
              if (typeof change !== 'object' || change === null) return refuse(400, 'The change sent is not an object');
              const items: unknown[] = kept[listName];
              if (change.add !== undefined) items.push(change.add);
              if (change.takeBackLast) items.pop();
              // A wrong item written to the file would break the map builder and the layout view on their next read.
              const checked = schema.safeParse(kept);
              if (!checked.success) return refuse(400, `The change does not fit ${file}: ${checked.error.message}`);
              // One item per line, so a day's work reads as a list and its diff stays small.
              const itemLines = items.map((item) => `    ${JSON.stringify(item)}`).join(',\n');
              const listBlock = items.length > 0 ? `[\n${itemLines}\n  ]` : '[]';
              writeFileSync(file, `{\n  "$schema": ${JSON.stringify(kept.$schema)},\n  "note": ${JSON.stringify(kept.note)},\n  "${listName}": ${listBlock}\n}\n`);
              // The answer is the list as it now stands in the file, for the page to show.
              response.setHeader('Content-Type', 'application/json');
              response.end(JSON.stringify(items));
            });
          });
        }
      },
    },
  ],
}));
