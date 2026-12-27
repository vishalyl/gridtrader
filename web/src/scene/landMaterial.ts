import * as THREE from "three";
import { INK, PAPER, SELL, PAPER_SHADE } from "../lib/palette.ts";
import { BASE, D, W } from "./layout.ts";
import { LAND_SAMPLE, PAINT, TINT, rgb } from "./glsl.ts";

export function landUniforms() {
  return {
    uData: { value: null as THREE.DataTexture | null },
    uRows: { value: 1 }, uK: { value: 0.01 }, uRise: { value: 1 }, uStep: { value: 0 },
    uDraw: { value: 1 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 0 },
    uShadows: { value: 1 }, uSelected: { value: -1 },
  };
}
export type LandUniforms = ReturnType<typeof landUniforms>;

const vertex = /* glsl */ `
${LAND_SAMPLE}
uniform vec3 uSun;
uniform float uNight;
uniform float uShadows;
varying vec2 vUv;
varying vec3 vNormal;
varying float vShadow;
void main() {
  vUv = uv;
  float h = heightAt(uv);
  vec2 e = vec2(1.0 / 288.0, 0.5 / uRows);
  float hx = heightAt(uv + vec2(e.x, 0.0)) - heightAt(uv - vec2(e.x, 0.0));
  float hz = heightAt(uv + vec2(0.0, e.y)) - heightAt(uv - vec2(0.0, e.y));
  vNormal = normalize(vec3(-hx / (2.0 * e.x * ${W.toFixed(1)}), 1.0, -hz / (2.0 * e.y * ${D.toFixed(1)})));
  vec3 pos = vec3((uv.x - 0.5) * ${W.toFixed(1)}, h, (uv.y - 0.5) * ${D.toFixed(1)});
  float shade = 1.0;
  if (uShadows > 0.5 && uSun.y > 0.0 && uNight < 0.99) {
    float flatLen = max(length(uSun.xz), 1e-3);
    vec2 dir = uSun.xz / flatLen;
    float climb = uSun.y / flatLen;
    for (int i = 1; i <= 20; i++) {
      float t = 0.09 * float(i) + 0.006 * float(i * i);
      vec2 q = uv + dir * t / vec2(${W.toFixed(1)}, ${D.toFixed(1)});
      if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) break;
      float gap = h + climb * t - heightAt(q);
      shade = min(shade, clamp(0.5 + gap * 4.0 / t, 0.0, 1.0));
    }
  }
  vShadow = shade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const fragment = /* glsl */ `
${LAND_SAMPLE}
${PAINT}
uniform float uDraw;
uniform float uSelected;
varying vec2 vUv;
varying vec3 vNormal;
varying float vShadow;
void main() {
  vec2 s = land(vUv);
  float p = s.x;
  float row = vUv.y * uRows;
  float n = texelFetch(uData, ivec2(0, int(clamp(floor(row), 0.0, uRows - 1.0))), 0).b;
  if (s.y < 0.5) {
    // no price published: a hole with a dotted edge, never filled in
    vec2 cell = vec2(vUv.x * n, row);
    vec2 edge = min(fract(cell), 1.0 - fract(cell)) / fwidth(cell);
    float dotted = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0));
    if (min(edge.x, edge.y) > 2.0 || dotted < 0.5) discard;
    gl_FragColor = vec4(${rgb(INK)}, 1.0);
    return;
  }
  float risen = riseAt(vUv.y);
  vec3 paper = ${rgb(PAPER)};
  vec3 col = mix(paper, landTint(p), 0.2 + 0.8 * risen);
  if (p > 300.0) {
    // snow: sparse short strokes, not a grid
    vec2 q = vec2(vUv.x * 60.0, vUv.y * 80.0);
    vec2 cell = floor(q);
    vec2 f = fract(q) - 0.5;
    float stroke = step(0.62, grain(cell)) * step(abs(f.x + f.y), 0.09) * step(abs(f.x - f.y), 0.55);
    col = mix(col, ${rgb(INK)}, 0.28 * stroke);
  }
  col = lit(col, vNormal, vShadow);
  float drawn = smoothstep(0.0, 0.08, uDraw * 1.08 - vUv.y);
  vec3 ink = mix(${rgb(INK)}, vec3(0.42, 0.26, 0.14), 0.45);
  col = mix(col, ink, contour(p, 20.0, 0.55) * 0.42 * drawn);
  col = mix(col, ink, contour(p, 100.0, 1.15) * 0.8 * drawn);
  // the coast: price zero
  float coast = 1.0 - smoothstep(0.8, 1.8, abs(p) / max(fwidth(p), 1e-4));
  col = mix(col, ${rgb(INK)}, coast * 0.85 * drawn);
  // one fine section line along each delivery day
  float line = abs(fract(row) - 0.5) / max(fwidth(row), 1e-4);
  float fade = 1.0 - smoothstep(0.12, 0.3, fwidth(row));
  col = mix(col, ${rgb(INK)}, (1.0 - smoothstep(0.3, 1.2, line)) * 0.2 * fade * drawn);
  if (uSelected >= 0.0 && floor(row) == uSelected) {
    col = mix(col, vec3(1.0, 0.97, 0.9), 0.28);
    col = mix(col, ${rgb(SELL)}, 1.0 - smoothstep(1.2, 2.2, line));
  }
  col *= 0.975 + 0.05 * grain(floor(vUv * vec2(900.0, 980.0)));
  gl_FragColor = vec4(col, 1.0);
}
`;

export const landMaterial = (uniforms: LandUniforms) =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: vertex, fragmentShader: fragment });

/** The cut sides of the block: paper with a ruled line every GBP 20, like a section drawing. */
export const sideMaterial = (uniforms: LandUniforms) =>
  new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${LAND_SAMPLE}
      attribute float aTop;
      varying float vY;
      varying float vTop;
      void main() {
        float h = heightAt(uv);
        vec3 pos = vec3((uv.x - 0.5) * ${W.toFixed(1)}, mix(${BASE.toFixed(3)}, h, aTop), (uv.y - 0.5) * ${D.toFixed(1)});
        vY = pos.y;
        vTop = aTop;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uK;
      uniform float uNight;
      varying float vY;
      varying float vTop;
      ${SECTION_FRAGMENT()}
    `,
  });

export function SECTION_FRAGMENT() {
  return /* glsl */ `
  ${TINT}
  void main() {
    float price = vY / uK;
    // a section drawing: above sea level the cut shows the same price bands as the surface
    vec3 col = ${rgb(PAPER_SHADE)} * (0.95 + 0.05 * clamp(vY + 1.0, 0.0, 1.0));
    if (price > 0.0) col = mix(col, landTint(price), 0.55);
    float g = price / 20.0;
    float l = 1.0 - smoothstep(0.4, 1.4, abs(fract(g - 0.5) - 0.5) / max(fwidth(g), 1e-4));
    col = mix(col, ${rgb(INK)}, l * 0.2);
    float sea = 1.0 - smoothstep(0.6, 1.6, abs(vY) / max(fwidth(vY), 1e-4));
    col = mix(col, vec3(0.25, 0.5, 0.57), sea);
    if (vTop > 0.999) col = ${rgb(INK)};
    gl_FragColor = vec4(col * mix(1.0, 0.86, uNight), 1.0);
  }`;
}

/** Grid for the land, with uv = (hour fraction, day fraction). */
export function gridGeometry(sx: number, sz: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(W, D, sx, sz);
  const pos = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  geometry.rotateX(-Math.PI / 2);
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / W + 0.5, pos.getZ(i) / D + 0.5);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);
  return geometry;
}

/** Four walls around the block: two vertices per step, aTop = 1 on the surface and 0 on the table. */
export function wallGeometry(sx: number, sz: number): THREE.BufferGeometry {
  const uvs: number[] = [];
  const tops: number[] = [];
  const index: number[] = [];
  const wall = (n: number, at: (t: number) => [number, number]) => {
    const start = tops.length;
    for (let i = 0; i <= n; i++) {
      const [u, v] = at(i / n);
      uvs.push(u, v, u, v);
      tops.push(1, 0);
    }
    for (let i = 0; i < n; i++) {
      const a = start + i * 2;
      index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  };
  wall(sx, (t) => [t, 1]);
  wall(sx, (t) => [t, 0]);
  wall(sz, (t) => [0, t]);
  wall(sz, (t) => [1, t]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tops.length * 3), 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aTop", new THREE.Float32BufferAttribute(tops, 1));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30);
  return geometry;
}
