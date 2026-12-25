import type { SeatId } from '../proto/index';
import type { MapSource, MapView, MapViewEvents, UnitSprite } from '../render/api';
import type { GameModel, GameSummary, IntakeResult, ScenarioInfo } from './model';
import type { Settings } from './settings';

/** What the UI needs from the app layer. `src/app/services.ts` supplies it. */

export interface NewGame {
  readonly name: string;
  readonly scenario: ScenarioInfo;
  readonly seatCount: number;
  readonly hotSeat: boolean;
  readonly hostName: string;
  readonly hostSeat: SeatId;
  readonly proxyWaitHours: number;
  readonly soleSideStanding: boolean;
  readonly battleWeek: boolean;
}

export type Unsubscribe = () => void;

/** One open game. Each action saves the game before its promise resolves. */
export interface GameHandle {
  readonly gameId: string;
  readonly model: GameModel;
  subscribe(listener: () => void): Unsubscribe;
  /** Selects the own seat that the screens show and that the next orders come from. */
  setActiveSeat(seat: SeatId): Promise<void>;
  join(seat: SeatId, name: string): Promise<void>;
  /** The host starts the game. `choices` gives a JOIN id for a seat with two requests. */
  postRoster(choices: ReadonlyMap<SeatId, string>): Promise<void>;
  /** Seals the orders of a seat. M2 has no order screen, so the caller gives empty bytes. */
  commit(seat: SeatId, orders: Uint8Array): Promise<void>;
  /** Marks own messages as posted. The mark stays on this device. */
  markPosted(ids: readonly string[]): void;
  /** The invite with the requests that this device holds. */
  inviteMessage(): Uint8Array;
  /** All own messages that wait for the player, as one message or one bundle. */
  outboxMessage(): Uint8Array;
  bundle(fromWindow?: number): Uint8Array;
  message(id: string): Uint8Array | null;
  /** Counters for the map, from the side view of the active seat. */
  sprites(): readonly UnitSprite[];
  mapSource(): Promise<MapSource>;
}

export interface GamesService {
  list(): Promise<readonly GameSummary[]>;
  /** Calls the listener when a game on this device changes, in this tab or in another tab. */
  subscribe(listener: () => void): Unsubscribe;
  open(gameId: string): Promise<GameHandle>;
  create(options: NewGame): Promise<string>;
  /** Reads a link, a fragment, or a bare payload. */
  openLink(text: string): Promise<IntakeResult>;
  /** Reads a `.cfna` message file or a save file. */
  openFile(file: Uint8Array, replace: boolean): Promise<FileResult>;
  exportSave(gameId: string): Promise<Uint8Array>;
  delete(gameId: string): Promise<void>;
}

export type FileResult =
  | { readonly kind: 'message'; readonly result: IntakeResult }
  | { readonly kind: 'save'; readonly gameId: string; readonly name: string }
  /** The device holds the game. The player must confirm the import. */
  | { readonly kind: 'exists'; readonly gameId: string };

export type ShareItem =
  | { readonly kind: 'link'; readonly link: string; readonly length: number }
  | { readonly kind: 'file'; readonly length: number };

export interface SharingService {
  /** A link inside the budget, or a file. */
  carrier(message: Uint8Array): ShareItem;
  /** False when the browser cannot share this item. */
  canShare(item: ShareItem, message: Uint8Array, name: string): boolean;
  /** Returns false when the player closed the share sheet. */
  share(item: ShareItem, message: Uint8Array, name: string): Promise<boolean>;
  copy(text: string): Promise<void>;
  /** Downloads a message as a `.cfna` file. */
  downloadMessage(message: Uint8Array, name: string): void;
  downloadSave(save: Uint8Array, name: string): void;
}

export interface NoticeService {
  readonly list: readonly Notice[];
  readonly subscribe: (listener: () => void) => Unsubscribe;
  dismiss(id: string): void;
}

export interface Notice {
  readonly id: string;
  readonly text: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

export interface SettingsService {
  readonly value: Settings;
  readonly subscribe: (listener: () => void) => Unsubscribe;
  change(settings: Partial<Settings>): void;
}

export interface MapService {
  /** Loads the map view code, then starts it on the canvas. */
  mount(canvas: HTMLCanvasElement, events: MapViewEvents): Promise<MapView>;
  /** The theatre map file. The home screen draws it as a small chart. */
  theatre(): Promise<Uint8Array>;
}

export interface Services {
  readonly buildVersion: string;
  readonly rulesVersion: number;
  scenarios(): Promise<readonly ScenarioInfo[]>;
  readonly games: GamesService;
  readonly sharing: SharingService;
  readonly settings: SettingsService;
  readonly notices: NoticeService;
  readonly map: MapService;
}
