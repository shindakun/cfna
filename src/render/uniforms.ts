/** Uniforms that all layers share. The view changes the values one time for each frame. */
import {
  type BufferGeometry,
  DoubleSide,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  Vector2,
  GLSL3,
} from 'three';
import type { IUniform } from 'three';

export interface SharedUniforms {
  /** CSS pixels in one hex width. */
  readonly uPx: IUniform<number>;
  /** Device pixels in one CSS pixel. */
  readonly uDpr: IUniform<number>;
  /** Canvas size in device pixels. */
  readonly uScreen: IUniform<Vector2>;
  /** 1 at the start of a move of counters, 0 at its end. */
  readonly uMove: IUniform<number>;
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uPx: { value: 1 },
    uDpr: { value: 1 },
    uScreen: { value: new Vector2(1, 1) },
    uMove: { value: 0 },
  };
}

/**
 * A flat layer. The shader writes sRGB values with premultiplied alpha. No layer uses the depth
 * buffer: the render order decides.
 */
export function createLayerMaterial(
  shared: SharedUniforms,
  uniforms: Record<string, IUniform>,
  vertexShader: string,
  fragmentShader: string,
): ShaderMaterial {
  return new ShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { ...shared, ...uniforms },
    vertexShader,
    fragmentShader,
    // A ribbon can turn over, so both faces show.
    side: DoubleSide,
    transparent: true,
    premultipliedAlpha: true,
    blending: NormalBlending,
    depthTest: false,
    depthWrite: false,
  });
}

export function createLayerMesh<G extends BufferGeometry>(
  geometry: G,
  material: ShaderMaterial,
  order: number,
): Mesh<G, ShaderMaterial> {
  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = order;
  // Each layer covers most of the map. The shader moves vertices, so three cannot cull it.
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export const LayerOrder = {
  Terrain: 0,
  Lines: 1,
  Symbols: 2,
  Paths: 3,
  Leaders: 4,
  Units: 5,
  Captions: 6,
  Rings: 7,
  Labels: 8,
  Flashes: 9,
  Cursor: 10,
} as const;
