import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef } from 'preact/hooks';

/** Small parts that all screens use. All icons are drawn for this project. */

const ICONS = {
  back: 'M15 5 8 12l7 7',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5 10 17.5 19 7',
  sealed: 'M4 6.5h16v11H4zM4 6.5l8 6.5 8-6.5M12 13v4.5',
  opened: 'M4 10l8-6 8 6v9H4zM4 10l8 5.5L20 10',
  waiting: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 7.5V12l3 2',
  problem: 'M12 4 21 19.5H3zM12 10v4.5M12 17v.2',
  copy: 'M9 9h10v11H9zM15 9V4H5v11h4',
  share: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7',
  file: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4M12 11v6M9.5 14.5 12 17l2.5-2.5',
  open: 'M4 19V6h6l2 2.5h8V19z',
  plus: 'M12 5v14M5 12h14',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  tree: 'M9 4h6v4H9zM3 16h6v4H3zM15 16h6v4h-6zM12 8v4M6 16v-4h12v4',
  mail: 'M3.5 6h17v12h-17zM3.5 6.5 12 13l8.5-6.5',
  panel: 'M3.5 5h17v14h-17zM14.5 5v14',
  undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10H9',
  trash: 'M5 7h14M9 7V4.5h6V7M7 7l1 12.5h8L17 7M10.5 10.5v6M13.5 10.5v6',
  move: 'M4 18c4 0 3-7 7-7h7M14.5 7.5 18 11l-3.5 3.5M4 18v.2',
  flag: 'M6 21V4M6 5h11l-2.5 4L17 13H6',
  play: 'M7 5l12 7-12 7z',
  pause: 'M8 5v14M16 5v14',
  next: 'M9 5l7 7-7 7',
  end: 'M6 5l8 7-8 7zM18 5v14',
  stack: 'M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4',
  person: 'M12 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M5 20c0-4 3-6 7-6s7 2 7 6',
  star: 'M12 4.5l2.2 4.9 5.3.5-4 3.6 1.2 5.2L12 16l-4.7 2.7 1.2-5.2-4-3.6 5.3-.5z',
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

type ButtonProps = Omit<JSX.IntrinsicElements['button'], 'icon'> & {
  tone?: 'primary' | 'plain' | 'quiet' | 'danger';
  icon?: IconName;
  /** Shows the icon only. The label goes to screen readers. */
  label?: string;
  children?: ComponentChildren;
};

export function Button({ tone = 'plain', icon, label, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      class={`button button--${tone}${label ? ' button--icon' : ''}`}
      {...(label ? { 'aria-label': label, title: label } : {})}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function LinkButton(props: {
  href: string;
  icon?: IconName;
  tone?: 'primary' | 'plain' | 'quiet';
  children: ComponentChildren;
}) {
  return (
    <a class={`button button--${props.tone ?? 'plain'}`} href={props.href}>
      {props.icon && <Icon name={props.icon} />}
      {props.children}
    </a>
  );
}

/** The frame of each screen that is not the map. */
export function Page(props: { title: string; children: ComponentChildren; back?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${props.title} - A Call for North Africa`;
    // A new screen starts at its heading, for the keyboard and for screen readers.
    heading.current?.focus({ preventScroll: true });
  }, [props.title]);
  return (
    <div class="page">
      <header class="page__bar">
        <a class="button button--quiet button--icon" href={props.back ?? '#/'} aria-label="Back">
          <Icon name="back" />
        </a>
        <h1 ref={heading} tabIndex={-1}>
          {props.title}
        </h1>
      </header>
      <main class="page__body">{props.children}</main>
    </div>
  );
}

export function Section(props: { title: string; children: ComponentChildren }) {
  const id = useId();
  return (
    <section class="section" aria-labelledby={id}>
      <h2 id={id}>{props.title}</h2>
      {props.children}
    </section>
  );
}

/** A label, a control and a hint. The child gets the ids from the function argument. */
export function Field(props: {
  label: string;
  hint?: string;
  error?: string | null;
  children: (ids: { id: string; 'aria-describedby': string | undefined }) => ComponentChildren;
}) {
  const id = useId();
  const about = props.hint || props.error ? `${id}-hint` : undefined;
  return (
    <div class="field">
      <label for={id}>{props.label}</label>
      {props.children({ id, 'aria-describedby': about })}
      {about && (
        <p class={props.error ? 'hint hint--error' : 'hint'} id={about}>
          {props.error ?? props.hint}
        </p>
      )}
    </div>
  );
}

export function Check(props: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div class="check">
      <input
        type="checkbox"
        id={id}
        checked={props.checked}
        aria-describedby={props.hint ? `${id}-hint` : undefined}
        onChange={(event) => {
          props.onChange(event.currentTarget.checked);
        }}
      />
      <label for={id}>{props.label}</label>
      {props.hint && (
        <p class="hint" id={`${id}-hint`}>
          {props.hint}
        </p>
      )}
    </div>
  );
}

/** A problem that the player must read. */
export function ErrorText({ text }: { text: string | null }) {
  return (
    <div role="alert">
      {text && (
        <p class="message message--bad">
          <Icon name="problem" />
          <span>{text}</span>
        </p>
      )}
    </div>
  );
}

/**
 * A modal dialog. The browser keeps the focus inside, closes it with Escape and makes the page
 * behind it inactive. The code gives the focus back to the control that opened it.
 */
export function Dialog(props: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  /** The dialog fills the screen and only its own buttons close it. */
  curtain?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      class={props.curtain ? 'dialog dialog--curtain' : 'dialog'}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!props.curtain) props.onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop has the dialog as its target.
        if (event.target === dialog.current && !props.curtain) props.onClose();
      }}
    >
      <div class="dialog__body">
        <header class="dialog__bar">
          <h2 id={id}>{props.title}</h2>
          {!props.curtain && (
            <Button tone="quiet" icon="close" label="Close" onClick={props.onClose} />
          )}
        </header>
        {props.children}
      </div>
    </dialog>
  );
}

export interface TabItem<T extends string> {
  readonly id: T;
  readonly label: string;
  /** A short mark after the label, for example a count. */
  readonly mark?: string;
}

/** Tabs with arrow keys. The panel has the id `<name>-panel`. */
export function Tabs<T extends string>(props: {
  name: string;
  label: string;
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { items, value, onChange, name } = props;
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent): void => {
    const at = items.findIndex((item) => item.id === value);
    const last = items.length - 1;
    const next = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(items[next]!.id);
    list.current?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus();
  };
  return (
    <div class="tabs" role="tablist" aria-label={props.label} ref={list} onKeyDown={move}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          class="tab"
          id={`${name}-tab-${item.id}`}
          aria-selected={item.id === value}
          aria-controls={`${name}-panel`}
          tabIndex={item.id === value ? 0 : -1}
          onClick={() => {
            onChange(item.id);
          }}
        >
          {item.label}
          {item.mark && <span class="tab__mark">{item.mark}</span>}
        </button>
      ))}
    </div>
  );
}
