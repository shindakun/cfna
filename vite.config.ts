import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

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

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineConfig({
  base: '/cfna/',
  plugins: [preact()],
  define: {
    __BUILD_VERSION__: JSON.stringify(`${pkg.version}+${gitHash()}`),
  },
  test: {
    include: ['{src,tools}/**/*.test.{ts,tsx}'],
  },
});
