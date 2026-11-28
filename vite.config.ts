import { defineConfig, type Plugin } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// dev only: lets the page save recordings straight into ./samples so they
// can be run through the decoder with npm run decode
function saveSamples(): Plugin {
  const dir = resolve(__dirname, 'samples');
  return {
    name: 'save-samples',
    configureServer(server) {
      server.middlewares.use('/api/samples', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        const name = new URL(req.url ?? '', 'http://local').searchParams.get('name') ?? '';
        if (!/^[\w-]+\.wav$/.test(name)) {
          res.statusCode = 400;
          res.end('bad file name');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          mkdirSync(dir, { recursive: true });
          writeFileSync(resolve(dir, name), Buffer.concat(chunks));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ path: `samples/${name}` }));
        });
      });
    },
  };
}

// relative paths so the build works from any folder, tristedw.ca/cw-decoder/
// and GitHub Pages alike
export default defineConfig({ base: './', plugins: [saveSamples()] });
