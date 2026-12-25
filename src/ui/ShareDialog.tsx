import { useState } from 'preact/hooks';
import { useAction, useServices } from './hooks';
import { Button, Dialog, ErrorText, Icon } from './parts';

export interface ShareRequest {
  readonly title: string;
  /** Says what the player does with the message. */
  readonly text: string;
  readonly message: Uint8Array;
  /** Name of the file, with no extension. */
  readonly fileName: string;
  /** The message left the app by one of the buttons. */
  readonly onPosted?: () => void;
}

/** Gives one message to the player: copy, share sheet or file. Design section 12.3. */
export function ShareDialog({ request, onClose }: { request: ShareRequest; onClose: () => void }) {
  const { sharing, settings } = useServices();
  const { message, fileName } = request;
  const [item] = useState(() => sharing.carrier(message));
  const [done, setDone] = useState<string | null>(null);
  const { error, run } = useAction();
  const canShare = sharing.canShare(item, message, fileName);
  const posted = (text: string): void => {
    setDone(text);
    request.onPosted?.();
  };
  const download = (): void => {
    sharing.downloadMessage(message, fileName);
    posted('The browser saved the file. Attach it to a message in your thread.');
  };

  return (
    <Dialog title={request.title} onClose={onClose}>
      <p>{request.text}</p>
      {item.kind === 'link' ? (
        <>
          <textarea
            class="link-text"
            readOnly
            rows={4}
            aria-label="Message link"
            data-testid="share-link"
            value={item.link}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
          <p class="hint">
            {item.length} characters. Your limit is {settings.value.linkBudget}.
          </p>
        </>
      ) : (
        <p class="message">
          <Icon name="file" />
          <span>
            This message is too long for a link: {item.length} characters, and your limit is{' '}
            {settings.value.linkBudget}. Post the file. It has the same content.
          </span>
        </p>
      )}
      <div class="actions">
        {item.kind === 'link' && (
          <Button
            tone="primary"
            icon="copy"
            onClick={() =>
              void run(async () => {
                try {
                  await sharing.copy(item.link);
                } catch {
                  throw new Error(
                    'The browser did not permit the copy. Select the link text and copy it.',
                  );
                }
                posted('The link is on the clipboard. Paste it in your thread.');
              })
            }
          >
            Copy link
          </Button>
        )}
        {canShare && (
          <Button
            icon="share"
            onClick={() =>
              void run(async () => {
                if (await sharing.share(item, message, fileName)) posted('The message is shared.');
              })
            }
          >
            Share
          </Button>
        )}
        <Button tone={item.kind === 'file' ? 'primary' : 'plain'} icon="file" onClick={download}>
          Save as file
        </Button>
      </div>
      <ErrorText text={error} />
      <div role="status">
        {done && (
          <p class="message message--good">
            <Icon name="check" />
            <span>{done}</span>
          </p>
        )}
      </div>
      <Button tone={done ? 'primary' : 'quiet'} onClick={onClose}>
        {done ? 'Done' : 'Close'}
      </Button>
    </Dialog>
  );
}
