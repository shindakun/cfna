import type { IntakeResult } from '../model';
import { MessageBox } from '../MessageBox';
import { Page, Section } from '../parts';

/** Shows what a mail link holds. It also has the box for a link or a file. */
export function OpenMessage({ incoming }: { incoming: IntakeResult | 'busy' | null }) {
  return (
    <Page title="Open a message">
      {incoming === 'busy' ? (
        <p role="status">The app reads the message.</p>
      ) : (
        <Section title={incoming ? 'Result' : 'Link or file'}>
          <MessageBox key={incoming ? 'result' : 'empty'} initial={incoming} />
        </Section>
      )}
      <p class="hint">
        A phone can open a link in the browser of the chat app. That browser does not hold your
        games. If a game is missing here, copy the link. Paste it in the browser that you play in.
      </p>
    </Page>
  );
}
