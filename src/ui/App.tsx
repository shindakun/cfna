import { useCallback, useEffect, useState } from 'preact/hooks';
import { ServicesContext, errorText, useRoute, useServices, useSource } from './hooks';
import type { IntakeResult } from './model';
import { Button, Icon } from './parts';
import type { Services } from './services';
import { About, Credits } from './screens/About';
import { Game } from './screens/Game';
import { Home } from './screens/Home';
import { NewGame } from './screens/NewGame';
import { OpenMessage } from './screens/OpenMessage';
import { Settings } from './screens/Settings';

export function App({ services }: { services: Services }) {
  return (
    <ServicesContext.Provider value={services}>
      <Notices />
      <Screen />
    </ServicesContext.Provider>
  );
}

function Screen() {
  const { games, settings } = useServices();
  const [route, go] = useRoute();
  const [incoming, setIncoming] = useState<IntakeResult | 'busy' | null>(null);
  useSource(settings.subscribe);

  const { motion, textSize } = settings.value;
  useEffect(() => {
    document.documentElement.dataset['motion'] = motion;
    document.documentElement.style.fontSize = textSize === 100 ? '' : `${textSize}%`;
  }, [motion, textSize]);

  const fragment = route.page === 'message' ? route.fragment : null;
  const take = useCallback(
    async (link: string) => {
      setIncoming('busy');
      // The payload leaves the address bar, so a reload does not open the message again.
      go({ page: 'open' }, true);
      try {
        setIncoming(await games.openLink(link));
      } catch (error) {
        setIncoming({
          ok: false,
          title: 'The app could not file this message',
          detail: errorText(error),
          gameId: null,
          gameName: null,
          lines: [],
          otherBuild: null,
        });
      }
    },
    [games, go],
  );
  useEffect(() => {
    if (fragment !== null) void take(fragment);
    else if (route.page !== 'open') setIncoming(null);
  }, [fragment, route.page, take]);

  switch (route.page) {
    case 'home':
      return <Home />;
    case 'new':
      return <NewGame />;
    case 'message':
    case 'open':
      return <OpenMessage incoming={incoming} />;
    case 'settings':
      return <Settings />;
    case 'credits':
      return <Credits />;
    case 'about':
      return <About />;
    case 'game':
      return <Game key={route.gameId} gameId={route.gameId} view={route.view} />;
    case 'unknown':
      return <Home lost />;
  }
}

function Notices() {
  const { notices } = useServices();
  useSource(notices.subscribe);
  return (
    <div class="notices" role="status">
      {notices.list.map(({ id, text, action }) => (
        <div class="notice" key={id}>
          <Icon name="problem" />
          <p>{text}</p>
          {action && (
            <Button tone="primary" onClick={action.run}>
              {action.label}
            </Button>
          )}
          <Button
            tone="quiet"
            icon="close"
            label="Close this notice"
            onClick={() => {
              notices.dismiss(id);
            }}
          />
        </div>
      ))}
    </div>
  );
}
