/** Small layers over the counters: name plates of far markers, leader lines, and flashes. */
import {
  InstancedBufferAttribute,
  type InstancedBufferGeometry,
  type Mesh,
  type ShaderMaterial,
} from 'three';
import type { FlashKind, HexRef } from './api';

import { TextAtlas } from './counterAtlas';
import { CAPTION_PX, type Caption, type Leader } from './counterLayout';
import { hexToWorld } from './geometry';
import { createQuad } from './quad';
import { LayerOrder, type SharedUniforms, createLayerMaterial, createLayerMesh } from './uniforms';

/** Instanced squares with float attributes that the view replaces as one set. */
class MarkLayer {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  constructor(material: ShaderMaterial, order: number) {
    this.mesh = createLayerMesh(createQuad(), material, order);
    this.mesh.visible = false;
  }

  protected write(count: number, attributes: Readonly<Record<string, readonly number[]>>): void {
    this.mesh.geometry.dispose();
    this.mesh.visible = count > 0;
    if (count === 0) return;
    const geometry = createQuad();
    for (const [name, values] of Object.entries(attributes)) {
      const size = values.length / count;
      geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(values), size));
    }
    geometry.instanceCount = count;
    this.mesh.geometry = geometry;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const CAPTION_VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aDrift;
in vec4 aBox;   // offset x, offset y, width, height
in vec3 aText;  // atlas texels: x, y, width
uniform float uDpr;
uniform float uMove;
uniform vec2 uScreen;
flat out vec3 vText;
flat out vec2 vHalf;
out vec2 vAt;
void main() {
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt + aDrift * uMove, 0.0, 1.0);
  vec2 size = floor(aBox.zw * uDpr + 0.5);
  vec2 low = floor((clip.xy * 0.5 + 0.5) * uScreen + aBox.xy * uDpr - size * 0.5 + 0.5);
  vText = aText;
  vHalf = size * 0.5 / uDpr;
  vAt = (position.xy - 0.5) * size / uDpr;
  gl_Position = vec4((low + position.xy * size) / uScreen * 2.0 - 1.0, 0.0, 1.0);
}`;

const CAPTION_FRAGMENT = /* glsl */ `
flat in vec3 vText;
flat in vec2 vHalf;
in vec2 vAt;
uniform float uDpr;
uniform sampler2D uText;
out vec4 outColour;
const float ROW = ${TextAtlas.rowHeight.toFixed(1)};
void main() {
  vec2 q = abs(vAt) - vHalf + 3.0;
  float d = length(max(q, 0.0)) - 3.0;
  float body = clamp(0.5 - d * uDpr, 0.0, 1.0);
  float height = vHalf.y * 2.0;
  vec2 at = vec2(vAt.x / (vHalf.x * 2.0 - 6.0) + 0.5, 0.5 - vAt.y / height);
  float lod = max(0.0, log2(ROW / (height * uDpr)) - 0.35);
  float ink = textureLod(uText, (vText.xy + at * vec2(vText.z, ROW)) / vec2(textureSize(uText, 0)), lod).r;
  if (any(greaterThan(abs(at - 0.5), vec2(0.5)))) ink = 0.0;
  outColour = vec4(mix(vec3(0.10, 0.08, 0.06), vec3(1.0, 0.98, 0.92), min(ink * 1.15, 1.0)), 1.0) * body * 0.94;
}`;

export class CaptionLayer extends MarkLayer {
  constructor(shared: SharedUniforms) {
    const uniforms = { uText: { value: null } };
    super(
      createLayerMaterial(shared, uniforms, CAPTION_VERTEX, CAPTION_FRAGMENT),
      LayerOrder.Captions,
    );
  }

  set(captions: readonly Caption[], text: TextAtlas): void {
    this.mesh.material.uniforms.uText!.value = text.texture;
    this.write(captions.length, {
      aAt: captions.flatMap(({ marker }) => [marker.x, marker.y]),
      aDrift: captions.flatMap(({ marker }) => [marker.drift?.x ?? 0, marker.drift?.y ?? 0]),
      aBox: captions.flatMap((c) => [c.dx, c.dy, c.width, CAPTION_PX]),
      aText: captions.flatMap(({ marker }) => {
        const rect = text.rect(marker.caption ?? '');
        return rect ? [rect.x, rect.y, rect.width] : [0, 0, 0];
      }),
    });
  }
}

const LEADER_VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aDrift;
in vec4 aLine;   // from x, from y, to x, to y
uniform float uDpr;
uniform float uMove;
uniform vec2 uScreen;
out float vAcross;
void main() {
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt + aDrift * uMove, 0.0, 1.0);
  vec2 along = normalize(aLine.zw - aLine.xy + vec2(0.0001, 0.0));
  vAcross = (position.y - 0.5) * 5.0;
  vec2 at = mix(aLine.xy, aLine.zw, position.x) + vec2(-along.y, along.x) * vAcross;
  gl_Position = vec4(clip.xy + at * uDpr / uScreen * 2.0, 0.0, 1.0);
}`;

const LEADER_FRAGMENT = /* glsl */ `
in float vAcross;
uniform float uDpr;
out vec4 outColour;
void main() {
  float core = clamp(0.5 - (abs(vAcross) - 0.6) * uDpr, 0.0, 1.0);
  float halo = clamp(0.5 - (abs(vAcross) - 1.7) * uDpr, 0.0, 1.0) * 0.8;
  float alpha = max(core, halo);
  outColour = vec4(mix(vec3(0.98, 0.94, 0.84), vec3(0.12, 0.09, 0.06), core) * alpha, alpha);
}`;

export class LeaderLayer extends MarkLayer {
  constructor(shared: SharedUniforms) {
    super(createLayerMaterial(shared, {}, LEADER_VERTEX, LEADER_FRAGMENT), LayerOrder.Leaders);
  }

  set(leaders: readonly Leader[]): void {
    this.write(leaders.length, {
      aAt: leaders.flatMap((l) => [l.x, l.y]),
      aDrift: leaders.flatMap((l) => [l.drift?.x ?? 0, l.drift?.y ?? 0]),
      aLine: leaders.flatMap((l) => [l.from.x, l.from.y, l.to.x, l.to.y]),
    });
  }
}

const FLASH_IDS: Readonly<Record<FlashKind, number>> = { contact: 0, stop: 1, control: 2 };
export const FLASH_MS = 1000;
const MAX_FLASHES = 256;

const FLASH_VERTEX = /* glsl */ `
in vec2 aAt;
in vec2 aMark;   // kind, start in seconds
uniform float uPx;
uniform float uDpr;
uniform float uTime;
uniform bool uStill;
uniform vec2 uScreen;
flat out int vKind;
flat out float vAge;
out vec2 vAt;
void main() {
  float age = clamp(uTime - aMark.y, 0.0, 1.0);
  vKind = int(aMark.x + 0.5);
  vAge = uStill ? 0.4 : age;
  vec4 clip = projectionMatrix * viewMatrix * vec4(aAt, 0.0, 1.0);
  // Unit 1 is the size of the mark: half a hex, and not less than 15 pixels.
  float size = max(15.0, uPx * 0.5);
  vAt = (position.xy * 2.0 - 1.0) * 1.5;
  gl_Position = age >= 1.0 ? vec4(2.0, 2.0, 0.0, 1.0)
    : vec4(clip.xy + vAt * size * uDpr / uScreen * 2.0, 0.0, 1.0);
}`;

const FLASH_FRAGMENT = /* glsl */ `
flat in int vKind;
flat in float vAge;
in vec2 vAt;
out vec4 outColour;
void main() {
  float grow = 1.0 - pow(1.0 - min(vAge * 3.0, 1.0), 3.0);
  float fade = 1.0 - smoothstep(0.65, 1.0, vAge);
  float r = length(vAt);
  float d;
  vec3 colour;
  if (vKind == 0) {
    // Contact: a burst with eight points.
    float turn = abs(fract(atan(vAt.y, vAt.x) / 0.7853982) - 0.5) * 2.0;
    d = r - mix(0.55, 1.15, turn * turn) * grow;
    d = max(d, 0.30 * grow - r);
    colour = vec3(0.93, 0.33, 0.06);
  } else if (vKind == 1) {
    // Stop: an octagon with a bar.
    vec2 q = abs(vAt);
    d = max(max(q.x, q.y), (q.x + q.y) * 0.7071) - 0.85 * grow;
    d = max(d, min(-max(abs(vAt.y) - 0.13, abs(vAt.x) - 0.52), 0.08));
    colour = vec3(0.72, 0.07, 0.10);
  } else {
    // Control: two rings that open.
    float wide = mix(0.45, 1.2, grow);
    d = min(abs(r - wide) - 0.11, abs(r - wide * 0.55) - 0.09);
    colour = vec3(0.12, 0.32, 0.62);
  }
  float pixel = max(fwidth(r), 0.001);
  float core = clamp(0.5 - d / pixel, 0.0, 1.0);
  float casing = clamp(0.5 - (d - 0.09) / pixel, 0.0, 1.0);
  outColour = vec4(mix(vec3(1.0, 0.99, 0.94), colour, core), 1.0) * casing * fade;
}`;

/** Marks that show for one second. The shape names the kind, not only the colour. */
export class FlashLayer extends MarkLayer {
  private marks: { hex: HexRef; kind: FlashKind; start: number }[] = [];
  /** Shader times count from here, because a 32-bit float is not exact for large times. */
  private epoch = 0;

  constructor(shared: SharedUniforms) {
    const uniforms = { uTime: { value: 0 }, uStill: { value: false } };
    super(createLayerMaterial(shared, uniforms, FLASH_VERTEX, FLASH_FRAGMENT), LayerOrder.Flashes);
  }

  add(hex: HexRef, kind: FlashKind, now: number): void {
    if (this.marks.length === 0) this.epoch = now;
    this.marks = this.marks.filter((mark) => now - mark.start < FLASH_MS).slice(1 - MAX_FLASHES);
    this.marks.push({ hex, kind, start: now });
    this.write(this.marks.length, {
      aAt: this.marks.flatMap((mark) => {
        const { x, y } = hexToWorld(mark.hex);
        return [x, y];
      }),
      aMark: this.marks.flatMap((mark) => [
        FLASH_IDS[mark.kind],
        (mark.start - this.epoch) / FLASH_MS,
      ]),
    });
  }

  /** Returns true while a mark shows. */
  update(now: number, still: boolean): boolean {
    if (this.marks.length === 0) return false;
    this.mesh.material.uniforms.uTime!.value = (now - this.epoch) / FLASH_MS;
    this.mesh.material.uniforms.uStill!.value = still;
    if (now - this.marks.at(-1)!.start < FLASH_MS) return true;
    this.marks = [];
    this.mesh.visible = false;
    return false;
  }

  get count(): number {
    return this.marks.length;
  }
}
