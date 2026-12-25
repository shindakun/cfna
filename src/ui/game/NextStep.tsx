import { nextAction } from '../nextAction';
import type { NextAction } from '../nextAction';
import type { GameModel } from '../model';
import { Button, Icon } from '../parts';
import type { IconName } from '../parts';

const ICONS: Record<Exclude<NextAction['kind'], 'wait'>, IconName> = {
  post: 'mail',
  seal: 'sealed',
  turn: 'person',
  agree: 'mail',
  end: 'star',
};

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
        icon={ICONS[action.kind]}
        aria-haspopup={action.kind === 'agree' ? undefined : 'dialog'}
        onClick={props.onAct}
      >
        {action.label}
      </Button>
    </div>
  );
}
