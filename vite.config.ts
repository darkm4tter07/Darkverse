import { readFileSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** The files the 2D layout view saves: the address it uses, the file, and the list inside the file that it replaces. */
const FILES_SAVED_BY_LAYOUT_VIEW = [
  { address: '/observed-road-widths', file: 'data/reality/observed-road-widths.json', listName: 'spots' },
  { address: '/painted-roads', file: 'data/reality/painted-roads.json', listName: 'strokes' },
];

// Only while developing: a phone can't show its console, so the game posts its
// measurements to /device-report and they are printed in the dev server's log.
export default defineConfig(({ command }) => ({
  // GitHub Pages serves the site from /Darkverse/; the dev server stays at /.
  base: command === 'build' ? '/Darkverse/' : '/',
  plugins: [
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
        for (const { address, file, listName } of FILES_SAVED_BY_LAYOUT_VIEW) {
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
              const kept = JSON.parse(readFileSync(file, 'utf8'));
              const change: { add?: unknown; takeBackLast?: boolean } = JSON.parse(sentChange);
              const items: unknown[] = kept[listName];
              if (change.add !== undefined) items.push(change.add);
              if (change.takeBackLast) items.pop();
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
