import { useEffect } from 'preact/hooks';
import { go, useLoaded, useModel, useServices } from '../hooks';
import { ErrorText, LinkButton, Page } from '../parts';
import type { GamePage } from '../routes';
import type { GameHandle } from '../services';
import { GameScreen } from '../game/GameScreen';
import { Lobby } from './Lobby';

/** Opens a game. The lobby shows until the roster starts the game. */
export function Game({ gameId, view }: { gameId: string; view: GamePage }) {
  const { games } = useServices();
  const game = useLoaded(() => games.open(gameId), gameId);
  if (game.state === 'ready') return <Loaded game={game.value} view={view} />;
  return (
    <Page title="Game">
      {game.state === 'loading' ? (
        <p role="status">The game loads.</p>
      ) : (
        <>
          <ErrorText text={game.error} />
          <LinkButton href="#/">Go to your games</LinkButton>
        </>
      )}
    </Page>
  );
}

function Loaded({ game, view }: { game: GameHandle; view: GamePage }) {
  const model = useModel(game);
  const inLobby = model.status.phase === 'lobby';
  useEffect(() => {
    if (inLobby && view === 'mail') go({ page: 'game', gameId: game.gameId, view: 'map' });
  }, [inLobby, view, game]);
  return inLobby ? (
    <Lobby game={game} model={model} />
  ) : (
    <GameScreen game={game} model={model} view={view} />
  );
}
