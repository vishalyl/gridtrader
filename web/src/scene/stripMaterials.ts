// The forecast strip: pencil land at the median, and fog that runs from q10 to q90.
import * as THREE from "three";
import { INK, PAPER, PENCIL } from "../lib/palette.ts";
import { COLS, type StripData } from "../lib/grid.ts";
import { BASE, STRIP_D, STRIP_Z0, W } from "./layout.ts";
import { EASE, PAINT, rgb } from "./glsl.ts";
import { SECTION_FRAGMENT } from "./landMaterial.ts";

export function floatTexture(data: Float32Array<ArrayBuffer>, width: number, height: number) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

export function stripUniforms() {
  return {
    uBand: { value: floatTexture(new Float32Array(COLS * 4), COLS, 1) },
    uWidth: { value: new THREE.Vector2(0, 1) },
    uMid: { value: floatTexture(new Float32Array(COLS * 4), COLS, 1) },
    uN: { value: 24 }, uK: { value: 0.01 }, uStep: { value: 0 }, uRise: { value: 1 },
    /** Hours of fog already lifted, 0 to uN. */
    uLift: { value: 0 },
    uFog: { value: 1 }, uTime: { value: 0 },
    /** 0..1 while the fog is being dragged: it rolls up ahead of the hand */
    uPull: { value: 0 },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 0 },
    uMin: { value: new THREE.Vector3() }, uMax: { value: new THREE.Vector3() },
  };
}
export type StripUniforms = ReturnType<typeof stripUniforms>;

export function writeStrip(u: StripUniforms, data: StripData) {
  (u.uBand.value.image.data as Float32Array).set(data.band);
  (u.uMid.value.image.data as Float32Array).set(data.mid);
  u.uBand.value.needsUpdate = true;
  u.uMid.value.needsUpdate = true;
  u.uN.value = data.n;
  const widths = Array.from({ length: data.n }, (_, i) => data.band[i * 4 + 3] - data.band[i * 4]);
  u.uWidth.value.set(Math.min(...widths) * 0.8, Math.max(...widths, 1));
}

const STRIP_SAMPLE = /* glsl */ `
uniform sampler2D uBand;
uniform sampler2D uMid;
uniform float uN;
uniform float uK;
uniform float uLift;
uniform float uRise;
${EASE}
vec4 hours(sampler2D t, float u) {
  float x = u * uN - 0.5;
  float i = clamp(floor(x), 0.0, uN - 2.0);
  float f = clamp(x - i, 0.0, 1.0);
  return mix(texelFetch(t, ivec2(int(i), 0), 0), texelFetch(t, ivec2(int(i) + 1, 0), 0), ease(f));
}
uniform vec2 uWidth;
// 0 = the AI is at its surest this day, 1 = at its least sure
float doubt(float u) {
  vec4 b = hours(uBand, u);
  return smoothstep(uWidth.x, uWidth.y, b.a - b.r);
}
// 0 = still in the fog, 1 = price revealed
float liftAt(float u) {
  float known = texelFetch(uMid, ivec2(int(clamp(floor(u * uN), 0.0, uN - 1.0)), 0), 0).b;
  return known * clamp(uLift - u * uN + 0.5, 0.0, 1.0);
}
float groundPrice(float u) {
  vec4 m = hours(uMid, u);
  return mix(m.r, m.g, liftAt(u));
}
`;

export const stripSurfaceMaterial = (uniforms: StripUniforms) =>
  new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${STRIP_SAMPLE}
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        float e = 1.0 / 288.0;
        float h = groundPrice(uv.x) * uK * uRise;
        float dx = (groundPrice(uv.x + e) - groundPrice(uv.x - e)) * uK * uRise;
        vNormal = normalize(vec3(-dx / (2.0 * e * ${W.toFixed(1)}), 1.0, 0.0));
        vec3 pos = vec3((uv.x - 0.5) * ${W.toFixed(1)}, h, ${STRIP_Z0.toFixed(3)} + uv.y * ${STRIP_D.toFixed(3)});
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${STRIP_SAMPLE}
      ${PAINT}
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        float p = groundPrice(vUv.x);
        float lifted = liftAt(vUv.x);
        vec3 pencil = ${rgb(PENCIL)};
        // unknown land: blank paper, hatched in pencil
        vec3 drawn = mix(${rgb(PAPER)}, pencil, 0.05);
        vec3 real = landTint(p);
        vec3 col = lit(mix(drawn, real, lifted), vNormal, 1.0);
        vec3 line = mix(pencil, ${rgb(INK)}, lifted);
        col = mix(col, line, contour(p, 20.0, 0.55) * 0.45);
        col = mix(col, line, contour(p, 100.0, 1.1) * 0.75);
        float cell = vUv.x * uN;
        float tick = abs(cell - floor(cell + 0.5)) / max(fwidth(cell), 1e-4);
        col = mix(col, pencil, (1.0 - smoothstep(0.3, 1.2, tick)) * 0.18);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

export const stripWallMaterial = (uniforms: StripUniforms) =>
  new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${STRIP_SAMPLE}
      attribute float aTop;
      varying float vY;
      varying float vTop;
      void main() {
        float h = groundPrice(uv.x) * uK * uRise;
        vec3 pos = vec3((uv.x - 0.5) * ${W.toFixed(1)}, mix(${BASE.toFixed(3)}, h, aTop), ${STRIP_Z0.toFixed(3)} + uv.y * ${STRIP_D.toFixed(3)});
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

/**
 * Ray march between the q10 and q90 surfaces. Density is zero outside them, so the visible top and bottom are the
 * quantiles themselves. The slow drift only changes density inside, never the edges.
 */
export const fogMaterial = (uniforms: StripUniforms, steps: number) =>
  new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${STRIP_SAMPLE}
      uniform float uFog;
      uniform float uPull;
      uniform float uTime;
      uniform float uNight;
      uniform vec3 uSun;
      uniform vec3 uMin;
      uniform vec3 uMax;
      varying vec3 vWorld;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      float value(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      // billows that drift slowly; they shape the inside of the fog, never its top or bottom
      float billow(vec3 p) {
        vec3 q = p * vec3(1.5, 2.6, 1.8) + vec3(uTime * 0.12, 0.0, -uTime * 0.07);
        return value(q) * 0.65 + value(q * 2.3) * 0.35;
      }
      void main() {
        vec3 ro = vWorld;
        vec3 rd = normalize(vWorld - cameraPosition);
        vec3 inv = 1.0 / rd;
        vec3 t0 = (uMin - ro) * inv;
        vec3 t1 = (uMax - ro) * inv;
        vec3 far = max(t0, t1);
        float tEnd = min(far.x, min(far.y, far.z));
        if (tEnd <= 0.0) discard;
        const int STEPS = ${steps};
        float dt = tEnd / float(STEPS);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec4 acc = vec4(0.0);
        float thickest = 0.0;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * dt * (float(i) + jitter);
          float u = p.x / ${W.toFixed(1)} + 0.5;
          if (u < 0.0 || u > 1.0) continue;
          vec4 band = hours(uBand, u) * uK * uRise;
          if (p.y < band.r || p.y > band.a) continue;
          float unsure = doubt(u);
          float open = 1.0 - liftAt(u);
          thickest = max(thickest, unsure * open);
          float core = step(band.g, p.y) * step(p.y, band.b);
          float puff = billow(p);
          float density = (0.25 + 2.6 * unsure) * (1.0 + 0.5 * core) * (0.35 + 1.3 * puff) * uFog * open;
          // pulled fog gathers at its edge; the edge heights stay the quantiles
          float ahead = u * uN - uLift - 0.7;
          density *= 1.0 + uPull * 3.5 * exp(-ahead * ahead);
          float a = 1.0 - exp(-density * dt);
          float rel = clamp((p.y - band.r) / max(band.a - band.r, 1e-4), 0.0, 1.0);
          // lit from above: white crowns, slate undersides, deeper where the doubt is
          float lit = clamp(rel * 0.8 + (billow(p + uSun * 0.22) < puff ? 0.3 : 0.0), 0.0, 1.0);
          vec3 shade = mix(vec3(0.66, 0.73, 0.83), vec3(0.42, 0.50, 0.66), unsure);
          vec3 colour = mix(shade, vec3(0.995, 0.99, 0.975), lit);
          colour *= mix(vec3(1.0), vec3(0.78, 0.82, 0.93), uNight);
          acc.rgb += (1.0 - acc.a) * a * colour;
          acc.a += (1.0 - acc.a) * a;
          if (acc.a > 0.95) break;
        }
        // never fully opaque: the median surface stays readable through it
        float cap = 0.22 + 0.58 * thickest;
        gl_FragColor = acc * min(1.0, cap / max(acc.a, 1e-4));
      }`,
  });

/** Low quality: the same interval as two hatched sheets, one at q10 and one at q90. */
export const hatchMaterial = (uniforms: StripUniforms, top: boolean) =>
  new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${STRIP_SAMPLE}
      varying vec2 vUv;
      void main() {
        vUv = uv;
        float h = hours(uBand, uv.x).${top ? "a" : "r"} * uK * uRise;
        vec3 pos = vec3((uv.x - 0.5) * ${W.toFixed(1)}, h, ${STRIP_Z0.toFixed(3)} + uv.y * ${STRIP_D.toFixed(3)});
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${STRIP_SAMPLE}
      uniform float uFog;
      varying vec2 vUv;
      void main() {
        // soft sheets, denser where the range is wider
        float a = (0.1 + 0.45 * doubt(vUv.x)) * uFog * (1.0 - liftAt(vUv.x));
        gl_FragColor = vec4(${top ? "mix(vec3(0.98, 0.98, 0.97), vec3(0.68, 0.74, 0.85), doubt(vUv.x))" : "vec3(0.45, 0.55, 0.68)"}, a);
      }`,
  });
