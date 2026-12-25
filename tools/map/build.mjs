// Entry point: node tools/map/build.mjs
// Node runs TypeScript when each import names the file extension.
// The repo type check does not permit .ts in an import path. This hook adds the extension.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    const local = /^\.{1,2}\//.test(specifier) && !/\.\w+$/.test(specifier);
    return nextResolve(local ? `${specifier}.ts` : specifier, context);
  },
});

const { build } = await import('./pipeline.ts');
await build();
