import { h, render } from 'preact';
import { HexFieldView } from '../render/hexFieldView';
import { Shell } from '../ui/Shell';
import '../ui/styles.css';

const canvas = document.querySelector<HTMLCanvasElement>('#map');
const ui = document.querySelector<HTMLElement>('#ui');
if (!canvas || !ui) throw new Error('index.html must contain #map and #ui.');

render(h(Shell, { version: __BUILD_VERSION__ }), ui);
new HexFieldView(canvas);
