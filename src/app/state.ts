import type { Notice, NoticeService, SettingsService, Unsubscribe } from '../ui/services';
import { readSettings } from '../ui/settings';
import type { Settings } from '../ui/settings';

/** Small services that hold one value and tell the screens when it changes. */

class Emitter {
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  protected emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** Local storage can be off. The app then keeps the values in memory. */
export function safeStorage(open: () => Storage): GameNotes {
  const memory = new Map<string, string>();
  const attempt = <T>(use: (storage: Storage) => T, otherwise: () => T): T => {
    try {
      return use(open());
    } catch {
      return otherwise();
    }
  };
  return {
    getItem: (key) =>
      memory.get(key) ??
      attempt(
        (storage) => storage.getItem(key),
        () => null,
      ),
    setItem(key, value) {
      memory.delete(key);
      attempt(
        (storage) => {
          storage.setItem(key, value);
        },
        () => void memory.set(key, value),
      );
    },
    removeItem(key) {
      memory.delete(key);
      attempt(
        (storage) => {
          storage.removeItem(key);
        },
        () => undefined,
      );
    },
  };
}

export type GameNotes = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const SETTINGS_KEY = 'cfna.settings';

export class SettingsStore extends Emitter implements SettingsService {
  value: Settings;
  private readonly storage: GameNotes;

  constructor(storage: GameNotes) {
    super();
    this.storage = storage;
    this.value = readSettings(storage.getItem(SETTINGS_KEY));
  }

  readonly change = (settings: Partial<Settings>): void => {
    this.value = { ...this.value, ...settings };
    this.storage.setItem(SETTINGS_KEY, JSON.stringify(this.value));
    this.emit();
  };
}

export class Notices extends Emitter implements NoticeService {
  list: readonly Notice[] = [];

  /** A new notice replaces the notice with the same id. */
  readonly add = (notice: Notice): void => {
    this.list = [...this.list.filter((item) => item.id !== notice.id), notice];
    this.emit();
  };

  readonly dismiss = (id: string): void => {
    this.list = this.list.filter((item) => item.id !== id);
    this.emit();
  };
}
