/** The source files. docs/SOURCES.md states the licence of each one. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { inflate64 } from './lib/inflate64';

export const CACHE = process.env['CFNA_GEO_CACHE'] ?? 'Z:\\cache\\cfna-geo';

interface Source {
  readonly file: string;
  readonly url: string;
  readonly sha256: string;
  /** Set for one member of a remote ZIP file. The tool stores the compressed bytes. */
  readonly zipMember?: { readonly offset: number; readonly packed: number; readonly size: number };
}

const NATURAL_EARTH =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
const HYDE = 'https://archaeology.datastations.nl/api/access/datafile/5490328';
const USGS = 'https://www.sciencebase.gov/catalog/file/get/60d0ff26d34e86b938aab404?f=__disk__';

function naturalEarth(name: string, sha256: string): Source {
  const file = `ne_10m_${name}.geojson`;
  return { file: `natural-earth-5.1.2-${file}`, url: NATURAL_EARTH + file, sha256 };
}

export const SOURCES = {
  land: naturalEarth('land', '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416'),
  minorIslands: naturalEarth(
    'minor_islands',
    '8c933ca7a4760256bdc46408355706e39764b0fa01c160c28888b90b4faec29f',
  ),
  lakes: naturalEarth('lakes', '2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9'),
  rivers: naturalEarth(
    'rivers_lake_centerlines',
    'bb854a900ecbd3b408df46d5e16e3e0f974ba55993f9d8b5c26e855273c0905a',
  ),
  playas: naturalEarth(
    'playas',
    '3ece2a37f3e87d46869a45b05205bb78e273c83e191cee9ab60936368f4b9cc6',
  ),
  regions: naturalEarth(
    'geography_regions_polys',
    'b7b26e50ea917d3696aec87f932def2bf5f890f5770e441d59c162c6f4c92a77',
  ),
  roads: naturalEarth('roads', '66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248'),
  railroads: naturalEarth(
    'railroads',
    'a0962d7866060ae3e24df255f6d662389ac9ba7e0df40cf329c2281190b861e6',
  ),
  elevation: {
    file: 'etopo-2022-v1-15s-box.dods',
    url:
      'https://coastwatch.pfeg.noaa.gov/erddap/griddap/ETOPO_2022_v1_15s.dods' +
      '?z%5B(27.5):1:(38.5)%5D%5B(8.5):1:(33.5)%5D',
    sha256: 'd408df8c0ac51173afcc40dcf8a2a37ce2c3fe9512dccee4bf40cbbf1a0926e2',
  },
  soil: {
    file: 'soilgrids-2017-wrb-mostprobable-box.tif',
    url:
      'https://maps.isric.org/mapserv?map=/map/wrb.map&SERVICE=WCS&VERSION=2.0.1' +
      '&REQUEST=GetCoverage&COVERAGEID=MostProbable&FORMAT=image/tiff' +
      '&SUBSET=long(8.5,33.5)&SUBSET=lat(27.5,38.5)' +
      '&SUBSETTINGCRS=http://www.opengis.net/def/crs/EPSG/0/4326' +
      '&OUTPUTCRS=http://www.opengis.net/def/crs/EPSG/0/4326' +
      '&SCALESIZE=long(2500),lat(1100)',
    sha256: '949e45b80fab0bebc7e1a07c2bd3c4796b2eee6ee851afe057634faf946f2cd1',
  },
  geologyShapes: {
    file: 'usgs-ofr-97-470a-geo7_2ag.shp',
    url: `${USGS}7d%2F56%2Ff0%2F7d56f05682703babd743ee26112957e4ca83b5de`,
    sha256: '7951f3d2676f435bd63a0379e11a9dd201bb0494af8d2dc972a9f10ce60ad9bb',
  },
  geologyTable: {
    file: 'usgs-ofr-97-470a-geo7_2ag.dbf',
    url: `${USGS}0c%2F41%2Fb2%2F0c41b239334225fedd764706fb6ebc04f61f0db8`,
    sha256: 'e7e87e593b79c5654b879f3fa04f34473607516adce1f6935c50d6a241b487c4',
  },
  cropland: {
    file: 'hyde-3.2.1-baseline-cropland1940AD.asc.deflate64',
    url: HYDE,
    sha256: '692cf7ec1b51e95a838a6299e97f9cf05fcd79b23f3cee7cfdcea4f7a21712eb',
    zipMember: { offset: 2219931154, packed: 7199550, size: 61383686 },
  },
  builtUp: {
    file: 'hyde-3.2.1-baseline-uopp_1940AD.asc.deflate64',
    url: HYDE,
    sha256: '430c1976fe86a82c856c7762e3d21adf893d5f134922b9de71b59e0be2d885d5',
    zipMember: { offset: 2287338645, packed: 656749, size: 66377520 },
  },
} satisfies Record<string, Source>;

export type SourceName = keyof typeof SOURCES;

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(source: Source): Promise<Buffer> {
  const member = source.zipMember;
  if (!member) {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`${source.url} answered ${response.status}.`);
    return Buffer.from(await response.arrayBuffer());
  }
  // The local ZIP header is 30 bytes, then the name, then the extra field.
  const last = member.offset + 1024 + member.packed;
  const response = await fetch(source.url, {
    headers: { Range: `bytes=${member.offset}-${last}` },
  });
  if (response.status !== 206) throw new Error(`${source.url} answered ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.readUInt32LE(0) !== 0x04034b50 || bytes.readUInt16LE(8) !== 9) {
    throw new Error(`${source.file}: the ZIP member is not at the recorded offset.`);
  }
  const start = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28);
  return Buffer.from(bytes.subarray(start, start + member.packed));
}

/** Downloads each missing file and verifies the checksum of all files. */
export async function fetchSources(log: (line: string) => void): Promise<void> {
  mkdirSync(CACHE, { recursive: true });
  for (const source of Object.values(SOURCES)) {
    const path = join(CACHE, source.file);
    const present = existsSync(path);
    const bytes = present ? readFileSync(path) : await download(source);
    const sha256 = digest(bytes);
    if (sha256 !== source.sha256) {
      throw new Error(
        `${source.file}: the SHA-256 is ${sha256}. The recorded value is ${source.sha256}. ` +
          (present ? 'Delete the file and run again.' : 'The publisher changed the file.'),
      );
    }
    if (!present) {
      writeFileSync(`${path}.part`, bytes);
      renameSync(`${path}.part`, path);
    }
    log(`${present ? 'present ' : 'fetched '} ${source.file}`);
  }
}

export function readSource(name: SourceName): Buffer {
  const source: Source = SOURCES[name];
  const bytes = readFileSync(join(CACHE, source.file));
  return source.zipMember ? Buffer.from(inflate64(bytes, source.zipMember.size)) : bytes;
}
