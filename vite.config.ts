import { defineConfig } from 'vite';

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
  ],
}));
