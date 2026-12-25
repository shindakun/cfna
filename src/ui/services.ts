import type { Order, SideView } from '../engine/index';
import type { SeatId } from '../proto/index';
import type { MapSource, MapView, MapViewEvents, UnitSprite } from '../render/api';
import type { GameModel, GameSummary, IntakeResult, ScenarioInfo } from './model';
import type { Planner } from './planning';
import type { Ending, ReplayData } from './replay';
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
  /** Saves the draft orders of a seat on this device. It writes them before it returns. */
  setDraft(seat: SeatId, orders: readonly Order[]): void;
  /** Seals the draft of an own seat and makes the COMMIT. */
  seal(seat: SeatId): Promise<void>;
  /**
   * Proposes orders for an absent seat: the draft of that seat, or its standing orders.
   * `alsoAbsent` names other seats that sent nothing.
   */
  proposeProxy(
    target: SeatId,
    use: 'draft' | 'standing',
    alsoAbsent: readonly SeatId[],
  ): Promise<void>;
  /** Agrees to a proxy or to a new player with each own seat that has the authority. */
  consent(id: string): Promise<void>;
  /** Proposes the player of a seat request as the new holder of that seat. */
  proposeReseat(joinId: string): Promise<void>;
  /** Paths and checks from the rules engine for the position of the open window. */
  readonly planner: Planner;
  /** The player of the active seat looked at the result of the last window. */
  markSeen(): void;
  /** What the side of the active seat saw in a closed window. */
  replay(window: number): Promise<ReplayData>;
  /** The result of the scenario. Null while days are left. */
  ending(): Promise<Ending | null>;
  /** Marks own messages as posted. The mark stays on this device. */
  markPosted(ids: readonly string[]): void;
  /** The invite with the requests that this device holds. */
  inviteMessage(): Uint8Array;
  /** All own messages that wait for the player, as one message or one bundle. */
  outboxMessage(): Uint8Array;
  bundle(fromWindow?: number): Uint8Array;
  message(id: string): Uint8Array | null;
  /**
   * Counters for the map, from the side view of the active seat. The replay gives the view of an
   * earlier moment.
   */
  sprites(side?: SideView): readonly UnitSprite[];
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
