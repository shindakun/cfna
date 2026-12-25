import type { CalendarDate, Order, SideView } from '../engine/index';
import type {
  Kind,
  ReceiveStatus,
  SeatId,
  SessionStatus,
  Side,
  SignedMessage,
} from '../proto/index';

/** The data that the screens read. The app layer builds it. The UI does not import the app layer. */

export interface SeatPlan {
  readonly side: Side;
  readonly commander: boolean;
  /** Names of the commands of the seat, from the scenario. */
  readonly commands: readonly string[];
}

export interface ScenarioInfo {
  readonly id: string;
  readonly name: string;
  readonly start: CalendarDate;
  readonly days: number;
  readonly units: number;
  /** The names and the map are not real. */
  readonly invented: boolean;
  /** One list for each seat count that the scenario supports. */
  readonly seatLists: readonly (readonly SeatPlan[])[];
}

/** What one side sees, with the calendar in a form that the screens can show. */
export interface GameView {
  readonly side: SideView;
  /** The first day of the next window. */
  readonly date: CalendarDate;
  /** Count of days in the next window. */
  readonly windowDays: number;
  /** The first week is 1. */
  readonly week: number;
  readonly weeks: number;
  readonly over: boolean;
  readonly cols: number;
  readonly rows: number;
}

export interface SeatModel {
  readonly seat: SeatId;
  readonly plan: SeatPlan;
}

export interface JoinRequest {
  readonly id: string;
  readonly seat: SeatId;
  readonly name: string;
  readonly own: boolean;
  /** This key held a seat, or holds it now. False for a player who asks for a seat. */
  readonly used: boolean;
}

/** A proxy that a commander posted for an absent seat in this window. */
export interface ProxyProposal {
  readonly id: string;
  readonly target: SeatId;
  readonly mode: 'orders' | 'standing' | 'withheld';
  readonly author: SeatId;
  /** The seat that must agree, or null when nobody must agree. */
  readonly consentFrom: SeatId | null;
  readonly agreed: boolean;
}

/** A new player for a seat. */
export interface ReseatProposal {
  readonly id: string;
  readonly target: SeatId;
  readonly name: string;
  readonly fromWindow: number;
  /** 15 is the host. */
  readonly author: number;
  /** Seats that did not agree yet. */
  readonly missing: readonly SeatId[];
}

/** One line of the message history. */
export interface MessageLine {
  readonly id: string;
  readonly kind: Kind;
  /** 15 is the host. */
  readonly sender: number;
  readonly window: number;
  readonly own: boolean;
}

export interface GameSummary {
  readonly gameId: string;
  readonly name: string;
  readonly rulesVersion: number;
  /** False when a different build must open the game. */
  readonly supported: boolean;
  readonly updatedAt: number;
}

/** One moment of one game. The app makes a new object after each change. */
export interface GameModel {
  readonly gameId: string;
  readonly name: string;
  readonly scenarioName: string;
  readonly proxyWaitHours: number;
  readonly soleSideStanding: boolean;
  readonly battleWeek: boolean;
  readonly status: SessionStatus;
  readonly seats: readonly SeatModel[];
  readonly isHost: boolean;
  /** This device holds all seats. No message must go out. */
  readonly hotSeat: boolean;
  readonly ownSeats: readonly SeatId[];
  /** The seat that the player looks through. Null for a device with no seat. */
  readonly activeSeat: SeatId | null;
  readonly joins: readonly JoinRequest[];
  readonly proxies: readonly ProxyProposal[];
  readonly reseats: readonly ReseatProposal[];
  /** Hash of the position, in hex. All players must have the same one. */
  readonly position: string;
  /** What counted in each closed window, by seat: `own`, `proxy` or `standing`. */
  readonly counted: readonly (readonly string[])[];
  /** A window closed, and the player of the active seat did not look at the result. */
  readonly unseenResult: boolean;
  readonly view: GameView | null;
  /** Own messages that the player did not post yet. */
  readonly outbox: readonly SignedMessage[];
  readonly messages: readonly MessageLine[];
  /** The draft orders of the own seats that did not seal yet. They stay on this device. */
  readonly drafts: ReadonlyMap<SeatId, readonly Order[]>;
  /** The sealed orders of the own seats in this window. */
  readonly sealed: ReadonlyMap<SeatId, readonly Order[]>;
}

/** The result of one message that the player opened. */
export interface IntakeLine {
  readonly text: string;
  readonly status: ReceiveStatus;
  /** The plain explanation of a rejected or waiting message. */
  readonly explanation: string | null;
}

export interface IntakeResult {
  readonly ok: boolean;
  /** For example "Sealed orders from seat 2 for window 1". */
  readonly title: string;
  readonly detail: string;
  readonly gameId: string | null;
  readonly gameName: string | null;
  readonly lines: readonly IntakeLine[];
  /** The build for a different rules version, or null. */
  readonly otherBuild: string | null;
}

export type { CalendarDate, SeatId, SessionStatus, Side };
