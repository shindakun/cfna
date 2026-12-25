import { useEffect, useRef } from 'preact/hooks';
import { useServices } from './hooks';

/** Draws the theatre as a small chart from the map file. Row 0 is 38 N and column 0 is 9 E. */

const HEADER = 10;
const RECORD = 8;
const COLS_PER_DEGREE = 9.43;
const ROWS_PER_DEGREE = 12.84;
/** Height of a row in units of the hex width. */
const ROW_HEIGHT = 0.866;

export function TheatreChart() {
  const { map } = useServices();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let bytes: Uint8Array | null = null;
    const draw = (): void => {
      if (bytes && canvas.current) drawChart(canvas.current, bytes);
    };
    map.theatre().then(
      (file) => {
        bytes = file;
        draw();
      },
      () => undefined, // The chart is a decoration. The screen works with no chart.
    );
    const size = new ResizeObserver(draw);
    size.observe(canvas.current!);
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', draw);
    return () => {
      size.disconnect();
      scheme.removeEventListener('change', draw);
    };
  }, [map]);
  return <canvas class="chart" ref={canvas} aria-hidden="true" />;
}

function drawChart(canvas: HTMLCanvasElement, bytes: Uint8Array): void {
  const context = canvas.getContext('2d');
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!context || width === 0) return;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.scale(ratio, ratio);

  const style = getComputedStyle(canvas);
  const colour = (name: string): string => style.getPropertyValue(name);
  const header = new DataView(bytes.buffer, bytes.byteOffset);
  const cols = header.getUint16(6, true);
  const rows = header.getUint16(8, true);
  // The chart fills the box. A cut takes more from the north, where no battle occurs.
  const cell = Math.max(width / (cols - 1), height / ((rows - 1) * ROW_HEIGHT));
  const left = (width - cols * cell) * 0.6;
  const top = (height - rows * cell * ROW_HEIGHT) * 0.8;

  context.fillStyle = colour('--chart-sea');
  context.fillRect(0, 0, width, height);
  const land = Array.from({ length: 5 }, () => new Path2D());
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const at = HEADER + (row * cols + col) * RECORD;
      const band = bytes[at + 1]!;
      if (bytes[at] === 0) continue;
      const x = left + (col + (row & 1) / 2) * cell;
      const y = top + row * cell * ROW_HEIGHT;
      const shape = land[Math.min(4, Math.floor(band / 3))]!;
      // A pointy-top hex, a little larger than its cell so that no gap shows.
      const half = cell / 2 + 0.3;
      const tall = cell / Math.sqrt(3) + 0.3;
      shape.moveTo(x, y - tall);
      shape.lineTo(x + half, y - tall / 2);
      shape.lineTo(x + half, y + tall / 2);
      shape.lineTo(x, y + tall);
      shape.lineTo(x - half, y + tall / 2);
      shape.lineTo(x - half, y - tall / 2);
      shape.closePath();
    }
  }
  land.forEach((shape, step) => {
    context.fillStyle = colour(`--chart-land-${step}`);
    context.fill(shape);
  });

  context.strokeStyle = colour('--chart-line');
  context.fillStyle = colour('--chart-text');
  context.lineWidth = 1;
  context.font = '11px system-ui, sans-serif';
  context.beginPath();
  for (let lon = 10; lon <= 30; lon += 5) {
    const x = Math.round(left + (lon - 9) * COLS_PER_DEGREE * cell) + 0.5;
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.fillText(`${lon}° E`, x + 4, height - 6);
  }
  for (let lat = 30; lat <= 35; lat += 5) {
    const y = Math.round(top + (38 - lat) * ROWS_PER_DEGREE * cell * ROW_HEIGHT) + 0.5;
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.fillText(`${lat}° N`, 6, y - 4);
  }
  context.stroke();
}
