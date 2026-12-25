import { nextAction } from '../nextAction';
import type { GameModel } from '../model';
import { Button, Icon } from '../parts';

/** The next step of the player: one large button, or the seats that the game waits for. */
export function NextStep(props: { model: GameModel; onAct: () => void; compact?: boolean }) {
  const action = nextAction(props.model);
  if (action.kind === 'wait') {
    return (
      <p class="next next--wait">
        <Icon name="waiting" />
        <span>{action.text}</span>
      </p>
    );
  }
  return (
    <div class="next">
      {!props.compact && <p>{action.text}</p>}
      <Button
        tone="primary"
        icon={action.kind === 'post' ? 'mail' : 'sealed'}
        aria-haspopup={action.kind === 'post' || !props.model.hotSeat ? 'dialog' : undefined}
        onClick={props.onAct}
      >
        {action.label}
      </Button>
    </div>
  );
}
