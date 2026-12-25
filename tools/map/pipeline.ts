/** Builds public/map/theatre.bin and public/map/theatre.json. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { gzipSync } from 'node:zlib';
import { classify, type Classified } from './classify';
import { applyFeatures, type FeatureFile } from './features';
import { encodeTheatre, FIELD, FORMAT_VERSION, RECORD_BYTES, TERRAINS } from './format';
import {
  BOX,
  COLS,
  EARTH_RADIUS_KM,
  HEX_KM,
  KM_PER_DEG_LAT,
  KM_PER_DEG_LON,
  ROWS,
  ROW_KM,
  STANDARD_PARALLEL,
} from './grid';
import { drawPreview } from './preview';
import { fetchSources } from './sources';

const ROOT = join(import.meta.dirname, '..', '..');

export interface Output {
  readonly bin: Uint8Array;
  readonly json: string;
}

export function assemble(map: Classified, log: (line: string) => void): Output {
  const records = map.records.slice();
  const file = JSON.parse(
    readFileSync(join(ROOT, 'data', 'map', 'features.json'), 'utf8'),
  ) as FeatureFile;
  const { features, names } = applyFeatures(file, { ...map, records }, log);
  const bin = encodeTheatre({ version: FORMAT_VERSION, cols: COLS, rows: ROWS, records });
  const head = {
    version: FORMAT_VERSION,
    cols: COLS,
    rows: ROWS,
    hexKm: HEX_KM,
    projection: {
      type: 'equirectangular',
      standardParallel: STANDARD_PARALLEL,
      earthRadiusKm: EARTH_RADIUS_KM,
      originLon: BOX.west,
      originLat: BOX.north,
      kmPerDegLon: KM_PER_DEG_LON,
      kmPerDegLat: KM_PER_DEG_LAT,
      rowKm: ROW_KM,
      layout: 'pointy-top odd-r',
    },
  };
  return { bin, json: `${JSON.stringify({ ...head, features, names })}\n` };
}

export async function build(): Promise<void> {
  const log = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  await fetchSources(log);
  const map = classify();
  const { bin, json } = assemble(map, log);

  const target = join(ROOT, 'public', 'map');
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'theatre.bin'), bin);
  writeFileSync(join(target, 'theatre.json'), json);

  const out = join(import.meta.dirname, 'out');
  mkdirSync(out, { recursive: true });
  const areas = {
    theatre: { ...BOX, pixelsPerKm: 0.8 },
    tunisia: { west: 9, east: 16, south: 30.5, north: 38, pixelsPerKm: 1.8 },
    cyrenaica: { west: 18, east: 26, south: 29, north: 33.5, pixelsPerKm: 2 },
    egypt: { west: 24.5, east: 33, south: 28, north: 32.2, pixelsPerKm: 2 },
  };
  for (const [name, area] of Object.entries(areas)) {
    writeFileSync(join(out, `${name}.png`), drawPreview(bin, area));
  }

  TERRAINS.forEach((terrain, id) => {
    let count = 0;
    for (let at = FIELD.terrain; at < map.records.length; at += RECORD_BYTES) {
      if (map.records[at] === id) count++;
    }
    log(`${terrain}: ${count}`);
  });
  log(`theatre.bin: ${bin.length} bytes, ${gzipSync(bin, { level: 9 }).length} with gzip`);
  log(`theatre.json: ${json.length} bytes, ${gzipSync(json, { level: 9 }).length} with gzip`);
}
