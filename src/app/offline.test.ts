import { describe, expect, it } from 'vitest';
import { cachePrefix, planFor, staleCaches } from './offline';

const scope = 'https://host.test/cfna/';
const files = new Set(['', 'assets/index-1.js', 'map/theatre.bin?v=1']);

describe('the offline cache', () => {
  it.each([
    ['', { from: 'current', path: '' }],
    ['?x=1#m=abc', { from: 'current', path: '' }],
    ['index.html', { from: 'current', path: '' }],
    ['assets/index-1.js', { from: 'current', path: 'assets/index-1.js' }],
    ['map/theatre.bin?v=1', { from: 'current', path: 'map/theatre.bin?v=1' }],
    // An old page asks for its own files.
    ['assets/index-0.js', { from: 'any' }],
    ['map/theatre.bin?v=0', { from: 'any' }],
    // Another rules version has its own worker.
    ['v/1/', { from: 'network' }],
    ['v/1/assets/index-1.js', { from: 'network' }],
    ['other.html', { from: 'network' }],
  ])('plans %s', (path, plan) => {
    expect(planFor(scope + path, scope, files)).toEqual(plan);
  });

  it('leaves other sites and other projects alone', () => {
    expect(planFor('https://host.test/other/', scope, files).from).toBe('network');
    expect(planFor('https://else.test/cfna/', scope, files).from).toBe('network');
  });

  it('keeps the new cache and the one before it', () => {
    const prefix = cachePrefix(scope);
    const names = ['other', `${prefix}a`, `${prefix}b`, 'cfna:/cfna/v/1/:z', `${prefix}c`];
    expect(staleCaches(names, prefix, `${prefix}c`)).toEqual([`${prefix}a`]);
    expect(staleCaches([`${prefix}c`], prefix, `${prefix}c`)).toEqual([]);
  });
});
