# proto

Play-by-mail messages: encode, decode, sign, commit, reveal, hash.
`docs/rules/12-mail.md` gives the formats and the rules.

- `session.ts`: one client in one game. Start here.
- `messages.ts`: message types and the binary codec.
- `envelope.ts`: links and `.cfna` files.
- `rules.ts`: the interface to the rules engine.
- `testkit.ts`: stub engine and simulated clients for tests.

Save `session.secrets()` before you show a message to the player.

Import rule: import from `engine` only through `src/engine/index`. Import nothing from the other layers.
