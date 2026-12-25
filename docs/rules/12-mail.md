# 12 Mail

This file gives the play-by-mail protocol: evidence, formats and rules.
The code is `src/proto` and `src/store`. Design section 12 is the authority.
CFNA wrote this protocol for its own rules. All web sources were read on
2026-12-25.

Marks for evidence:

- **Documented**: the standard, the vendor, or the source code of the product.
- **Reported**: a named third party.
- **Not verified**: the search found no source that is good enough.

## 1. The fragment stays in the browser

| Source | Section | What it says |
| --- | --- | --- |
| RFC 3986 | 3.5 | The user agent separates the fragment before it gets the resource. Only the user agent uses it. |
| RFC 9110 | 7.1 | The target URI "excludes the reference's fragment component". |
| RFC 9110 | 10.1.3 | A user agent must not put the fragment in `Referer`. |
| RFC 9110 | 17.11 | Fragments "are not sent in requests". Scripts and extensions in the page can read them. |
| RFC 9110 | 10.2.2 | A redirect keeps the fragment when `Location` has none. |
| RFC 9112 | 3.2.1 | A request to an origin server carries the path and the query only. |
| WHATWG URL | 4.5 | The URL serializer has an "exclude fragment" option. |
| WHATWG Fetch | 2.2.5 | A response URL in a report has no fragment. |
| W3C Referrer Policy | strip a URL | The algorithm sets the fragment to null. |

Result: GitHub Pages does not receive the game data. Two limits apply:

- The carrier of the link reads the full link. This includes the mail service
  and the chat service.
- A service that rewrites links gets the full link. Microsoft Defender Safe
  Links wraps links in mail
  (learn.microsoft.com/en-us/defender-office-365/safe-links-about).

A commit shows no orders to a carrier. A reveal shows them to all players by
design.

## 2. Length limits

### 2.1 Browsers

| Browser | Limit | Evidence |
| --- | --- | --- |
| Chrome | 2 MB for a URL; 32 kB shown in the address bar | Documented: Chromium `url_display_guidelines.md`, `kMaxURLChars` in `url/url_constants.h` |
| Firefox | 1,048,576 characters for a standard URL | Documented: `network.standard-url.max-length` in `StaticPrefList.yaml` |
| Firefox history | 2,000 characters | Documented: `browser.history.maxUrlLength` in the same file |
| Safari | 2 MiB for a fragment; 64 MiB for a URL | Documented: `maximumFragmentIdentifierSize`, `maximumURLSize` in WebKit `SecurityOrigin.cpp` |
| Safari address bar | Not verified | Web pages report about 80,000 characters and give no source |

The browser is not the limit. RFC 9110 section 4.1 recommends support for
8,000 octets in protocol elements. The fragment is not in the request, so that
number does not apply here.

### 2.2 Carriers

| Carrier | Limit | Evidence |
| --- | --- | --- |
| Discord | 2,000 characters in a message | Documented: `discord-api-docs`, message resource |
| Discord Nitro | 4,000 characters | Reported: a web search summary of the Discord help page. The page refused the direct read (HTTP 403) |
| Signal | 2 KiB of inline text; longer text goes as an attachment, up to 64 KiB | Documented: Signal Desktop `longAttachment.std.ts`, Signal Android `MessageUtil.kt` |
| Slack | 4,000 characters recommended; longer text can split; cut above 40,000 | Documented: `chat.postMessage` reference |
| Outlook for Windows | 2,084 characters in a link before build 16116.10000; 8,192 after it | Documented: Microsoft support, "Cannot send this item" |
| WhatsApp Business API | 4,096 characters | Reported: Vonage and Clickatell documents |
| WhatsApp app | Not verified | Web pages report 65,536 characters and give no source |
| Gmail | Not verified for a link | Reported: plain text mode breaks lines at 78 characters (Mathias Bynens, 2014) |
| Apple Mail | Not verified | No source gives a number |
| SMS | 153 characters in each part of a long GSM-7 message; 1,600 characters in total at one gateway | Reported: Twilio. The limit of a phone is not verified |

No test in this milestone sent a link through a real carrier.

### 2.3 Default link budget

The default budget is **1,900 characters** for the full link.

- It is below the lowest documented limit of a chat or mail carrier: 2,000
  (Discord). The next limits are 2,048 (Signal) and 2,084 (old Outlook).
- It leaves 100 characters for a short note in the same message.
- Firefox keeps a link of this length in its history.
- A commit, each lobby message and a reveal with 1 kB of orders fit in it.

The budget is a setting. Two other values have evidence: 4,000 (Slack, Discord
Nitro) and 8,000 (Outlook after the fix). Above the budget the app offers a
file. The app always offers the file as an alternative.

A plain text mail can break a long link into lines. `decodeLink` removes white
space, so a player can copy the broken link and paste it in the app.

## 3. Signatures

| Platform | Ed25519 in Web Crypto | Evidence |
| --- | --- | --- |
| Chrome, Edge | 137 | MDN `browser-compat-data`, `api/SubtleCrypto.json` |
| Firefox | 129 | Same file |
| Safari | 17, with randomized signatures | Same file |
| Node 26.13.1 | Works | Local run: key, sign, verify |

Decision: **`@noble/ed25519` 3.3.0** on all platforms. Licence MIT. It has no
dependencies. Its README gives 3.7 kB after gzip.

- All clients must accept and reject the same messages. One implementation
  gives one result. Two native implementations can differ on unusual keys.
- The library works in browsers older than the versions in the table.
- The save file must hold the private key. A key in Web Crypto that the page
  cannot extract cannot go into a save file.
- The calls are synchronous. The session needs no wait inside a check.

The client uses strict verification (`zip215: false`). It rejects small-order
keys. Tests check RFC 8032 section 7.1 test 1, and check signatures against Web
Crypto in both directions.

The README states that version 3 has no independent audit. Its ancestor,
version 1, had one in 2022.
The private key stays on the device. It goes only into the local store and
into the save file.

## 4. Compression

`fflate` 0.8.4 supplies raw DEFLATE (RFC 1951): `deflateSync` and the streaming
class `Inflate`. `inflateSync` has no output limit, and it cuts the output
without an error when the caller gives a small buffer. The client feeds
`Inflate` 4,096 bytes at a time and counts the output. It stops above the cap:

| Carrier | Cap after expansion |
| --- | --- |
| Link | 4 MiB |
| `.cfna` file | 64 MiB |
| Save file | 256 MiB |

## 5. Share sheet and clipboard

Versions come from MDN `browser-compat-data` (`Navigator.json`,
`Clipboard.json`).

| Function | Chrome | Android Chrome | Firefox | Android Firefox | Safari and iOS |
| --- | --- | --- | --- | --- | --- |
| `navigator.share` text | 128 on all systems; 89 on Windows and ChromeOS | 61 | behind a preference | 79 | 12.1 |
| `navigator.share` files | 89 | 76 | no | no | 14 |
| `clipboard.writeText` | 66 | 66 | 63 | 63 | 13.1 |
| `clipboard.readText` | 66, with permission | 66 | 125, with a prompt | 125 | 13.1 |

Rules for the UI:

- Call `share` and `writeText` from a click or a tap. The Web Share
  specification requires transient activation and a secure context.
- Share the link as `text`, not as `url` with a separate title.
- MDN lists the file types that browsers usually share. `.cfna` and
  `application/octet-stream` are not in the list. Call `navigator.canShare`
  first. When it returns false, offer a download.
- Desktop Firefox has no share sheet by default. Offer copy and download.
- Always offer a paste field. A phone can open a link in the browser of the
  chat app. That browser has separate storage, so it does not hold the game.
  This statement about storage is not verified for each app.

## 6. Wire format

### 6.1 Basic types

- `u8`, `u32`: unsigned, little-endian.
- `varint`: unsigned LEB128, 0 to 2^32 - 1, shortest form only.
- `blob`: varint length, then the bytes.
- `text`: a blob with UTF-8, at most 64 bytes. No control characters, no line
  or paragraph separators, no direction marks. A name also needs one character
  that shows. Two names then cannot look the same because of hidden marks.

A decoder rejects bytes after the end, a long varint and bad UTF-8. One message
has one encoding.

### 6.2 Envelope

```
link    <base>#m=<base64url(raw DEFLATE(message))>
file    "CFNM"  u8 file version = 1  raw DEFLATE(message)
```

The base64url form is RFC 4648 section 5 with no padding. The unused end bits
must be zero. A link reader ignores text after `&`.

### 6.3 Message

```
u8      wire version = 1
u8      kind
16      game id
varint  rules version
varint  window
u8      sender: seat 0 to 9, or 15 for the host key
32      state hash (COMMIT, REVEAL, PROXY, CONSENT and RESEAT only)
...     body
64      Ed25519 signature
```

INVITE, JOIN and ROSTER have window 0 and no state hash. No state exists yet.

| Kind | Name | Sender | Body |
| --- | --- | --- | --- |
| 1 | INVITE | host | nonce 16, host key 32, game name text, scenario id text, proxy wait hours varint, flags u8, engine options blob, seat count u8, then for each seat: flags u8 and command text |
| 2 | JOIN | seat | name text, public key 32 |
| 3 | ROSTER | host | seat count u8, then for each seat: name text, public key 32, JOIN signature 64 |
| 4 | COMMIT | seat | commit hash 32 |
| 5 | REVEAL | seat | proxied mask varint, salt 32, orders blob |
| 6 | PROXY | seat | target u8, mode u8; mode 0 adds salt 32 and orders blob |
| 7 | CONSENT | seat | message id of the PROXY or RESEAT 32 |
| 8 | RESEAT | host or commander | target u8, from window varint, name text, public key 32, JOIN signature 64 |
| 9 | BUNDLE | none | see 6.5 |

INVITE flags: bit 0 permits standing orders for a side with one seat. Seat
flags: bit 0 is the Allied side, bit 1 is the commander-in-chief. PROXY modes:
0 orders, 1 standing, 2 withheld.

### 6.4 Signature and message id

`D(label)` is one u8 with the label length, then the ASCII label.

```
unsigned   = all message bytes before the signature
signature  = Ed25519(D("CFNA/sig/1") + unsigned)
message id = SHA-256(D("CFNA/id/1") + unsigned)
```

The signature covers each byte of the message except itself. The id does not
cover the signature. Safari makes randomized signatures, so two signatures on
one content must not look like two messages.

### 6.5 Bundle

```
u8      wire version = 1
u8      9
16      game id
varint  count
        count times: blob with one signed message
```

A bundle has no signature. Each message in it has one. A bundle cannot hold a
bundle. One bad message does not stop the others.

A decoder refuses a bundle with a message of a different game id. The app files
a bundle by the id in its header, so the header must be true.

A bundle holds verified messages only. The exported log of the client also
holds the messages that wait, with a mark (`logEntries`).

### 6.6 Limits

A decoder checks each limit before it copies the data.

| Item | Limit |
| --- | --- |
| orders in one message | 1 MiB |
| engine options in an INVITE | 4,096 bytes |
| proxy wait hours | 8,760 |
| seats | 10 |
| messages in a bundle | 20,000 |

## 7. Hashes

All integers are little-endian u32 or u8.

```
game id   = first 16 bytes of
            SHA-256(D("CFNA/game/1") + u32 rules version + INVITE body)

commit    = SHA-256(D("CFNA/commit/1") + game id 16 + u32 window + u8 seat
            + salt 32 + u32 orders length + orders)

seed      = SHA-256(D("CFNA/seed/1") + game id 16 + u32 window + u8 seat count
            + for each seat in seat order:
              u8 seat + u8 source + salt 32 + u32 orders length + orders)

state     = SHA-256(D("CFNA/position/1") + game id 16 + u32 window
hash        + ROSTER message id 32 + engine state hash 32)
```

Source: 0 own orders, 1 proxy orders, 2 standing orders. Standing orders have a
zero salt and zero bytes of orders.

The game id binds the invite. A changed option gives a different id. The state
hash binds the roster. Two players with different rosters see it at the first
commit.

## 8. Session rules

One session is one client in one game. It can hold more than one seat.

**The result is a function of the set of messages.** The order of arrival does
not change it, and a second copy does not change it. A batch takes all messages
first and moves the game after that.

1. A client seals its orders with a new 32-byte salt and posts COMMIT.
2. When each seat has one valid commit or an agreed proxy, the client makes
   its own REVEAL.
3. When each seat has a matching reveal or an agreed proxy, the client
   computes the seed, calls the rules engine and opens the next window.
4. The next COMMIT carries the new state hash. A commit with a different state
   hash does not count. The status shows `state-mismatch`.

The app must save the secrets before it shows the COMMIT link. A lost salt
stops the reveal.

A message for a later window waits. The highest window is 4,095.

**End of the game.** The rules engine reports the end with `over: true`. The
session then opens no more windows. `createCommit`, `createProxy` and a CONSENT
for a proxy throw `game-over`. A commit, a reveal or a proxy that arrives gets
`game-over`. The log keeps it, because a late agreement can open the last
window again. `status().over` is true and no seat has work.

### 8.1 Result codes

`accepted` counts now. `held` waits. `duplicate` changes nothing. `rejected`
does not count. The text for the player is in `src/proto/errors.ts`.

| Code | Cause |
| --- | --- |
| `no-payload` | The link has no `#m=` data, or a log has no invite |
| `bad-base64` | A character, the length or the end bits are wrong |
| `bad-inflate` | The DEFLATE data is wrong |
| `too-large` | The output passes the cap |
| `wrong-magic` | The file is not a CFNA file |
| `wrong-wire-version` | A different format version |
| `truncated` | The end is missing |
| `malformed` | The bytes do not follow section 6 |
| `wrong-game` | A different game id |
| `wrong-rules-version` | A different rules version. Open the build for it |
| `wrong-window` | A closed window, or a number out of range |
| `bad-game-id` | The invite does not match its id |
| `bad-signature` | No valid signature from the holder of the seat |
| `bad-roster` | A seat has no valid JOIN signature, or two seats share a key |
| `unknown-seat` | The seat is not in the game |
| `seat-taken` | A second player asks for a seat. The host decides |
| `seat-replaced` | The former holder signed the message |
| `not-allowed` | The sender has no authority for the action |
| `equivocation` | A second, different message for one seat and step |
| `reveal-mismatch` | The orders and salt do not give the commit hash |
| `state-mismatch` | The sender has a different state |
| `proxy-counts` | Proxy or standing orders count for this seat |
| `consent-too-late` | The consenter released orders before the consent |
| `history-changed` | The message changes the result of a closed window |
| `game-over` | The game is over. No seat posts orders |
| `log-full` | The log holds enough messages of this kind from this seat |

A message with an unknown key goes to a waiting list. The client checks the
list again after a ROSTER or a RESEAT. The list holds 256 messages, 64 for each
sender and 8 MiB.

The id of a message does not cover the signature. A false copy therefore has
the id of the real message. `LogEntry.key` is the id for a verified message,
and the id plus a hash of the signature for a message that waits. The store
must use the key.

### 8.2 Two different messages from one seat

- The client keeps both. The exported log holds both.
- Two commits in an open window block the seat. The client makes no reveal.
  The commanders settle it with a proxy (section 9).
- A second commit for a closed window changes nothing. The exported log omits
  it, so a player cannot stop the resync of another player.
- A second ROSTER is evidence only. The exported log omits it, so a restart
  keeps the first roster.
- Two reveals can open one commit with different proxied masks. Then a bit
  counts only when it is set in both. The result does not depend on the order
  of arrival.
- A client that saw both commits while the window was open can stay behind
  clients that saw one. It opens a bundle from one of them as a new log, with
  its own secrets.

### 8.3 Limits against a flood

A player with a valid key can sign any number of messages. The log keeps this
many. A message over a limit gets `log-full`. A limit never stops the first
commit or a matching reveal for the current state.

| Message | Limit |
| --- | --- |
| COMMIT for one state | 2 (the full proof) |
| REVEAL before the commit | 4 |
| COMMIT or REVEAL for other states, for each seat, window and kind | 8 |
| PROXY for each author, window and target | 8 |
| RESEAT for each author and window | 8 |
| CONSENT for each sender and window: known target, unknown target | 8, 16 |
| JOIN for each seat: in one bundle, one link at a time | 32, 256 |
| late evidence | 64 |
| bad signatures checked in one batch | 300 |

A proposal that a held consent names has no limit.

### 8.4 Signature checks

`ClientPorts.verifier` is optional. It takes a list of `{ unsigned, signature,
publicKey }` and returns a list of booleans, or a promise of it. The app can
run it in a worker. Without it the session checks on its own thread
(`verifyInThread`). When the verifier fails, or gives no boolean for a check,
the session does that check itself. The verifier is part of the trusted code
of the client.

A snapshot names the messages of closed windows that this client checked: 16
bytes of SHA-256 for each, over the id and the signature. A restart does not
check them again. It checks each other message.

## 9. Absent players

### 9.1 Authority

- The **own authority** of a seat is the commander-in-chief of its side. For
  the commander's own seat it is the next seat of the side, by seat number.
- The **other authority** is the commander-in-chief of the other side.
- A side with one seat has no own authority.

### 9.2 Proxy

| Mode | When | Author | Consent |
| --- | --- | --- | --- |
| orders | Before reveals | Own authority | Other authority |
| standing | Before reveals | One authority | The authority that did not write it |
| withheld | The seat sent a commit and no reveal | One authority | The authority that did not write it |

Decisions:

1. **Waiting time.** The INVITE sets the hours. Each client counts from the
   moment it opened the window, on its own clock. The client of the author and
   the client of the consenter refuse to act early. Other clients do not check
   the time, because clocks differ and a check would split the game.
2. **Proxy orders are public.** The author waits until all other seats sent a
   commit. Then no player can use the orders. When more seats are absent, the
   author names them and continues.
3. **No new orders after a reveal.** The author could read the enemy orders.
   Only standing orders are permitted then.
4. **The consenter decides a race.** An agreed proxy wins over the real commit
   of the absent seat. The proxy does not count when the consenter released
   its own reveal without it. The proxied mask in the REVEAL shows which case
   applies. A client that sees the mask waits for the missing messages.
5. **A late commit** gets `proxy-counts`. The player joins at the next window.
6. **A late agreement.** A player who opens links one by one can close a
   window before the agreed proxy arrives. The client opens the last window
   again and computes it with the proxy. For an older window the status lists
   the window, and the app calls `rebuild`. A commit that used the old state
   does not count, so the player commits again.
7. **A silent seat with no proxy.** The engine keeps standing orders only
   after the `standing` or `withheld` agreement. Without a signed agreement,
   clients cannot know at the same moment that a seat is absent.
8. **A side with one seat.** Nobody on the side can agree. By default the game
   waits. An INVITE option lets the other commander declare standing orders
   alone. The other commander can then test salts before the commit, because
   the absent seat adds nothing to the seed. The option is off by default.
9. **A mark with no proxy.** A commander can mark a proxy in its reveal that
   does not exist. All clients then wait for it. After the waiting time the two
   authorities agree on `withheld` for that commander. Its marks then do not
   count.
10. **An early reveal.** A seat can post its reveal before all commits are in.
   This stops proxy orders, because the author could read it. It does not stop
   standing orders, as long as the consenter did not release its own reveal.
11. **Two proposals from one author.** The second is `equivocation`. The
   consent names one message id, and that proposal counts.

### 9.3 Reseat

1. The new player opens the invite or a bundle and posts JOIN for the seat.
2. The host, or one of the two authorities, posts RESEAT with that JOIN.
3. Both authorities post CONSENT. A side with one seat needs only the other
   authority.
4. The new key holds the seat from the `from window` number.

Decisions:

- The start is the current window when the former holder sent no commit in it.
  If not, the start is the next window.
- The client refuses consent when the former holder is active in that window.
- A side with one seat has one exception. When the holder sent a commit and no
  reveal, and the waiting time is over, the new key can start in the current
  window. No proxy exists for that side, so the game would stop for ever. The
  new holder can read the released orders first. The other commander accepts
  this with the consent.
- The client computes the holders again from the ROSTER after each RESEAT and
  CONSENT, in rounds. The order of arrival does not change the result.
- The new player signs the JOIN, so nobody can give a seat to a stranger's key.
- The host key is not necessary. A lost host key does not stop a reseat.
- In a game with two seats, one player alone can replace the key of the other
  player. The other choice is a dead game after each lost phone. The lobby
  must state this limit.

### 9.4 Limits

- Both commanders-in-chief are absent together: the game waits.
- A seat and its own commander are absent together: reseat the commander
  first. The new commander then writes the proxy.
- A player who sees all other reveals can refuse to reveal. The agreement on
  standing orders then gives a different seed. Both sides must consent, so the
  player cannot get the new seed alone.

## 10. Rules engine interface

`src/proto/rules.ts` has two methods: `initial(setup)` and `resolve(input)`.
Both return state bytes, a 32-byte hash and an optional `over` flag. Both can
return a promise, so the engine can run in a worker. All clients must report
the end in the same window.

`resolve` must accept any order bytes. A player can sign bad orders. Each
client must ignore them in the same way. An error in one client stops that
client in the window. The client tries again at the next message.

## 11. Store

`src/store` has one interface, `GameStore`, with an IndexedDB form and a memory
form. One `save` is one transaction: record, secrets, messages and snapshot.
A failure writes nothing. The write asks for `strict` durability.

The save file is `"CFNS"`, u8 version 1, SHA-256 of the body, then raw DEFLATE
of the body. It holds the private keys. The player must not share it. The
extension is `.cfnasave`, so it does not look like a message file.

A database from a newer build gives `StoreVersionError` with a text for the
player. When a newer build in a different tab upgrades the database, this build
closes its connection.

The save file takes out control and direction marks from the game name. It
refuses a game id that is not hex and a time that is not a number.

The unit tests use `fake-indexeddb` 6.2.9 (Apache-2.0, development only).
`tests/e2e/render.spec.ts` uses the IndexedDB of Chromium: save, page reload,
read, export, delete, import and upgrade. No test used Firefox or Safari.

## 12. Measurements

`src/proto/sizes.test.ts` prints this table and compares it with this file.
The base is `https://shindakun.github.io/cfna/`. "Random" bytes do not
compress. "Order-like" bytes have a type, a unit number and a path.

| Message | Orders per seat | Bytes | Link characters | Default carrier |
| --- | --- | --- | --- | --- |
| INVITE, 10 seats | none | 263 | 304 | link |
| JOIN | none | 129 | 215 | link |
| ROSTER, 2 seats | none | 302 | 446 | link |
| ROSTER, 10 seats | none | 1166 | 1540 | link |
| COMMIT | any size | 149 | 242 | link |
| CONSENT | none | 149 | 242 | link |
| RESEAT | none | 227 | 346 | link |
| REVEAL | 0 | 151 | 244 | link |
| REVEAL | 200 random | 352 | 512 | link |
| REVEAL | 1024 random | 1176 | 1611 | link |
| REVEAL | 4096 random | 4248 | 5707 | file |
| REVEAL | 16384 random | 16537 | 22092 | file |
| REVEAL | 200 order-like | 352 | 476 | link |
| REVEAL | 1024 order-like | 1176 | 1088 | link |
| REVEAL | 4096 order-like | 4248 | 3356 | file |
| REVEAL | 16384 order-like | 16537 | 12664 | file |
| BUNDLE, 10 commits | any size | 1529 | 1539 | link |
| BUNDLE, 1 window, 2 seats | 200 random | 1029 | 1259 | link |
| BUNDLE, 1 window, 10 seats | 200 random | 5069 | 5612 | file |
| BUNDLE, 1 window, 2 seats | 1024 random | 2677 | 3476 | file |
| BUNDLE, 1 window, 10 seats | 1024 random | 13309 | 16594 | file |
| BUNDLE, 1 window, 2 seats | 4096 random | 8821 | 11655 | file |
| BUNDLE, 1 window, 10 seats | 4096 random | 44029 | 57639 | file |
| BUNDLE, 1 window, 2 seats | 16384 random | 33401 | 44436 | file |
| BUNDLE, 1 window, 10 seats | 16384 random | 166929 | 221852 | file |
| BUNDLE, 1 window, 2 seats | 200 order-like | 1029 | 1091 | link |
| BUNDLE, 1 window, 10 seats | 200 order-like | 5069 | 4630 | file |
| BUNDLE, 1 window, 2 seats | 1024 order-like | 2677 | 2326 | file |
| BUNDLE, 1 window, 10 seats | 1024 order-like | 13309 | 10532 | file |
| BUNDLE, 1 window, 2 seats | 4096 order-like | 8821 | 6867 | file |
| BUNDLE, 1 window, 10 seats | 4096 order-like | 44029 | 33212 | file |
| BUNDLE, 1 window, 2 seats | 16384 order-like | 33401 | 25760 | file |
| BUNDLE, 1 window, 10 seats | 16384 order-like | 166929 | 126934 | file |

One turn costs a player one commit link of 242 characters and one reveal.
A reveal passes the default budget between 1 kB and 4 kB of orders. A bundle of
one window for 10 seats needs a file, except for the 10 commits alone.

Time on the development PC with Node 26.13.1: a log of 1,212 messages (10
seats, 60 windows) took 2.5 s with all signature checks and the stub engine.
The same log took 0.12 s with a snapshot. A campaign of 420 windows has 8,400
turn messages. No phone was measured. Run a full check in the worker.

## 13. Hostile review

The attacker is a player with a valid key, or a person who can change a link.
`src/proto/hostile.test.ts` holds the attacks. `src/proto/fuzz.test.ts` sends
40,000 mutated inputs to the decoders and 6,000 hostile messages to a session.
Each input gives a result or a `ProtoError`.

These risks stay:

- An authority can sign two commits and send one to each player. The client of
  the victim can release its orders before it sees the second commit. The two
  commits are the proof.
- With `soleSideStanding` a changed client can skip the waiting time.
- Two commanders who work together can change old windows with a late
  agreement. In a game with two seats, one opponent can do it. The status then
  shows `history-changed`.
- The host can put a different key in the ROSTER. The victim sees that the seat
  is not its own.
- The last player to reveal can read the other orders and refuse to reveal
  (section 9.4).
- An error in the rules engine is not a `ProtoError`. The session passes it on.

The review did not cover the source of `@noble/ed25519`, `@noble/hashes` and
`fflate`, the timing of private key operations, or a changed browser.