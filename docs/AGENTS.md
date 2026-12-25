# Rules for Agents and Contributors

Read `docs/DESIGN.md` first. It is the authority. If a task conflicts with
it, stop and report the conflict.

## Originality

Obey section 2 of the design document. Do not open, quote, paraphrase or
copy the rules, tables, map or counters of any published wargame. Use
history and geography sources. Record each source in `docs/SOURCES.md`.

## Facts

Do not state a fact from memory. Read the official docs, the package source
in `node_modules`, or the file on disk. Record what you checked. State what
you did not check.

## Drive C:

Do not write caches, temp files, clones or build output to drive C:.
Set these in every shell before a build or test:

```
$env:npm_config_cache = 'Z:\cache\npm'
$env:PLAYWRIGHT_BROWSERS_PATH = 'Z:\cache\ms-playwright'
$env:TEMP = 'Z:\tmp'; $env:TMP = 'Z:\tmp'
```

In Git Bash set: `export TMPDIR=/z/tmp TEMP=/z/tmp TMP=/z/tmp`.
The npm user config on this machine sets the cache to `Z:\cache\npm`.
Do not use the session scratchpad: it is on drive C:.

Scratch work goes to `Z:\tmp`. Reference clones go to `Z:\tmp`, never into
the repo. If a tool can write only to C:, stop and report it.

## Ownership

Edit only the folders your task names. Do not change another track's files.
If you need a change there, report it. Shared files (`package.json`,
`docs/DESIGN.md`) change only when the task says so.

## Code

- TypeScript strict mode. No `any` in engine code.
- `src/engine` has no DOM, no floating point in rules, no `Math.random`,
  no `Date`. See design section 5.3.
- Each module has unit tests beside it (`*.test.ts`).
- `npm run check` passes before you report done.

## Writing

ASD-STE100 style in docs, comments, logs and commit messages. Short
sentences. Active voice. One idea per sentence. Facts only. No em dashes.

## Git

Do not commit, push, or change branches. The orchestrator commits.

## Report

End with: files changed, commands run with results, facts verified and
where, open problems. Report failures as failures.
