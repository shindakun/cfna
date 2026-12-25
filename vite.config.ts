import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const PUBLIC = join(import.meta.dirname, 'public');
const WORKER_FILE = 'sw.js';

/** Returns the short commit hash. Returns "dev" when git has no commit to name. */
function gitHash(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'dev';
  }
}

function hashOf(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex').slice(0, 12);
}

/** The query holds the content hash, so a new map never mixes with an old page. */
function mapPath(name: string): string {
  return `map/${name}?v=${hashOf(readFileSync(join(PUBLIC, 'map', name)))}`;
}

const mapFiles = { bin: mapPath('theatre.bin'), json: mapPath('theatre.json') };

/** Writes the list of all files at the top of the service worker. See docs/rules/14-ui.md. */
function offlineManifest(): Plugin {
  return {
    name: 'cfna-offline-manifest',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const worker = bundle[WORKER_FILE];
      if (worker?.type !== 'chunk') this.error(`The build has no ${WORKER_FILE}.`);
      if (worker.imports.length > 0) this.error(`${WORKER_FILE} must not import another file.`);
      const page = bundle['index.html'];
      if (page?.type !== 'asset') this.error('The build has no index.html.');

      const hashes = new Map<string, string>([['', hashOf(page.source)]]);
      for (const [name, file] of Object.entries(bundle)) {
        if (name === WORKER_FILE || name.endsWith('.html')) continue;
        // A player does not need the lab page with no network.
        if (file.type === 'chunk' && file.isEntry && file.name === 'lab') continue;
        hashes.set(name, hashOf(file.type === 'chunk' ? file.code : file.source));
      }
      for (const entry of readdirSync(PUBLIC, { withFileTypes: true })) {
        if (entry.isFile()) hashes.set(entry.name, hashOf(readFileSync(join(PUBLIC, entry.name))));
      }
      for (const path of Object.values(mapFiles)) hashes.set(path, '');

      const list = [...hashes].sort(([a], [b]) => (a < b ? -1 : 1));
      const version = hashOf(JSON.stringify(list));
      const manifest = JSON.stringify({ version, files: list.map(([path]) => path) });
      worker.code = `self.CFNA_OFFLINE=${manifest};\n${worker.code}`;
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineConfig({
  base: '/cfna/',
  plugins: [preact(), offlineManifest()],
  define: {
    __BUILD_VERSION__: JSON.stringify(`${pkg.version}+${gitHash()}`),
    __MAP_FILES__: JSON.stringify(mapFiles),
  },
  worker: { format: 'es' },
  build: {
    // three.js alone has about 520 kB. It is in its own file, and the home screen does not load it.
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      // The lab page is for the tests of the map view. No screen links to it.
      input: { index: 'index.html', lab: 'render-lab.html', sw: 'src/app/sw.ts' },
      output: {
        // The address of the service worker must not change between builds.
        entryFileNames: ({ name }) => (name === 'sw' ? WORKER_FILE : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    // The contrast test reads the real colours. Vitest gives an empty text for CSS without this.
    css: true,
    include: ['{src,tools}/**/*.test.{ts,tsx}'],
  },
});
