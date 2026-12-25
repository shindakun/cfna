/** Package version and git short hash. Vite `define` sets it at build time. */
declare const __BUILD_VERSION__: string;
/** Paths of the map files with their content hash. Vite `define` sets them at build time. */
declare const __MAP_FILES__: { readonly bin: string; readonly json: string };
