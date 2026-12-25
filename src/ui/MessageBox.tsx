import { useRef, useState } from 'preact/hooks';
import { useAction, useServices } from './hooks';
import type { IntakeResult } from './model';
import { Button, Dialog, ErrorText, Field, Icon } from './parts';
import { routeHash } from './routes';

const STATUS_WORDS = {
  accepted: 'New',
  held: 'Waiting',
  duplicate: 'Already here',
  rejected: 'Rejected',
} as const;

/** Says what a message is and what the app did with it. */
export function IntakeCard({ result, link }: { result: IntakeResult; link: boolean }) {
  return (
    <div
      class={`message ${result.ok ? 'message--good' : 'message--bad'}`}
      role={result.ok ? 'status' : 'alert'}
      data-testid="intake-result"
    >
      <Icon name={result.ok ? 'check' : 'problem'} />
      <div class="stack">
        <strong>{result.title}</strong>
        {result.gameName && <span>Game: {result.gameName}</span>}
        <span>{result.detail}</span>
        {result.lines.length > 0 && (
          <details>
            <summary>Show each message</summary>
            <ul class="plain-list">
              {result.lines.map((line, at) => (
                <li key={at}>
                  {STATUS_WORDS[line.status]}: {line.text}.
                  {line.explanation && ` ${line.explanation}`}
                </li>
              ))}
            </ul>
          </details>
        )}
        {result.otherBuild && <a href={result.otherBuild}>Open the other build</a>}
        {link && result.ok && result.gameId && (
          <a
            class="button button--primary"
            href={routeHash({ page: 'game', gameId: result.gameId, view: 'map' })}
          >
            Open the game
          </a>
        )}
      </div>
    </div>
  );
}

/** A box for a link, and a button for a file. It files the message in the correct game. */
export function MessageBox(props: { initial?: IntakeResult | null; link?: boolean }) {
  const { games } = useServices();
  const [text, setText] = useState('');
  const [result, setResult] = useState<IntakeResult | null>(props.initial ?? null);
  const [saved, setSaved] = useState<{ gameId: string; name: string } | null>(null);
  const [replace, setReplace] = useState<Uint8Array | null>(null);
  const [over, setOver] = useState(false);
  const { busy, error, run } = useAction();
  const picker = useRef<HTMLInputElement>(null);

  const openLink = (): void => {
    void run(async () => {
      setSaved(null);
      const next = await games.openLink(text);
      setResult(next);
      if (next.ok) setText('');
    });
  };
  const openBytes = async (bytes: Uint8Array, sure: boolean): Promise<void> => {
    setSaved(null);
    setResult(null);
    const opened = await games.openFile(bytes, sure);
    if (opened.kind === 'message') setResult(opened.result);
    else if (opened.kind === 'exists') setReplace(bytes);
    else setSaved(opened);
  };
  const openFile = (file: File | undefined): void => {
    if (file) {
      void run(async () => openBytes(new Uint8Array(await file.arrayBuffer()), false));
    }
  };

  const card = result && <IntakeCard result={result} link={props.link ?? true} />;
  return (
    <div
      class={over ? 'drop drop--over' : 'drop'}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => {
        setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        openFile(event.dataTransfer?.files[0]);
      }}
    >
      {props.initial && card}
      <Field label="Message link" hint="Paste the full link from your thread.">
        {(ids) => (
          <textarea
            {...ids}
            rows={3}
            value={text}
            autocomplete="off"
            spellcheck={false}
            onInput={(event) => {
              setText(event.currentTarget.value);
            }}
          />
        )}
      </Field>
      <div class="actions">
        <Button tone="primary" icon="mail" disabled={busy || text.trim() === ''} onClick={openLink}>
          Open link
        </Button>
        <Button icon="open" disabled={busy} onClick={() => picker.current?.click()}>
          Open file
        </Button>
        <input
          ref={picker}
          type="file"
          class="hidden"
          aria-label="Message file or save file"
          tabIndex={-1}
          onChange={(event) => {
            const input = event.currentTarget;
            openFile(input.files?.[0]);
            input.value = '';
          }}
        />
      </div>
      <p class="hint">You can also drop a .cfna or .cfnasave file here.</p>
      <ErrorText text={error} />
      {!props.initial && card}
      {saved && (
        <div class="message message--good" role="status">
          <Icon name="check" />
          <div class="stack">
            <strong>The save file of "{saved.name}" is on this device.</strong>
            <span>
              Play on one device at a time. Two devices with one seat can seal two different orders.
            </span>
            <a
              class="button button--primary"
              href={routeHash({ page: 'game', gameId: saved.gameId, view: 'map' })}
            >
              Open the game
            </a>
          </div>
        </div>
      )}
      {replace && (
        <Dialog
          title="Replace the game?"
          onClose={() => {
            setReplace(null);
          }}
        >
          <p>
            This device already holds this game. The save file replaces its messages, keys and
            sealed orders. You cannot undo this.
          </p>
          <div class="actions">
            <Button
              tone="danger"
              onClick={() => {
                const bytes = replace;
                setReplace(null);
                void run(() => openBytes(bytes, true));
              }}
            >
              Replace the game
            </Button>
            <Button
              onClick={() => {
                setReplace(null);
              }}
            >
              Keep the game
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
