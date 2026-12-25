// The contract between the map view (src/render) and the app (src/app, src/ui).
// The render layer implements MapView. The app layer calls it.
// This file holds types only. Change it only with the orchestrator's agreement.

/** Offset coordinates (odd-r) of a hex. Row 0 is the north edge. */
export interface HexRef {
  readonly col: number;
  readonly row: number;
}

/** How a unit relates to the player who looks at the map. Design section 13.5. */
export type UnitRelation = 'own-seat' | 'same-side' | 'enemy';

export type UnitKind =
  | 'infantry'
  | 'armour'
  | 'artillery'
  | 'anti-tank'
  | 'anti-air'
  | 'recon'
  | 'engineer'
  | 'supply'
  | 'headquarters'
  | 'air';

/** Size mark above the unit symbol. */
export type UnitEchelon =
  'battery' | 'company' | 'battalion' | 'regiment' | 'brigade' | 'division' | 'corps' | 'army';

/** One counter on the map. The app builds this list from the engine's side view. */
export interface UnitSprite {
  readonly id: number;
  readonly hex: HexRef;
  readonly kind: UnitKind;
  readonly echelon: UnitEchelon;
  /** Nation code for the counter colour, for example 'de', 'it', 'uk', 'us', 'fr'. */
  readonly nation: string;
  readonly relation: UnitRelation;
  /** Short text on the counter, for example '2 RTR'. */
  readonly label: string;
  /** Strength in percent, 0 to 100. The view draws it as a bar. */
  readonly strength: number;
  /** Id of the parent formation. The view groups counters by it at far zoom. */
  readonly formation: number;
  /** Short name of the parent formation, for example '7 Armd'. A far marker shows it. */
  readonly formationLabel?: string;
}

/** One step of a counter in a replay. */
export interface UnitMove {
  readonly id: number;
  readonly to: HexRef;
}

/** A short mark for an event of a replay. */
export type FlashKind = 'contact' | 'stop' | 'control';

/** The map data that the view draws. Bytes of theatre.bin and the parsed theatre.json. */
export interface MapSource {
  readonly bin: Uint8Array;
  readonly json: unknown;
}

export interface ViewState {
  /** Map centre in hex units (fractional column and row). */
  readonly centerCol: number;
  readonly centerRow: number;
  /** Screen pixels per hex width. */
  readonly pixelsPerHex: number;
}

export type OverlayKind = 'none' | 'control' | 'supply' | 'air-range' | 'weather';

/** A planned path, for example a move order, drawn over the map. */
export interface PathOverlay {
  readonly id: number;
  readonly hexes: readonly HexRef[];
  readonly style: 'move' | 'attack' | 'supply' | 'preview';
}

export interface PickResult {
  readonly hex: HexRef;
  /** Ids of the units in the hex, top of the stack first. */
  readonly units: readonly number[];
}

export interface MapViewEvents {
  /** Tap or left click. */
  onPick?(pick: PickResult): void;
  /** Long press or right click. Screen position is in CSS pixels. */
  onContext?(pick: PickResult, screenX: number, screenY: number): void;
  /** Pointer over a hex. Mouse only. Null when the pointer leaves the map. */
  onHover?(pick: PickResult | null): void;
  onViewChange?(view: ViewState): void;
  /**
   * The keyboard cursor is on a new hex. It also fires when the cursor appears: the canvas has the
   * focus and the player pressed an arrow key. The app speaks the hex.
   */
  onCursor?(hex: HexRef): void;
  /** The first frame with the map is on the canvas. It fires one time for each setMap call. */
  onReady?(): void;
}

export interface MapView {
  setMap(source: MapSource): void;
  setUnits(units: readonly UnitSprite[]): void;
  setSelection(unitIds: readonly number[], hex: HexRef | null): void;
  setPaths(paths: readonly PathOverlay[]): void;
  /** Hexes to tint, for example the hexes a unit can reach. */
  setHighlight(hexes: readonly HexRef[]): void;
  setOverlay(kind: OverlayKind, values?: Uint8Array): void;
  getView(): ViewState;
  setView(view: ViewState, animate?: boolean): void;
  /** Centres the map on a hex. */
  focus(hex: HexRef, animate?: boolean): void;
  /** Shows all these hexes, with a margin. An empty list changes nothing. */
  fitHexes?(hexes: readonly HexRef[], animate?: boolean): void;
  /** The canvas point of a hex centre in CSS pixels. Null when it is not on the screen. */
  hexToScreen(hex: HexRef): { readonly x: number; readonly y: number } | null;
  /**
   * Moves counters to new hexes with no new setUnits call. The view then holds the new positions.
   * The promise resolves at the end, or when the next moveUnits, setUnits or dispose call stops the
   * animation. With reduced motion, or with a duration of 0, the counters jump. The view ignores an
   * unknown id.
   */
  moveUnits?(moves: readonly UnitMove[], durationMs: number): Promise<void>;
  /** Shows a mark on a hex for about one second. */
  flash?(hex: HexRef, kind: FlashKind): void;
  /** Call when the canvas size changed. The view also watches its own size. */
  resize(): void;
  dispose(): void;
}

/**
 * The error of CreateMapView when the browser gives no WebGL context. `message` is plain text for
 * the player. The class is `MapViewError` in errors.ts, which does not load three.js.
 */
export interface MapViewFailure extends Error {
  readonly name: 'MapViewError';
  readonly code: 'webgl-unavailable';
}

/** Throws a MapViewFailure when the browser gives no WebGL context. */
export type CreateMapView = (canvas: HTMLCanvasElement, events: MapViewEvents) => MapView;
