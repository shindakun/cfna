/** The map view: it joins the layers, the camera and the input. */
import {
  BufferGeometry,
  Mesh,
  OrthographicCamera,
  Scene,
  type ShaderMaterial,
  WebGLRenderer,
} from 'three';
import { type GridSize, decodeMap, inBounds } from '../engine/index';
import type {
  FlashKind,
  HexRef,
  MapSource,
  MapView,
  MapViewEvents,
  OverlayKind,
  PathOverlay,
  PickResult,
  UnitMove,
  UnitSprite,
  ViewState,
} from './api';
import {
  type CameraState,
  type Viewport,
  clampCamera,
  fromViewState,
  moveCamera,
  sameCamera,
  screenToWorld,
  toViewState,
  worldToScreen,
  zoomLimits,
} from './camera';
import { type CounterSprite, markerLeaders, stepPixels, zoomStep } from './counterLayout';
import { MapViewError } from './errors';
import {
  type Bounds,
  type Point,
  clamp,
  hexToWorld,
  mapBounds,
  worldToGridHex,
  worldToOffset,
} from './geometry';
import { attachInput } from './input';
import { LabelLayer, createLabelMaterial } from './labels';
import { createLineMaterial, createMapLines } from './mapLines';
import { FlashLayer, LeaderLayer } from './marks';
import { TABLE } from './palette';
import { PathLayer, buildCursor, buildPaths, buildRing, cursorScale } from './paths';
import { readPlaces } from './places';
import { createQuad } from './quad';
import { TerrainLayer, createTerrainMaterial } from './terrain';
import { LayerOrder, createSharedUniforms } from './uniforms';
import { UnitLayer } from './units';

const MAX_PIXEL_RATIO = 2;
const MOVE_MS = 320;
/** Time constant of the glide after a drag. */
const GLIDE_MS = 325;
const GLIDE_STOP = 0.02;
/** A move of counters ends this long after its duration, also with no frame. */
const MOVE_GRACE_MS = 500;
const DOUBLE_TAP_ZOOM = 2;
const KEY_ZOOM = 1.4;
const KEY_PAN_PX = 120;
/** The first view shows the whole theatre only when the hexes are at least this large. */
const FIRST_PX_MIN = 5;
/** Else it shows the units, with a zoom up to this. */
const FIRST_PX_MAX = 20;
/** The cursor stays this far from the edge of the canvas, in CSS pixels. */
const CURSOR_MARGIN_PX = 64;
/** The margin and the nearest zoom of fitHexes. */
const FIT_MARGIN_PX = 48;
const FIT_PX_MAX = 72;

interface Motion {
  /** Returns the camera at a time after the start, or null at the end. */
  at(elapsed: number): { camera: CameraState; done: boolean };
  start: number | null;
}

/** A running move of counters. */
interface UnitMotion {
  readonly duration: number;
  start: number | null;
  readonly finish: () => void;
  /** Ends the move when the browser draws no frames, for example in a hidden tab. */
  readonly timer: number;
}

interface MapLayers {
  readonly grid: GridSize;
  readonly bounds: Bounds;
  readonly terrain: TerrainLayer;
  readonly lines: Mesh<BufferGeometry>;
  readonly labels: LabelLayer;
}

export interface RenderStats {
  readonly frames: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly textureBytes: number;
  readonly bufferBytes: number;
  readonly level: string;
  readonly counters: number;
  readonly captions: number;
  readonly leaders: number;
  readonly flashes: number;
  readonly programs: number;
}

/** The class has a few more methods than MapView. Only the lab page and the tests use them. */
export class ThreeMapView implements MapView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly glCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private readonly shared = createSharedUniforms();
  private readonly units: UnitLayer;
  private readonly paths: PathLayer;
  private readonly ring: PathLayer;
  private readonly cursorRing: PathLayer;
  private readonly leaders: LeaderLayer;
  private readonly flashes: FlashLayer;
  /** Materials with the shaders of the map layers. They start the compiler before the map comes. */
  private readonly warm: ShaderMaterial[];
  private readonly observer: ResizeObserver;
  private readonly stopInput: () => void;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private layers: MapLayers | null = null;
  private overlay: { kind: OverlayKind; values?: Uint8Array } = { kind: 'none' };
  private highlight: readonly HexRef[] = [];
  private viewport: Viewport = { width: 1, height: 1 };
  private camera: CameraState = { x: 0, y: 0, pixelsPerHex: 32 };
  /** The app or the player chose a view. Before that the view chooses. */
  private viewIsSet = false;
  /** The shaders are ready. Before that a frame would stop the page. */
  private compiled = false;
  private readyIsDue = false;
  private readyFrame = 0;
  private disposed = false;
  private cursor: HexRef | null = null;
  private cursorShows = false;
  private cursorDrawn = '';
  private selectedHex: HexRef | null = null;
  private unitMotion: UnitMotion | null = null;
  private labelStep = 0;
  private leaderCount = 0;
  private reported: CameraState | null = null;
  private motion: Motion | null = null;
  private frame = 0;
  private frames = 0;
  private hovering = false;
  /** The label geometry is new and does not know the counters. */
  private labelsAreNew = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: MapViewEvents,
  ) {
    // The shaders smooth all edges, so the view needs no multisampling and no depth buffer.
    try {
      this.renderer = new WebGLRenderer({
        canvas,
        antialias: false,
        depth: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      throw new MapViewError(error);
    }
    this.renderer.setClearColor(TABLE);
    this.glCamera.position.z = 5;
    this.units = new UnitLayer(this.shared);
    this.paths = new PathLayer(this.shared);
    this.ring = new PathLayer(this.shared, LayerOrder.Rings);
    this.cursorRing = new PathLayer(this.shared, LayerOrder.Cursor);
    this.leaders = new LeaderLayer(this.shared);
    this.flashes = new FlashLayer(this.shared);
    this.scene.add(
      this.units.mesh,
      this.units.captionLayer.mesh,
      this.paths.mesh,
      this.ring.mesh,
      this.cursorRing.mesh,
      this.leaders.mesh,
      this.flashes.mesh,
    );
    this.warm = [
      createTerrainMaterial(this.shared),
      createLineMaterial(this.shared),
      createLabelMaterial(this.shared),
    ];
    this.compile();

    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    canvas.style.setProperty('-webkit-user-select', 'none');
    canvas.style.setProperty('-webkit-touch-callout', 'none');
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;

    this.stopInput = attachInput(canvas, {
      onPress: () => {
        this.motion = null;
        this.hideCursor();
      },
      onDragStart: () => this.leave(),
      onMove: (from, to, factor) => this.move(from, to, factor),
      onFling: (speed) => this.glide(speed),
      onTap: (at) => {
        const pick = this.pick(at, true);
        if (!pick) return;
        // The next arrow key starts here.
        this.cursor = pick.hex;
        events.onPick?.(pick);
      },
      onDoubleTap: (at) => this.zoomBy(at, DOUBLE_TAP_ZOOM),
      onLongPress: (at) => this.context(at),
      onContextMenu: (at) => this.context(at),
      onWheelZoom: (at, factor) => {
        this.motion = null;
        this.move(at, at, factor);
      },
      onHover: (at) => {
        const pick = at && this.pick(at, false);
        if (!pick) this.leave();
        else {
          this.hovering = true;
          events.onHover?.(pick);
        }
      },
      onKeyPan: (x, y) => this.keyPan(x, y),
      onKeyCursor: (x, y) => this.moveCursor(x, y),
      onKeyZoom: (direction) => {
        const at = this.cursorShows && this.cursor ? this.hexToScreen(this.cursor) : null;
        this.zoomBy(at ?? this.middle(), direction > 0 ? KEY_ZOOM : 1 / KEY_ZOOM);
      },
      onKeyPick: () => {
        const hex = this.keyHex();
        if (hex) events.onPick?.({ hex, units: this.unitsAt(hex) });
      },
      onKeyContext: () => {
        const hex = this.keyHex();
        const at = hex && this.hexToScreen(hex);
        if (!at) return;
        const box = canvas.getBoundingClientRect();
        const pick = { hex, units: this.unitsAt(hex) };
        events.onContext?.(pick, at.x + box.left, at.y + box.top);
      },
      onBlur: () => this.hideCursor(),
    });
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  setMap(source: MapSource): void {
    const map = decodeMap(source.bin);
    this.disposeLayers();
    const places = readPlaces(source.json);
    const canalEnds = ['port-said', 'suez'].flatMap((id) => {
      const place = places.find((p) => p.id === id);
      return place ? [hexToWorld(place.hex)] : [];
    });
    const bounds = mapBounds(map);
    const layers = {
      grid: { cols: map.cols, rows: map.rows },
      bounds,
      terrain: new TerrainLayer(map, this.shared),
      lines: createMapLines(map, canalEnds, this.shared),
      labels: new LabelLayer(map, source.json, this.shared),
    };
    this.layers = layers;
    this.scene.add(layers.terrain.mesh, layers.lines, layers.labels.symbols, layers.labels.names);
    layers.labels.setPixelRatio(this.shared.uDpr.value);
    this.labelsAreNew = true;
    layers.terrain.setOverlay(this.overlay.kind, this.overlay.values);
    layers.terrain.setHighlight(this.highlight);

    this.places = places.map((place) => hexToWorld(place.hex));
    if (this.cursor && !inBounds(layers.grid, this.cursor)) this.cursor = null;
    if (!this.viewIsSet) this.setCamera(this.firstCamera());
    this.setCamera(this.camera);
    this.readyIsDue = true;
    this.invalidate();
  }

  setUnits(units: readonly UnitSprite[]): void {
    this.stopUnitMotion();
    this.units.setUnits(units);
    if (!this.viewIsSet) this.setCamera(this.firstCamera());
    this.invalidate();
  }

  moveUnits(moves: readonly UnitMove[], durationMs: number): Promise<void> {
    this.stopUnitMotion();
    if (this.disposed || !this.units.startMove(moves)) return Promise.resolve();
    this.invalidate();
    if (this.reducedMotion.matches || !(durationMs > 0)) {
      this.units.endMove();
      return Promise.resolve();
    }
    this.shared.uMove.value = 1;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => this.stopUnitMotion(), durationMs + MOVE_GRACE_MS);
      this.unitMotion = { duration: durationMs, start: null, finish: resolve, timer };
    });
  }

  flash(hex: HexRef, kind: FlashKind): void {
    if (this.disposed) return;
    this.flashes.add(hex, kind, performance.now());
    this.invalidate();
  }

  setSelection(unitIds: readonly number[], hex: HexRef | null): void {
    this.units.setSelected(unitIds);
    const old = this.selectedHex;
    this.selectedHex = hex;
    // The app selected a different hex, for example from a list. The cursor goes there too.
    if (hex && (old?.col !== hex.col || old.row !== hex.row)) this.cursor = hex;
    this.ring.set(hex ? buildRing(hex) : buildPaths([]));
    this.invalidate();
  }

  setPaths(paths: readonly PathOverlay[]): void {
    this.paths.set(buildPaths(paths));
    this.invalidate();
  }

  setHighlight(hexes: readonly HexRef[]): void {
    this.highlight = hexes;
    this.layers?.terrain.setHighlight(hexes);
    this.invalidate();
  }

  setOverlay(kind: OverlayKind, values?: Uint8Array): void {
    this.overlay = values ? { kind, values } : { kind };
    this.layers?.terrain.setOverlay(kind, values);
    this.invalidate();
  }

  getView(): ViewState {
    return toViewState(this.camera);
  }

  setView(view: ViewState, animate = false): void {
    this.viewIsSet = true;
    this.goTo(fromViewState(view), animate);
  }

  focus(hex: HexRef, animate = false): void {
    this.viewIsSet = true;
    this.goTo({ ...hexToWorld(hex), pixelsPerHex: this.camera.pixelsPerHex }, animate);
  }

  fitHexes(hexes: readonly HexRef[], animate = false): void {
    if (hexes.length === 0) return;
    this.viewIsSet = true;
    this.goTo(this.fit(hexes.map(hexToWorld), FIT_PX_MAX), animate);
  }

  resize(): void {
    if (this.disposed) return;
    const { clientWidth, clientHeight } = this.canvas;
    if (clientWidth === 0 || clientHeight === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    const { width, height } = this.viewport;
    if (width === clientWidth && height === clientHeight && dpr === this.shared.uDpr.value) return;
    this.viewport = { width: clientWidth, height: clientHeight };
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.renderer.getDrawingBufferSize(this.shared.uScreen.value);
    this.shared.uDpr.value = dpr;
    this.layers?.labels.setPixelRatio(dpr);
    this.labelsAreNew = true;
    this.setCamera(this.viewIsSet ? this.camera : this.firstCamera());
    this.invalidate();
    // A new size clears the canvas. Draw at once to prevent a blank frame.
    this.draw();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.readyFrame);
    this.motion = null;
    this.stopUnitMotion();
    this.observer.disconnect();
    this.stopInput();
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.disposeLayers();
    this.units.dispose();
    this.paths.dispose();
    this.ring.dispose();
    this.cursorRing.dispose();
    this.leaders.dispose();
    this.flashes.dispose();
    for (const material of this.warm) material.dispose();
    this.renderer.dispose();
  }

  /** The hex under a point of the canvas, in CSS pixels. Null when the point is off the map. */
  hexAt(at: Point): HexRef | null {
    if (!this.layers) return null;
    return worldToGridHex(this.layers.grid, screenToWorld(this.camera, this.viewport, at));
  }

  hexToScreen(hex: HexRef): Point | null {
    const at = worldToScreen(this.camera, this.viewport, hexToWorld(hex));
    const { width, height } = this.viewport;
    return at.x >= 0 && at.x <= width && at.y >= 0 && at.y <= height ? at : null;
  }

  /** The hex of the keyboard cursor while it shows. */
  get cursorHex(): HexRef | null {
    return this.cursorShows ? this.cursor : null;
  }

  /** The counter under a world point, for the tests. */
  counterAt(world: Point): CounterSprite | null {
    return this.units.counterAt(world, this.camera.pixelsPerHex);
  }

  /** Ids of the units in a hex, for the tests. */
  unitsIn(hex: HexRef): number[] {
    return this.unitsAt(hex);
  }

  /** The world point where the last frame drew the counter of a unit. The tests use it. */
  unitPoint(id: number): Point | null {
    const counter = this.units.counters.find((c) => !c.blank && c.units.includes(id));
    if (!counter) return null;
    const { x, y } = counter.drift ?? { x: 0, y: 0 };
    const { value } = this.shared.uMove;
    return { x: counter.x + x * value, y: counter.y + y * value };
  }

  stats(): RenderStats {
    let bufferBytes = 0;
    this.scene.traverse((object) => {
      const { geometry } = object as Mesh<BufferGeometry>;
      if (!geometry) return;
      for (const attribute of Object.values(geometry.attributes)) {
        bufferBytes += attribute.array.byteLength;
      }
      bufferBytes += geometry.index?.array.byteLength ?? 0;
    });
    const { level, counters } = this.units.detail;
    const { labels, terrain } = this.layers ?? {};
    return {
      frames: this.frames,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      textureBytes: Math.round(
        this.units.textureBytes + (labels?.textureBytes ?? 0) + (terrain?.textureBytes ?? 0),
      ),
      bufferBytes,
      level,
      counters,
      captions: this.units.captions.length,
      leaders: this.leaderCount,
      flashes: this.flashes.count,
      programs: this.renderer.info.programs?.length ?? 0,
    };
  }

  /** Draws one frame now and waits for the GPU. The lab page uses it to measure frame time. */
  drawAndWait(): void {
    this.compiled = true;
    this.draw();
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** The colour of one pixel of a new frame, as [red, green, blue]. */
  readPixel(at: Point): [number, number, number] {
    this.compiled = true;
    this.draw();
    const gl = this.renderer.getContext();
    const dpr = this.shared.uDpr.value;
    const pixel = new Uint8Array(4);
    const y = gl.drawingBufferHeight - 1 - Math.floor(at.y * dpr);
    gl.readPixels(Math.floor(at.x * dpr), y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return [pixel[0]!, pixel[1]!, pixel[2]!];
  }

  private readonly onRestored = (): void => {
    // The WebGLRenderer has a listener too. It starts first and builds its state again.
    this.renderer.setClearColor(TABLE);
    this.invalidate();
  };

  /**
   * Compiles all shaders. With KHR_parallel_shader_compile the browser does this beside the page.
   * The first frame waits for the end, so it does not stop the page.
   */
  private compile(): void {
    const scene = new Scene();
    // The program cache of three.js 0.188.0 looks at the presence of the position attribute.
    // Ribbons have none. With a wrong geometry here, the first frame would compile again.
    const quad = createQuad();
    const ribbon = new BufferGeometry();
    const { units, paths, leaders, flashes } = this;
    const [terrain, lines, labels] = this.warm;
    const own = [units, units.captionLayer, leaders, flashes].map((l) => l.mesh.material);
    for (const material of [terrain, labels, ...own]) scene.add(new Mesh(quad, material));
    for (const material of [lines, paths.mesh.material]) scene.add(new Mesh(ribbon, material));
    const start = () => {
      this.compiled = true;
      if (!this.disposed) this.invalidate();
    };
    this.renderer.compileAsync(scene, this.glCamera).then(start, start);
  }

  private places: readonly Point[] = [];

  /** The camera that shows all points, with a margin. */
  private fit(points: readonly Point[], maxPx: number): CameraState {
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
    const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
    const { width, height } = this.viewport;
    const space = (size: number) => size - 2 * Math.min(FIT_MARGIN_PX, size * 0.15);
    const pixelsPerHex = Math.min(
      maxPx,
      space(width) / (maxX - minX + 1),
      space(height) / (maxY - minY + 1),
    );
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, pixelsPerHex };
  }

  /**
   * The view before the app or the player chooses one. A wide screen shows the whole theatre. A
   * portrait phone would show it as a thin strip, so it shows the side of the player instead. The
   * theatre then fills the height of the screen.
   */
  private firstCamera(): CameraState {
    const { bounds, viewport, units } = this;
    if (!bounds) return this.camera;
    const { min } = zoomLimits(viewport, bounds);
    const x = (bounds.minX + bounds.maxX) / 2;
    const y = (bounds.minY + bounds.maxY) / 2;
    if (min >= FIRST_PX_MIN) return { x, y, pixelsPerHex: min };
    const all = units.index.units;
    const own = all.filter((unit) => unit.relation !== 'enemy');
    const shown = own.length > 0 ? own : all;
    const points = shown.length > 0 ? shown.map((unit) => hexToWorld(unit.hex)) : this.places;
    if (points.length === 0) return { x, y, pixelsPerHex: min };
    // The outer tenth of the units does not count, so one far garrison does not move the view.
    const middlePart = (values: number[]) => {
      const sorted = values.sort((a, b) => a - b);
      const cut = Math.floor(sorted.length / 10);
      return [sorted[cut]!, sorted[sorted.length - 1 - cut]!] as const;
    };
    const [west, east] = middlePart(points.map((p) => p.x));
    const [south, north] = middlePart(points.map((p) => p.y));
    const fitted = this.fit(
      [
        { x: west, y: south },
        { x: east, y: north },
      ],
      FIRST_PX_MAX,
    );
    const fill = Math.max(
      viewport.width / (bounds.maxX - bounds.minX),
      viewport.height / (bounds.maxY - bounds.minY),
    );
    return {
      ...fitted,
      pixelsPerHex: clamp(fitted.pixelsPerHex, Math.min(fill, 14), FIRST_PX_MAX),
    };
  }

  private stopUnitMotion(): void {
    const { unitMotion } = this;
    if (!unitMotion) return;
    this.unitMotion = null;
    clearTimeout(unitMotion.timer);
    this.shared.uMove.value = 0;
    this.units.endMove();
    this.invalidate();
    unitMotion.finish();
  }

  private unitsAt(hex: HexRef): number[] {
    return this.units.index.at(hex).map((unit) => unit.id);
  }

  /** The hex where a key press starts: the cursor, or the middle of the screen. */
  private startHex(): HexRef | null {
    if (!this.layers) return null;
    if (this.cursor && this.hexToScreen(this.cursor)) return this.cursor;
    const { cols, rows } = this.layers.grid;
    const middle = worldToOffset(this.camera);
    return {
      col: clamp(Math.round(middle.col), 0, cols - 1),
      row: clamp(Math.round(middle.row), 0, rows - 1),
    };
  }

  /** The hex for Enter and for the menu key. The cursor shows there. */
  private keyHex(): HexRef | null {
    const hex = this.startHex();
    if (hex) this.showCursor(hex);
    return hex;
  }

  private moveCursor(x: number, y: number): void {
    const from = this.startHex();
    if (!from || !this.layers) return;
    const { cols, rows } = this.layers.grid;
    this.showCursor({
      col: clamp(from.col + x, 0, cols - 1),
      row: clamp(from.row + y, 0, rows - 1),
    });
  }

  /** Shows the cursor on a hex and moves the map when the hex is near the edge. */
  private showCursor(hex: HexRef): void {
    const isNew = !this.cursorShows || this.cursor?.col !== hex.col || this.cursor.row !== hex.row;
    this.cursor = hex;
    this.cursorShows = true;
    this.motion = null;
    this.viewIsSet = true;
    const { width, height } = this.viewport;
    const at = worldToScreen(this.camera, this.viewport, hexToWorld(hex));
    const inside = (value: number, size: number) => {
      const margin = Math.min(CURSOR_MARGIN_PX, size / 4);
      return clamp(value, margin, size - margin);
    };
    this.move(at, { x: inside(at.x, width), y: inside(at.y, height) }, 1);
    this.invalidate();
    if (isNew) this.events.onCursor?.(hex);
  }

  private hideCursor(): void {
    if (!this.cursorShows) return;
    this.cursorShows = false;
    this.invalidate();
  }

  private disposeLayers(): void {
    if (!this.layers) return;
    const { terrain, lines, labels } = this.layers;
    this.scene.remove(terrain.mesh, lines, labels.symbols, labels.names);
    terrain.dispose();
    lines.geometry.dispose();
    (lines.material as { dispose(): void }).dispose();
    labels.dispose();
    this.layers = null;
  }

  private middle(): Point {
    return { x: this.viewport.width / 2, y: this.viewport.height / 2 };
  }

  private pick(at: Point, onCounter: boolean): PickResult | null {
    const world = screenToWorld(this.camera, this.viewport, at);
    const exact = this.hexAt(at);
    const counter = onCounter ? this.units.counterAt(world, this.camera.pixelsPerHex) : null;
    const hex = this.markerHex(counter) ?? exact;
    if (!hex) return null;
    const ids = this.units.index.at(hex).map((unit) => unit.id);
    // The counter under the pointer comes first.
    const touched = counter?.units.length === 1 ? counter.units[0] : undefined;
    const units =
      touched !== undefined && ids.includes(touched)
        ? [touched, ...ids.filter((id) => id !== touched)]
        : ids;
    return { hex, units };
  }

  /** At far zoom a tap on a formation marker picks the hex that the marker stands on. */
  private markerHex(counter: CounterSprite | null): HexRef | null {
    return counter && this.units.detail.level === 'far' ? counter.hex : null;
  }

  private context(at: Point): void {
    this.motion = null;
    // An order can go to the exact hex below a marker, so a marker does not catch this event.
    const exact = this.units.detail.level === 'far';
    const pick = this.pick(at, !exact);
    if (!pick) return;
    const box = this.canvas.getBoundingClientRect();
    this.events.onContext?.(pick, at.x + box.left, at.y + box.top);
  }

  private leave(): void {
    if (!this.hovering) return;
    this.hovering = false;
    this.events.onHover?.(null);
  }

  private get bounds(): Bounds | null {
    return this.layers?.bounds ?? null;
  }

  private setCamera(camera: CameraState): void {
    const next = this.bounds ? clampCamera(camera, this.viewport, this.bounds) : camera;
    if (sameCamera(next, this.camera)) return;
    this.camera = next;
    this.invalidate();
  }

  private move(from: Point, to: Point, factor: number): void {
    if (!this.bounds) return;
    this.viewIsSet = true;
    this.setCamera(moveCamera(this.camera, this.viewport, this.bounds, from, to, factor));
  }

  private goTo(target: CameraState, animate: boolean): void {
    this.motion = null;
    if (!animate || !this.bounds || this.reducedMotion.matches) {
      this.setCamera(target);
      return;
    }
    const from = this.camera;
    const to = clampCamera(target, this.viewport, this.bounds);
    this.animate((elapsed) => {
      const t = clamp(elapsed / MOVE_MS, 0, 1);
      const ease = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * ease;
      const camera = {
        x: mix(from.x, to.x),
        y: mix(from.y, to.y),
        pixelsPerHex: from.pixelsPerHex * (to.pixelsPerHex / from.pixelsPerHex) ** ease,
      };
      return { camera: t < 1 ? camera : to, done: t >= 1 };
    });
  }

  /** Zooms about a screen point. The point keeps its place in each frame of the animation. */
  private zoomBy(at: Point, factor: number): void {
    const { bounds } = this;
    if (!bounds) return;
    const from = this.camera;
    const zoom = (f: number) => moveCamera(from, this.viewport, bounds, at, at, f);
    if (this.reducedMotion.matches) {
      this.motion = null;
      this.setCamera(zoom(factor));
      return;
    }
    this.animate((elapsed) => {
      const t = clamp(elapsed / MOVE_MS, 0, 1);
      return { camera: zoom(factor ** (1 - (1 - t) ** 3)), done: t >= 1 };
    });
  }

  private keyPan(x: number, y: number): void {
    const { pixelsPerHex } = this.camera;
    this.goTo(
      {
        x: this.camera.x + (x * KEY_PAN_PX) / pixelsPerHex,
        y: this.camera.y - (y * KEY_PAN_PX) / pixelsPerHex,
        pixelsPerHex,
      },
      true,
    );
  }

  private glide(speed: Point): void {
    if (this.reducedMotion.matches) return;
    const from = this.camera;
    const total = Math.hypot(speed.x, speed.y);
    const end = GLIDE_MS * Math.log(total / GLIDE_STOP);
    this.animate((elapsed) => {
      const distance = GLIDE_MS * (1 - Math.exp(-elapsed / GLIDE_MS));
      const camera = {
        x: from.x - (speed.x * distance) / from.pixelsPerHex,
        y: from.y + (speed.y * distance) / from.pixelsPerHex,
        pixelsPerHex: from.pixelsPerHex,
      };
      return { camera, done: elapsed >= end };
    });
  }

  private animate(at: Motion['at']): void {
    this.viewIsSet = true;
    this.motion = { at, start: null };
    this.invalidate();
  }

  /** Asks for one frame. No loop runs when nothing changes. */
  private invalidate(): void {
    if (!this.disposed) this.frame ||= requestAnimationFrame(this.onFrame);
  }

  private readonly onFrame = (time: number): void => {
    this.frame = 0;
    // A move to a different screen can change the pixel ratio and keep the canvas size.
    if (Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO) !== this.shared.uDpr.value)
      this.resize();
    const { motion } = this;
    if (motion) {
      motion.start ??= time;
      const { camera, done } = motion.at(time - motion.start);
      if (done) this.motion = null;
      this.setCamera(camera);
      if (this.motion) this.invalidate();
    }
    const move = this.unitMotion;
    if (move) {
      move.start ??= time;
      const t = clamp((time - move.start) / move.duration, 0, 1);
      this.shared.uMove.value = 1 - t;
      if (t >= 1) this.stopUnitMotion();
      else this.invalidate();
    }
    // One more frame removes the last mark.
    if (this.flashes.count > 0) this.invalidate();
    this.flashes.update(performance.now(), this.reducedMotion.matches);
    this.draw();
    this.reportReady();
    // Only a frame reports the view. No event starts inside a call from the app.
    if (!this.reported || !sameCamera(this.reported, this.camera)) {
      this.reported = this.camera;
      this.events.onViewChange?.(toViewState(this.camera));
    }
  };

  /** Reports the first real frame, when the browser had the time to show it. */
  private reportReady(): void {
    if (!this.readyIsDue || !this.compiled || !this.layers || this.viewport.width <= 1) return;
    this.readyIsDue = false;
    cancelAnimationFrame(this.readyFrame);
    this.readyFrame = requestAnimationFrame(() => this.events.onReady?.());
  }

  private drawCursor(): void {
    const { cursor, camera } = this;
    const scale = cursorScale(camera.pixelsPerHex);
    const key = cursor && this.cursorShows ? `${cursor.col},${cursor.row},${scale}` : '';
    if (key === this.cursorDrawn) return;
    this.cursorDrawn = key;
    this.cursorRing.set(key === '' || !cursor ? buildPaths([]) : buildCursor(cursor, scale));
  }

  private draw(): void {
    if (!this.compiled) return;
    this.drawCursor();
    const { x, y, pixelsPerHex } = this.camera;
    const { width, height } = this.viewport;
    this.shared.uPx.value = pixelsPerHex;
    const { glCamera } = this;
    glCamera.left = -width / 2 / pixelsPerHex;
    glCamera.right = width / 2 / pixelsPerHex;
    glCamera.top = height / 2 / pixelsPerHex;
    glCamera.bottom = -height / 2 / pixelsPerHex;
    glCamera.position.x = x;
    glCamera.position.y = y;
    glCamera.updateProjectionMatrix();
    const step = zoomStep(pixelsPerHex);
    const isNew = this.units.update(pixelsPerHex);
    if (isNew || this.labelsAreNew || step !== this.labelStep) {
      const { index, counters, captions, detail } = this.units;
      const px = stepPixels(step);
      const lines = this.layers?.labels.arrange(index, counters, captions, detail.level, px) ?? [];
      const all = detail.level === 'far' ? [...markerLeaders(counters), ...lines] : lines;
      this.leaders.set(all);
      this.leaderCount = all.length;
      this.labelsAreNew = false;
      this.labelStep = step;
    }
    this.renderer.render(this.scene, glCamera);
    this.frames += 1;
  }
}
