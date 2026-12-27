// Everything on the map table. React hands it data; the frame loop hands it time.
import * as THREE from "three";
import type { Quantiles, TerrainDay } from "../api/types.ts";
import { COLS, coverage, landGrid, stripData, type LandGrid } from "../lib/grid.ts";
import { INK, PENCIL, SELL, RULE, PAPER_SHADE } from "../lib/palette.ts";
import { sampleHours, hourCentre } from "../lib/surface.ts";
import { sunPosition, sunVector } from "../lib/sun.ts";
import { dayTiny, gbp } from "../lib/format.ts";
import { BASE, D, STRIP_D, STRIP_Z0, STRIP_Z1, W, unitsPerPound, uOf, xOf, zOfRow } from "./layout.ts";
import { gridGeometry, landMaterial, landUniforms, sideMaterial, wallGeometry } from "./landMaterial.ts";
import { floatTexture, fogMaterial, hatchMaterial, stripSurfaceMaterial, stripUniforms, stripWallMaterial, writeStrip } from "./stripMaterials.ts";
import { Stroke } from "./lines.ts";
import { Battery, BATTERY_X, BATTERY_Z, GLASS_H, GLASS_Y0 } from "./battery.ts";
import { stage } from "./stage.ts";

export interface StripSpec {
  /** null: no forecast was made, so there is no fog */
  forecast: Quantiles | null;
  actual: (number | null)[] | null;
  title: string;
  wind: (number | null)[];
  solar: (number | null)[];
  /** yesterday's real prices, drawn faintly behind (game only) */
  ghost: number[] | null;
}

export interface Label { id: string; position: THREE.Vector3; text: string; kind: string; priority: number }

export class World {
  readonly group = new THREE.Group();
  readonly battery = new Battery();
  private land = landUniforms();
  private strip = stripUniforms();
  private grid: LandGrid | null = null;
  private landGroup = new THREE.Group();
  private stripGroup = new THREE.Group();
  private fog: THREE.Mesh;
  private sea: THREE.ShaderMaterial;
  private sheets: THREE.Mesh[];
  private volume: boolean;
  private landMesh: THREE.Mesh | null = null;
  private wallMesh: THREE.Mesh | null = null;
  private strokes = {
    q10: new Stroke(PENCIL, 2.2, 0.13), q90: new Stroke(PENCIL, 2.2, 0.13),
    q25: new Stroke(PENCIL, 1, 0, 0.55), q75: new Stroke(PENCIL, 1, 0, 0.55),
    q50: new Stroke(PENCIL, 2.6), actual: new Stroke(INK, 3.6), ghost: new Stroke(RULE, 2.4, 0, 0.8),
  };
  private flags = new THREE.Group();
  private landShadow = { value: 1 };
  private stripShadow = { value: 0 };
  private planted = new Map<number, { flag: THREE.Group; born: number }>();
  private marks = new THREE.Group();
  private pin = new THREE.Group();
  private spec: StripSpec | null = null;
  private drawnLift = -1;
  private k = 0.01;
  private selected = -1;
  private stripLabels: Label[] = [];
  private landLabels: Label[] = [];
  private pinLabel: Label | null = null;
  onLabels: () => void = () => {};

  /** fogSteps 0 is low quality: two hatched sheets stand in for the fog volume. */
  constructor(fogSteps: number) {
    this.volume = fogSteps > 0;
    const stripWalls = new THREE.Mesh(wallGeometry(288, 1), stripWallMaterial(this.strip));
    const surface = gridGeometry(288, 2);
    this.stripGroup.add(new THREE.Mesh(surface, stripSurfaceMaterial(this.strip)), stripWalls);
    this.fog = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), fogMaterial(this.strip, Math.max(fogSteps, 1)));
    this.fog.renderOrder = 4;
    this.sheets = [false, true].map((top) => new THREE.Mesh(surface, hatchMaterial(this.strip, top)));
    this.stripGroup.add(...this.sheets);
    for (const mesh of this.stripGroup.children) mesh.frustumCulled = false;
    this.stripGroup.add(this.fog, ...Object.values(this.strokes).map((s) => s.line), this.flags);

    this.sea = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uNight: this.land.uNight, uRise: this.land.uRise },
      transparent: true, depthWrite: false,
      vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `uniform float uTime; uniform float uNight; uniform float uRise; varying vec3 vW;
        void main(){
          float wave = sin(vW.x * 9.0 + sin(vW.z * 3.0 + uTime * 0.7) * 2.0) * sin(vW.z * 17.0 + uTime * 0.9);
          float crest = smoothstep(0.82, 0.98, wave);
          vec3 c = mix(vec3(0.42,0.68,0.73), vec3(0.93,0.97,0.96), crest);
          gl_FragColor = vec4(c * mix(1.0, 0.7, uNight), (0.5 + crest * 0.25) * smoothstep(0.0, 0.6, uRise));
        }`,
    });
    const water = (z0: number, depth: number, into: THREE.Group) => {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(W, depth), this.sea);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(0, 0.002, z0 + depth / 2);
      plane.renderOrder = 2;
      into.add(plane);
    };
    water(-D / 2, D, this.landGroup);
    water(STRIP_Z0, STRIP_D, this.stripGroup);

    this.group.add(this.table(), this.landGroup, this.stripGroup, this.battery.group, this.marks, this.pin, this.lights());
    this.buildPin();
  }

  private lights() {
    const g = new THREE.Group();
    const sun = new THREE.DirectionalLight("#fff3dd", 2.1);
    sun.position.set(-4, 9, 8);
    g.add(new THREE.HemisphereLight("#eef4ff", "#b9a582", 1.6), sun);
    return g;
  }

  /** The table under the map: soft shadows where the two blocks stand. */
  private table() {
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uColour: { value: new THREE.Color(PAPER_SHADE).convertLinearToSRGB() }, uLand: this.landShadow, uStrip: this.stripShadow },
      vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `uniform vec3 uColour; uniform float uLand; uniform float uStrip; varying vec3 vW;
        float box(vec2 p, vec2 c, vec2 h){ vec2 d = abs(p - c) - h; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
        void main(){
          float d = min(uLand > 0.5 ? box(vW.xz, vec2(0.0), vec2(${(W / 2).toFixed(2)}, ${(D / 2).toFixed(2)})) : 9.0,
                        uStrip > 0.5 ? box(vW.xz, vec2(0.0, ${(STRIP_Z0 + STRIP_D / 2).toFixed(3)}), vec2(${(W / 2).toFixed(2)}, ${(STRIP_D / 2).toFixed(3)})) : 9.0);
          float shadow = 0.24 * (1.0 - smoothstep(-0.1, 0.9, d));
          float sheet = 1.0 - smoothstep(9.0, 17.0, length((vW.xz - vec2(0.5, 2.0)) * vec2(1.0, 0.85)));
          gl_FragColor = vec4(mix(uColour, vec3(0.25,0.21,0.14), shadow), max(sheet * 0.92, shadow));
        }`,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), material);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = BASE - 0.01;
    plane.renderOrder = -1;
    return plane;
  }

  private buildPin() {
    const red = new THREE.MeshStandardMaterial({ color: SELL, roughness: 0.4 });
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.75, 8), new THREE.MeshStandardMaterial({ color: INK }));
    needle.position.y = 0.375;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), red);
    head.position.y = 0.8;
    this.pin.add(needle, head);
    // the pin is read through the fog
    for (const mesh of [needle, head]) {
      mesh.renderOrder = 6;
      (mesh.material as THREE.MeshStandardMaterial).depthTest = false;
      (mesh.material as THREE.MeshStandardMaterial).transparent = true;
    }
    this.pin.visible = false;
  }

  setPriceScale(priceMax: number) {
    this.k = unitsPerPound(priceMax);
    this.land.uK.value = this.k;
    this.strip.uK.value = this.k;
  }

  setLand(days: TerrainDay[]) {
    this.grid = landGrid(days);
    const { data, rows } = this.grid;
    this.land.uData.value?.dispose();
    this.land.uData.value = floatTexture(data, COLS, rows);
    this.land.uRows.value = rows;
    for (const mesh of [this.landMesh, this.wallMesh]) {
      if (!mesh) continue;
      this.landGroup.remove(mesh);
      mesh.geometry.dispose();
    }
    const sz = Math.min(360, Math.max(120, rows * 6));
    this.landMesh = new THREE.Mesh(gridGeometry(288, sz), landMaterial(this.land));
    this.wallMesh = new THREE.Mesh(wallGeometry(288, sz), sideMaterial(this.land));
    this.landMesh.frustumCulled = this.wallMesh.frustumCulled = false;
    this.landGroup.add(this.landMesh, this.wallMesh);
    this.axisLabels();
    this.select(this.selected);
  }

  showLand(visible: boolean) {
    this.landGroup.visible = visible;
    this.landShadow.value = visible ? 1 : 0;
    this.onLabels();
  }

  private axisLabels() {
    const { days, rows } = this.grid!;
    const labels: Label[] = [];
    const every = Math.max(7, Math.ceil(rows / 9));
    for (let r = rows - 1; r >= 0; r -= every) {
      labels.push({ id: `day-${r}`, position: new THREE.Vector3(-W / 2 - 0.25, BASE, zOfRow(r, rows)), text: dayTiny(days[r].day), kind: "axis axis-left", priority: 2 });
    }
    this.landLabels = labels;
  }

  select(row: number) {
    this.selected = row;
    this.land.uSelected.value = row;
    this.marks.children.filter((c) => c.name === "spot").forEach((c) => this.marks.remove(c));
    this.landLabels = this.landLabels.filter((l) => !l.id.startsWith("spot"));
    const day = this.grid?.days[row];
    if (day) {
      const known = day.actual.map((v, i) => [v, i] as const).filter((x): x is readonly [number, number] => x[0] !== null);
      const sorted = [...known].sort((a, b) => a[0] - b[0]);
      for (const [kind, spot] of [["low", sorted[0]], ["high", sorted[sorted.length - 1]]] as const) {
        const [price, i] = spot;
        const position = new THREE.Vector3(xOf(hourCentre(i, day.actual.length)), Math.max(price * this.k, 0) + 0.03, zOfRow(row, this.grid!.rows));
        this.landLabels.push({ id: `spot-${kind}`, position, text: `▲ ${kind === "high" ? "high" : "low"} ${gbp(price)}`, kind: "spot", priority: 6 });
      }
    }
    this.onLabels();
  }

  setStrip(spec: StripSpec | null) {
    this.spec = spec;
    this.drawnLift = -1;
    this.flags.clear();
    this.planted.clear();
    this.stripGroup.visible = spec !== null;
    this.stripShadow.value = spec ? 1 : 0;
    if (!spec) {
      this.stripLabels = [];
      this.marks.clear();
      this.onLabels();
      return;
    }
    const prices = spec.forecast ?? flatForecast(spec.actual);
    const data = stripData(prices, spec.actual);
    writeStrip(this.strip, data);
    this.fog.visible = spec.forecast !== null && this.volume;
    for (const sheet of this.sheets) sheet.visible = spec.forecast !== null && !this.volume;
    const top = Math.max(...prices.q90, 1) * this.k + 0.02;
    const bottom = Math.min(...prices.q10, 0) * this.k;
    this.fog.scale.set(W, top - bottom, STRIP_D);
    // a hair in front of the cut face, so that the whole q10 to q90 section shows there
    this.fog.position.set(0, (top + bottom) / 2, STRIP_Z0 + STRIP_D / 2 + 0.008);
    this.strip.uMin.value.set(-W / 2, bottom, STRIP_Z0 + 0.008);
    this.strip.uMax.value.set(W / 2, top, STRIP_Z1 + 0.008);
    const front = STRIP_Z1 + 0.015;
    for (const q of ["q10", "q25", "q50", "q75", "q90"] as const) {
      this.strokes[q].set(spec.forecast ? this.profile(spec.forecast[q], front) : []);
    }
    this.strokes.ghost.set(spec.ghost ? this.profile(spec.ghost, STRIP_Z0 - 0.5) : []);
    this.stripMarks(spec);
    const n = prices.q50.length;
    const peak = prices.q90.indexOf(Math.max(...prices.q90));
    this.stripLabels = [
      { id: "strip-title", position: new THREE.Vector3(-W / 2, BASE, STRIP_Z1 + 1.35), text: spec.title, kind: "strip-title", priority: 9 },
      ...[0, 6, 12, 18, n - 1].map((i) => ({ id: `hour-${i}`, position: new THREE.Vector3(xOf(hourCentre(i, n)), BASE, STRIP_Z1 + 0.95), text: `${String((i + 23) % 24).padStart(2, "0")}h`, kind: "axis", priority: 3 })),
    ];
    if (spec.forecast) {
      this.stripLabels.push({ id: "fog-name", position: new THREE.Vector3(xOf(hourCentre(peak, n)) + 0.1, prices.q90[peak] * this.k + 0.25, front), text: "fog: where the AI expects the price", kind: "water", priority: 7 });
    }
    if (spec.ghost) {
      this.stripLabels.push({ id: "ghost-name", position: new THREE.Vector3(xOf(0.08), spec.ghost[2] * this.k + 0.2, STRIP_Z0 - 0.5), text: "yesterday, real", kind: "water", priority: 6 });
    }
    this.onLabels();
  }

  /** A price profile across the hours, following the same interpolation as the shaders. */
  private profile(values: number[], z: number, upTo = 1): number[] {
    const out: number[] = [];
    const n = values.length;
    for (let i = 0; i <= 240; i++) {
      const u = i / 240;
      if (u > upTo + 1e-6) break;
      out.push(xOf(u), sampleHours(values, n, u, this.strip.uStep.value > 0.5) * this.k + 0.012, z);
    }
    return out;
  }

  /** Ground on the margin in front of the strip: wind strokes and a wash of solar. */
  private stripMarks(spec: StripSpec) {
    this.marks.clear();
    const n = spec.wind.length;
    if (!n) return;
    const sunMax = Math.max(...spec.solar.map((v) => v ?? 0), 1);
    const wash = new THREE.MeshBasicMaterial({ color: "#E9B93C", transparent: true, opacity: 0.55 });
    const wind: number[] = [];
    spec.wind.forEach((speed, i) => {
      const x = xOf(hourCentre(i, n));
      const solar = spec.solar[i] ?? 0;
      if (solar > 1) {
        const depth = (solar / sunMax) * 0.36;
        const bar = new THREE.Mesh(new THREE.PlaneGeometry((W / n) * 0.78, depth), wash);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(x, BASE + 0.004, STRIP_Z1 + 0.1 + depth / 2);
        this.marks.add(bar);
      }
      if (speed === null) return;
      const len = Math.min(speed, 20) * 0.028;
      for (const row of [0, 1]) {
        const z = STRIP_Z1 + 0.56 + row * 0.13;
        const dx = (row - 0.5) * 0.08;
        wind.push(x - len / 2 + dx, BASE + 0.01, z, x + len / 2 + dx, BASE + 0.01, z - len * 0.18);
      }
    });
    const strokes = new THREE.BufferGeometry();
    strokes.setAttribute("position", new THREE.Float32BufferAttribute(wind, 3));
    this.marks.add(new THREE.LineSegments(strokes, new THREE.LineBasicMaterial({ color: PENCIL, transparent: true, opacity: 0.8 })));
  }

  /** Lines, flags and labels that follow the lifting fog. */
  private drawLift() {
    const spec = this.spec;
    if (!spec) return;
    const lift = Math.round(stage.lift * 8) / 8;
    if (lift === this.drawnLift) return;
    if (this.fogGone(lift) !== this.fogGone(this.drawnLift)) this.onLabels();
    this.drawnLift = lift;
    const front = STRIP_Z1 + 0.03;
    const actual = spec.actual;
    const n = actual?.length ?? 0;
    // Without forecast there is nothing to lift: the real line shows in full.
    const shown = spec.forecast ? lift : n;
    this.strokes.actual.set(actual && actual.every((v) => v !== null) ? this.profile(actual as number[], front, shown / n) : []);
    if (!spec.forecast || !actual) return;
    const { outside } = coverage(spec.forecast, actual);
    for (const i of outside) {
      const planted = this.planted.get(i);
      if (i + 0.5 > lift) {
        if (planted) {
          this.flags.remove(planted.flag);
          this.planted.delete(i);
        }
      } else if (!planted) {
        const flag = makeFlag();
        flag.position.set(xOf(hourCentre(i, n)), (actual[i] as number) * this.k, front);
        this.flags.add(flag);
        this.planted.set(i, { flag, born: performance.now() });
      }
    }
  }

  /** Flags spring up as the fog passes them. Returns true while one is still moving. */
  private springFlags(still: boolean): boolean {
    let moving = false;
    const now = performance.now();
    for (const { flag, born } of this.planted.values()) {
      const t = still ? 1 : Math.min(1, (now - born) / 700);
      moving ||= t < 1;
      const s = 1 - Math.exp(-6 * t) * Math.cos(11 * t) * (1 - t);
      flag.scale.set(1, Math.max(0.01, s), 1);
    }
    return moving;
  }

  /** Battery cable and level for an hour of a plan, as shares of capacity and power. */
  setBattery(share: number, flow: number, warm = false) {
    this.battery.set(share, flow, warm);
  }

  batteryLabels(capacity: number): Label[] {
    const name: Label = { id: "battery", position: new THREE.Vector3(BATTERY_X, GLASS_Y0 + GLASS_H + 0.75, BATTERY_Z), text: "Pretend battery", kind: "spot", priority: 8 };
    return [name, ...[0, 0.5, 1].map((f) => ({
      id: `mwh-${f}`, position: new THREE.Vector3(BATTERY_X + 0.66, GLASS_Y0 + GLASS_H * f, BATTERY_Z),
      text: `${(capacity * f).toFixed(1)}${f === 1 ? " MWh" : ""}`, kind: "axis axis-right", priority: 4,
    }))];
  }

  /** With (almost) every hour uncovered there is no fog left to name. */
  private fogGone(lift = stage.lift): boolean {
    return lift >= (this.spec?.forecast?.q50.length ?? 24) - 1;
  }

  labels(capacity: number): Label[] {
    return [
      ...(this.landGroup.visible ? this.landLabels : []),
      ...(this.fogGone() ? this.stripLabels.filter((l) => l.id !== "fog-name") : this.stripLabels),
      ...this.batteryLabels(capacity),
      ...(this.pinLabel ? [this.pinLabel] : []),
    ];
  }

  setPin(at: { x: number; y: number; z: number } | null, text = "") {
    this.pin.visible = at !== null;
    if (at) this.pin.position.set(at.x, at.y, at.z);
    this.pinLabel = at ? { id: "pin", position: new THREE.Vector3(at.x, at.y + 1.05, at.z), text, kind: "pin", priority: 10 } : null;
    this.onLabels();
  }

  /** Where a view ray meets the forecast strip or its fog: the fraction of the day under the pointer. */
  stripHit(ray: THREE.Ray): { u: number; z: number } | null {
    const top = this.spec?.forecast?.q90 ?? (this.spec?.actual as number[] | null | undefined);
    if (!this.stripGroup.visible || !top) return null;
    const p = new THREE.Vector3();
    for (let t = 2; t < 60; t += 0.05) {
      ray.at(t, p);
      const u = uOf(p.x);
      if (u < 0 || u > 1 || p.z < STRIP_Z0 || p.z > STRIP_Z1 + 0.3) continue;
      const height = top[Math.min(top.length - 1, Math.floor(u * top.length))] * this.k;
      if (p.y <= height + 0.25 && p.y > BASE) return { u, z: p.z };
    }
    return null;
  }

  /** A point just above the fog at u, for the drag handle. */
  fogTop(u: number): THREE.Vector3 {
    const q90 = this.spec?.forecast?.q90 ?? [0];
    const i = Math.min(q90.length - 1, Math.max(0, Math.floor(u * q90.length)));
    return new THREE.Vector3(xOf(u), q90[i] * this.k * stage.rise + 0.55, STRIP_Z1);
  }

  setPull(amount: number) {
    this.strip.uPull.value = amount;
  }

  /** Height of the drawn ground at an hour of a land row or of the strip. */
  landPoint(row: number, hour: number) {
    const day = this.grid?.days[row];
    const v = day?.actual[hour];
    if (!day || v === null || v === undefined) return null;
    return { x: xOf(hourCentre(hour, day.actual.length)), y: v * this.k * stage.rise, z: zOfRow(row, this.grid!.rows), price: v };
  }

  stripPoint(hour: number, revealed: boolean) {
    const spec = this.spec;
    if (!spec) return null;
    const n = (spec.forecast?.q50 ?? spec.actual ?? []).length;
    if (hour >= n) return null;
    const lifted = revealed || !spec.forecast;
    const v = lifted ? spec.actual?.[hour] : spec.forecast?.q50[hour];
    return { x: xOf(hourCentre(hour, n)), y: (v ?? spec.forecast?.q50[hour] ?? 0) * this.k, z: STRIP_Z0 + STRIP_D * 0.55 };
  }

  /** March a view ray against the heights to find the hour under the pointer. */
  pick(ray: THREE.Ray): { where: "land" | "strip"; row: number; hour: number } | null {
    const p = new THREE.Vector3();
    for (let t = 2; t < 60; t += 0.04) {
      ray.at(t, p);
      const u = uOf(p.x);
      if (u < 0 || u > 1) continue;
      if (this.spec && p.z >= STRIP_Z0 && p.z <= STRIP_Z1) {
        const values = this.spec.forecast?.q50 ?? (this.spec.actual as number[] | null);
        if (values && p.y <= (this.spec.forecast ? this.spec.forecast.q90 : values)[Math.min(values.length - 1, Math.floor(u * values.length))] * this.k) {
          return { where: "strip", row: -1, hour: Math.min(values.length - 1, Math.floor(u * values.length)) };
        }
      }
      if (this.grid && this.landGroup.visible && Math.abs(p.z) <= D / 2) {
        const rows = this.grid.rows;
        const row = Math.min(rows - 1, Math.max(0, Math.floor((p.z / D + 0.5) * rows)));
        const values = this.grid.days[row]?.actual;
        if (!values) continue;
        const hour = Math.min(values.length - 1, Math.floor(u * values.length));
        if (p.y <= (values[hour] ?? 0) * this.k * stage.rise) return { where: "land", row, hour };
      }
    }
    return null;
  }

  setSun(utcMs: number) {
    const sun = sunPosition(utcMs);
    const v = sunVector(sun);
    const night = THREE.MathUtils.clamp((1 - sun.elevation) / 5, 0, 1);
    for (const u of [this.land, this.strip]) {
      u.uSun.value.set(v[0], v[1], v[2]);
      u.uNight.value = night;
    }
    return sun;
  }

  setQuality(high: boolean, stepped: boolean) {
    this.land.uShadows.value = high ? 1 : 0;
    this.land.uStep.value = this.strip.uStep.value = stepped ? 1 : 0;
    this.drawnLift = -1;
  }

  resize(width: number, height: number) {
    for (const s of Object.values(this.strokes)) s.resize(width, height);
  }

  /** Returns true while something still moves. */
  update(dt: number, time: number, still: boolean): boolean {
    this.land.uRise.value = stage.rise;
    this.land.uDraw.value = stage.draw;
    this.strip.uRise.value = stage.rise;
    this.strip.uFog.value = stage.fog;
    this.strip.uLift.value = stage.lift;
    if (!still) {
      this.strip.uTime.value = time;
      this.sea.uniforms.uTime.value = time;
    }
    const linesShown = stage.rise > 0.95 && stage.fog > 0.5;
    for (const [name, s] of Object.entries(this.strokes)) if (name !== "ghost") s.line.visible = linesShown && s.has;
    this.drawLift();
    const springing = this.springFlags(still);
    return this.battery.update(dt, time) || springing;
  }
}

function makeFlag() {
  const flag = new THREE.Group();
  const red = new THREE.MeshBasicMaterial({ color: SELL, side: THREE.DoubleSide });
  const staff = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.72, 0.035), red);
  staff.position.y = 0.36;
  const cloth = new THREE.Mesh(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0.72, 0, 0.36, 0.59, 0, 0, 0.46, 0], 3)), red);
  flag.add(staff, cloth);
  return flag;
}

/** A day without a forecast: the strip shows only what happened. */
function flatForecast(actual: (number | null)[] | null): Quantiles {
  const v = (actual ?? Array<number | null>(24).fill(0)).map((x) => x ?? 0);
  return { q05: v, q10: v, q25: v, q50: v, q75: v, q90: v, q95: v };
}
