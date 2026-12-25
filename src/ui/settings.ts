import { DEFAULT_LINK_BUDGET } from '../proto/envelope';

/** Settings of this device. No message carries them. */
export interface Settings {
  /** The longest link in characters. A longer message becomes a file. */
  readonly linkBudget: number;
  /** `system` follows the setting of the operating system. */
  readonly motion: 'system' | 'reduced';
  /** Percent of the normal text size. */
  readonly textSize: 100 | 115 | 130 | 150;
}

export const DEFAULT_SETTINGS: Settings = {
  linkBudget: DEFAULT_LINK_BUDGET,
  motion: 'system',
  textSize: 100,
};

/** docs/rules/12-mail.md section 2 gives the evidence for each number. */
export const LINK_BUDGETS: readonly { readonly value: number; readonly label: string }[] = [
  { value: DEFAULT_LINK_BUDGET, label: '1,900: Discord, Signal, old Outlook' },
  { value: 4000, label: '4,000: Slack, Discord Nitro' },
  { value: 8000, label: '8,000: new Outlook versions' },
];

export const TEXT_SIZES: readonly Settings['textSize'][] = [100, 115, 130, 150];

/** Reads stored settings. A wrong value gives the default. */
export function readSettings(text: string | null): Settings {
  let stored: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const value: unknown = JSON.parse(text ?? '{}');
    if (typeof value === 'object' && value !== null) stored = value;
  } catch {
    // Damaged text gives the defaults.
  }
  return {
    linkBudget:
      LINK_BUDGETS.find(({ value }) => value === stored.linkBudget)?.value ??
      DEFAULT_SETTINGS.linkBudget,
    motion: stored.motion === 'reduced' ? 'reduced' : 'system',
    textSize: TEXT_SIZES.find((size) => size === stored.textSize) ?? DEFAULT_SETTINGS.textSize,
  };
}
