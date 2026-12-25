import { useCallback } from 'preact/hooks';
import { useLoaded, useServices, useSource } from '../hooks';
import type { GameSummary } from '../model';
import { nextAction } from '../nextAction';
import { ErrorText, Icon, LinkButton, Section } from '../parts';
import { routeHash } from '../routes';
import { TheatreChart } from '../TheatreChart';
import { shortDate, windowText } from '../text';

export function Home({ lost = false }: { lost?: boolean }) {
  const { games, buildVersion } = useServices();
  const subscribe = useCallback((listener: () => void) => games.subscribe(listener), [games]);
  const list = useLoaded(() => games.list(), String(useSource(subscribe)));

  return (
    <div class="home">
      <header class="home__head">
        <TheatreChart />
        <div class="home__title">
          <h1>A Call for North Africa</h1>
          <p>The desert war, 1940 to 1943. A play-by-mail wargame for 2 to 10 players.</p>
        </div>
      </header>
      <main class="home__body">
        {lost && <ErrorText text="This address is not a page of the app." />}
        <nav class="home__actions" aria-label="Start">
          <LinkButton href="#/new" icon="plus" tone="primary">
            New game
          </LinkButton>
          <LinkButton href="#/open" icon="mail">
            Open link or file
          </LinkButton>
        </nav>
        <Section title="Your games">
          {list.state === 'loading' && <p class="hint">The list loads.</p>}
          {list.state === 'failed' && <ErrorText text={list.error} />}
          {list.state === 'ready' &&
            (list.value.length === 0 ? (
              <p class="empty">
                This device holds no games. Start a new game, or open the invite that a player
                posted.
              </p>
            ) : (
              <ul class="games">
                {list.value.map((game) => (
                  <GameRow key={`${game.gameId}.${game.updatedAt}`} game={game} />
                ))}
              </ul>
            ))}
        </Section>
      </main>
      <footer class="home__foot">
        <a href="#/settings">Settings</a>
        <a href="#/credits">Credits</a>
        <a href="#/about">About</a>
        <span data-testid="build-version">{buildVersion}</span>
      </footer>
    </div>
  );
}

function GameRow({ game }: { game: GameSummary }) {
  const { games } = useServices();
  // The state of a game needs its message log. It loads after the list shows.
  const status = useLoaded(async () => {
    if (!game.supported) return `Rules version ${game.rulesVersion}. Open the build for it.`;
    const { model } = await games.open(game.gameId);
    const action = nextAction(model);
    const date = model.view ? `${shortDate(model.view.date)}, ${windowText(model)}. ` : '';
    return `${date}${action.text}`;
  }, `${game.gameId}.${game.updatedAt}`);
  const href = game.supported
    ? routeHash({ page: 'game', gameId: game.gameId, view: 'map' })
    : `${import.meta.env.BASE_URL}v/${game.rulesVersion}/`;
  return (
    <li>
      <a class="game-row" href={href}>
        <span class="game-row__name">{game.name}</span>
        <span class="game-row__state">
          {status.state === 'ready'
            ? status.value
            : status.state === 'failed'
              ? status.error
              : 'The game loads.'}
        </span>
        <Icon name="back" />
      </a>
    </li>
  );
}
