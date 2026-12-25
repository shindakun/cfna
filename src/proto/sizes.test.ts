import { describe, expect, it } from 'vitest';
import doc from '../../docs/rules/12-mail.md?raw';
import { ByteWriter } from './bytes';
import { makeKeyPair } from './crypto';
import { DEFAULT_LINK_BUDGET, chooseCarrier } from './envelope';
import { HOST, encodeBundle, inviteGameId, signMessage } from './messages';
import type { Body, Message, SignedMessage } from './messages';
import { TEST_RULES_VERSION, testRandom, testSetup } from './testkit';

const BASE = 'https://shindakun.github.io/cfna/';
const SIZES = [200, 1024, 4096, 16384];
const random = testRandom('sizes');
const keys = makeKeyPair(random);
const stateHash = random(32);

/** Order records with a type, a unit number and a path. The path keeps one main direction. */
function orderBytes(length: number): Uint8Array {
  const writer = new ByteWriter();
  let unit = 100;
  let written = 0;
  while (written < length) {
    const [type = 0, step = 0, steps = 0, main = 0, turn = 0] = random(5);
    unit += 1 + (step % 3);
    const path = new Uint8Array(1 + (steps % 6)).fill(main % 6);
    path[turn % path.length] = turn % 6;
    const record = new ByteWriter()
      .u8(type % 4)
      .varint(unit)
      .blob(path)
      .finish();
    writer.raw(record);
    written += record.length;
  }
  return writer.finish().slice(0, length);
}

const setup = testSetup(10);
const invite = { kind: 'INVITE', nonce: random(16), hostKey: keys.publicKey, setup } as const;
const gameId = inviteGameId(TEST_RULES_VERSION, invite);

function sign(body: Body, sender: number, window = 40): SignedMessage {
  const message: Message = { gameId, rulesVersion: TEST_RULES_VERSION, window, sender, ...body };
  return signMessage(message, keys.privateKey);
}
const commit = (seat: number) => sign({ kind: 'COMMIT', stateHash, commit: random(32) }, seat);
const reveal = (seat: number, orders: Uint8Array) =>
  sign({ kind: 'REVEAL', stateHash, proxiedMask: 0, salt: random(32), orders }, seat);

function row(name: string, orders: string, bytes: Uint8Array): string {
  const { kind, length } = chooseCarrier(BASE, bytes);
  return `| ${name} | ${orders} | ${bytes.length} | ${length} | ${kind} |`;
}

const HEAD = [
  '| Message | Orders per seat | Bytes | Link characters | Default carrier |',
  '| --- | --- | --- | --- | --- |',
];

describe('link lengths', () => {
  it('measures each message and matches the table in docs/rules/12-mail.md', () => {
    const entry = { name: 'Player name', publicKey: random(32), joinSignature: random(64) };
    const entries = Array.from({ length: 10 }, () => ({
      ...entry,
      publicKey: random(32),
      joinSignature: random(64),
    }));
    const fixed = [
      row('INVITE, 10 seats', 'none', sign(invite, HOST, 0).bytes),
      row('JOIN', 'none', sign({ kind: 'JOIN', name: entry.name, publicKey: random(32) }, 3).bytes),
      row(
        'ROSTER, 2 seats',
        'none',
        sign({ kind: 'ROSTER', entries: entries.slice(2, 4) }, HOST, 0).bytes,
      ),
      row('ROSTER, 10 seats', 'none', sign({ kind: 'ROSTER', entries }, HOST, 0).bytes),
      row('COMMIT', 'any size', commit(3).bytes),
      row('CONSENT', 'none', sign({ kind: 'CONSENT', stateHash, targetId: random(32) }, 1).bytes),
      row(
        'RESEAT',
        'none',
        sign({ kind: 'RESEAT', stateHash, target: 3, fromWindow: 40, entry }, HOST).bytes,
      ),
      row('REVEAL', '0', reveal(3, new Uint8Array(0)).bytes),
    ];
    const kinds = [
      ['random', random],
      ['order-like', orderBytes],
    ] as const;
    const reveals = kinds.flatMap(([name, make]) =>
      SIZES.map((size) => row('REVEAL', `${size} ${name}`, reveal(3, make(size)).bytes)),
    );
    const bundles = kinds.flatMap(([name, make]) =>
      SIZES.flatMap((size) =>
        [2, 10].map((seats) => {
          const ids = Array.from({ length: seats }, (_, seat) => seat);
          const messages = [...ids.map(commit), ...ids.map((seat) => reveal(seat, make(size)))];
          const bundle = encodeBundle(
            gameId,
            messages.map((message) => message.bytes),
          );
          return row(`BUNDLE, 1 window, ${seats} seats`, `${size} ${name}`, bundle);
        }),
      ),
    );
    const commits = encodeBundle(
      gameId,
      Array.from({ length: 10 }, (_, seat) => commit(seat).bytes),
    );
    const table = [
      ...HEAD,
      ...fixed,
      ...reveals,
      row('BUNDLE, 10 commits', 'any size', commits),
      ...bundles,
    ];
    console.log(table.join('\n'));
    // The formatter pads the columns in the document.
    const cells = (text: string) => text.replace(/ +/g, ' ').replace(/-{3,}/g, '---');
    expect(cells(doc)).toContain(table.join('\n'));
  });

  it('keeps a commit, and each lobby message, inside the default budget', () => {
    expect(chooseCarrier(BASE, commit(9).bytes).length).toBeLessThan(DEFAULT_LINK_BUDGET / 6);
    expect(chooseCarrier(BASE, sign(invite, HOST, 0).bytes).kind).toBe('link');
  });
});
