import {
  CircleGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from 'three';

const COLS = 24;
const ROWS = 16;
const HEX_WIDTH = Math.sqrt(3); // Pointy-top hex with a corner radius of 1.
const ROW_STEP = 1.5;
const FIELD_WIDTH = (COLS - 0.5) * HEX_WIDTH;
const FIELD_HEIGHT = (ROWS - 1) * ROW_STEP;
const MAX_PIXEL_RATIO = 2;
const MIN_HEX_PX = 6; // Corner radius on screen, in CSS pixels.
const MAX_HEX_PX = 120;
const LINE_HEIGHT_PX = 16; // Used when a wheel event reports lines.
const SAND = ['#d9b779', '#cfa965', '#e0c48c'] as const;

interface Point {
  x: number;
  y: number;
}

/** Placeholder map for M0. It draws a field of hexes. M2 replaces it. */
export class HexFieldView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private readonly pointers = new Map<number, Point>();
  private hexPx = 32;
  private frame = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.scene.background = new Color('#2b2418');
    this.scene.add(createHexField());
    this.camera.position.z = 5;

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerEnd);
    canvas.addEventListener('pointercancel', this.onPointerEnd);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    new ResizeObserver(this.onResize).observe(canvas);
  }

  private readonly onResize = (): void => {
    const { clientWidth, clientHeight } = this.canvas;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.setSize(clientWidth, clientHeight, false);
    // A resize clears the canvas. Draw at once to prevent a blank frame.
    this.draw();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.pointers.has(event.pointerId)) return;
    const before = this.gesture();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = this.gesture();

    const factor = before.spread > 0 ? after.spread / before.spread : 1;
    this.moveView(before.centre, after.centre, factor);
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : LINE_HEIGHT_PX;
    const at = { x: event.clientX, y: event.clientY };
    this.moveView(at, at, Math.exp(-event.deltaY * unit * 0.0015));
  };

  /** Returns the centre of all pointers and their mean distance from it. */
  private gesture(): { centre: Point; spread: number } {
    const points = [...this.pointers.values()];
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const centre = { x: mean(points.map((p) => p.x)), y: mean(points.map((p) => p.y)) };
    const spread = mean(points.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y)));
    return { centre, spread };
  }

  /** Zooms by `factor`. The map point under `from` moves to `to`. */
  private moveView(from: Point, to: Point, factor: number): void {
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const midX = left + width / 2;
    const midY = top + height / 2;
    const oldPx = this.hexPx;
    this.hexPx = clamp(oldPx * factor, MIN_HEX_PX, MAX_HEX_PX);

    const { position } = this.camera;
    const x = position.x + (from.x - midX) / oldPx - (to.x - midX) / this.hexPx;
    const y = position.y - (from.y - midY) / oldPx + (to.y - midY) / this.hexPx;
    position.x = clamp(x, -FIELD_WIDTH / 2, FIELD_WIDTH / 2);
    position.y = clamp(y, -FIELD_HEIGHT / 2, FIELD_HEIGHT / 2);

    this.frame ||= requestAnimationFrame(this.draw);
  }

  private readonly draw = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const halfWidth = this.canvas.clientWidth / 2 / this.hexPx;
    const halfHeight = this.canvas.clientHeight / 2 / this.hexPx;
    this.camera.left = -halfWidth;
    this.camera.right = halfWidth;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  };
}

function createHexField(): InstancedMesh {
  // The start angle puts a corner at the top. The radius leaves a gap for the grid line.
  const geometry = new CircleGeometry(0.96, 6, Math.PI / 6);
  const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), COLS * ROWS);
  const colours = SAND.map((value) => new Color(value));
  const matrix = new Matrix4();
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const index = row * COLS + col;
      const x = (col + (row % 2) / 2) * HEX_WIDTH - FIELD_WIDTH / 2;
      const y = FIELD_HEIGHT / 2 - row * ROW_STEP;
      mesh.setMatrixAt(index, matrix.makeTranslation(x, y, 0));
      const colour = colours[(col * 7 + row * 5 + ((col * row) % 4)) % colours.length];
      if (colour) mesh.setColorAt(index, colour);
    }
  }
  return mesh;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
