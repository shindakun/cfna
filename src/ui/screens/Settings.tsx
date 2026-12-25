import { useCallback, useState } from 'preact/hooks';
import { useAction, useLoaded, useServices, useSource } from '../hooks';
import type { GameSummary } from '../model';
import { Button, Dialog, ErrorText, Field, Page, Section } from '../parts';
import { LINK_BUDGETS, TEXT_SIZES } from '../settings';

export function Settings() {
  const { games, settings, sharing } = useServices();
  useSource(settings.subscribe);
  const subscribe = useCallback((listener: () => void) => games.subscribe(listener), [games]);
  const list = useLoaded(() => games.list(), String(useSource(subscribe)));
  const [doomed, setDoomed] = useState<GameSummary | null>(null);
  const { busy, error, run } = useAction();
  const { linkBudget, motion, textSize } = settings.value;
  const save = (game: GameSummary): Promise<boolean> =>
    run(async () => {
      sharing.downloadSave(await games.exportSave(game.gameId), game.name);
    });

  return (
    <Page title="Settings">
      <Section title="Messages">
        <Field
          label="Longest link, in characters"
          hint="The app offers a file when a message needs a longer link. Use a high limit only when your thread permits it."
        >
          {(ids) => (
            <select
              {...ids}
              value={linkBudget}
              onChange={(event) => {
                settings.change({ linkBudget: Number(event.currentTarget.value) });
              }}
            >
              {LINK_BUDGETS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
      </Section>
      <Section title="Display">
        <Field label="Text size">
          {(ids) => (
            <select
              {...ids}
              value={textSize}
              onChange={(event) => {
                const size = TEXT_SIZES.find((item) => item === Number(event.currentTarget.value));
                if (size) settings.change({ textSize: size });
              }}
            >
              {TEXT_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} %
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Motion">
          {(ids) => (
            <select
              {...ids}
              value={motion}
              onChange={(event) => {
                settings.change({
                  motion: event.currentTarget.value === 'reduced' ? 'reduced' : 'system',
                });
              }}
            >
              <option value="system">Same as this device</option>
              <option value="reduced">Reduced</option>
            </select>
          )}
        </Field>
        <p class="hint">Light and dark follow the setting of this device.</p>
      </Section>
      <Section title="Games on this device">
        <p>
          A save file holds the messages, your keys and your sealed orders. Keep it private. A
          player who has your save file can play your seat. To import a save file, use{' '}
          <a href="#/open">Open link or file</a>.
        </p>
        <ErrorText text={error} />
        {list.state === 'failed' && <ErrorText text={list.error} />}
        {list.state === 'ready' && list.value.length === 0 && (
          <p class="empty">This device holds no games.</p>
        )}
        {list.state === 'ready' && (
          <ul class="data-list">
            {list.value.map((game) => (
              <li key={game.gameId}>
                <strong>{game.name}</strong>
                <div class="actions">
                  <Button
                    icon="file"
                    disabled={busy}
                    aria-label={`Export ${game.name}`}
                    onClick={() => void save(game)}
                  >
                    Export
                  </Button>
                  <Button
                    tone="danger"
                    disabled={busy}
                    aria-label={`Delete ${game.name}`}
                    onClick={() => {
                      setDoomed(game);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {doomed && (
        <Dialog
          title="Delete this game?"
          onClose={() => {
            setDoomed(null);
          }}
        >
          <p>
            The game "{doomed.name}" and your keys go from this device. Without a save file you lose
            your seat, and the other players must give it to a new key. You cannot undo this.
          </p>
          <div class="actions">
            <Button
              tone="danger"
              onClick={() => {
                setDoomed(null);
                void run(() => games.delete(doomed.gameId));
              }}
            >
              Delete the game
            </Button>
            <Button icon="file" onClick={() => void save(doomed)}>
              Export first
            </Button>
            <Button
              onClick={() => {
                setDoomed(null);
              }}
            >
              Keep the game
            </Button>
          </div>
        </Dialog>
      )}
    </Page>
  );
}
