import type { MessageOf, SignedKind, SignedMessage } from './messages';

export type Entry<K extends SignedKind> = SignedMessage & { readonly message: MessageOf<K> };

export function isKind<K extends SignedKind>(entry: SignedMessage, kind: K): entry is Entry<K> {
  return entry.message.kind === kind;
}

/** The messages of one game, with an index by kind and window. */
export class MessagePool {
  private readonly byId = new Map<string, SignedMessage>();
  private readonly evidenceIds = new Set<string>();
  private readonly index = new Map<SignedKind, Map<number, SignedMessage[]>>();

  get evidenceCount(): number {
    return this.evidenceIds.size;
  }

  /** `evidence` marks a message that breaks a rule. The pool keeps it and exports it. */
  add(entry: SignedMessage, evidence = false): void {
    if (evidence) this.evidenceIds.add(entry.id);
    if (this.byId.has(entry.id)) return;
    this.byId.set(entry.id, entry);
    const { kind, window } = entry.message;
    const windows = this.index.get(kind) ?? new Map<number, SignedMessage[]>();
    this.index.set(kind, windows);
    const list = windows.get(window) ?? [];
    windows.set(window, list);
    list.push(entry);
  }

  get(id: string): SignedMessage | undefined {
    return this.byId.get(id);
  }

  all(): SignedMessage[] {
    return [...this.byId.values()];
  }

  /** Messages of one kind from one sender in one window. */
  from<K extends SignedKind>(kind: K, window: number, sender: number): Entry<K>[] {
    return this.of(kind, window).filter((entry) => entry.message.sender === sender);
  }

  /** Messages of one kind, in order of arrival inside each window. */
  of<K extends SignedKind>(kind: K, window?: number): Entry<K>[] {
    const windows = this.index.get(kind);
    if (windows === undefined) return [];
    const found = window === undefined ? [...windows.values()].flat() : (windows.get(window) ?? []);
    return found.filter((entry): entry is Entry<K> => isKind(entry, kind));
  }
}
