import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import gsap from "gsap";
import * as THREE from "three";
import { useGame } from "../state/game.ts";
import { isPhone, selectedForecast, useStore, type State } from "../state/store.ts";
import { simulate } from "../lib/battery.ts";
import { dayShort, gbp } from "../lib/format.ts";
import { daylight } from "../lib/sun.ts";
import { World, type StripSpec } from "./world.ts";
import { Rig } from "./rig.ts";
import { LabelLayer } from "./labels.ts";
import { animate, stage, wake } from "./stage.ts";
import { gameScale, STRIP_Z1 } from "./layout.ts";

/** A drag along the strip, in progress. */
const drag = { mode: null as "fog" | "scrub" | null, z: STRIP_Z1, target: 0, pull: 0 };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The sun for the chosen hour. In the game only the month is known, so it is taken from mid-month. */
function sunTime(): number | null {
  const s = useStore.getState();
  const g = useGame.getState();
  if (s.view === "game" && g.game) {
    const month = Math.max(0, MONTHS.indexOf(g.game.hint.month));
    const hour = g.phase === "placing" || g.phase === "sending" ? g.cursor : Math.max(0, g.shown - 1);
    return Date.UTC(2026, month, 15, hour - (month > 2 && month < 10 ? 2 : 1), 30);
  }
  const at = s.days[s.dayIndex]?.hours[s.hour];
  return at ? Date.parse(at) + 1800000 : null;
}

function stripSpec(): StripSpec | null {
  const s = useStore.getState();
  if (s.view === "game") {
    const { game, result } = useGame.getState();
    if (!game) return null;
    return {
      forecast: game.hint.forecast,
      actual: result?.actual ?? null,
      title: result && useGame.getState().phase === "result" ? `It was ${dayShort(result.day)}` : `A hidden ${game.hint.weekday} in ${game.hint.month}`,
      wind: game.hint.wind_ms, solar: game.hint.solar_mw, ghost: game.hint.yesterday,
    };
  }
  const day = s.days[s.dayIndex];
  if (!day) return null;
  const forecast = selectedForecast(s);
  const settled = day.actual.some((v) => v !== null);
  return {
    forecast,
    actual: day.actual,
    title: !forecast ? `${dayShort(day.day)}: no forecast was made for this day` : settled ? `${dayShort(day.day)}: forecast and result` : `${dayShort(day.day)}: forecast, prices not out`,
    wind: day.wind_ms, solar: day.solar_mw, ghost: null,
  };
}

/** The highest price drawn in the game so far: the forecast range, yesterday, and the real day once it is played. */
function gameMax(): number {
  const { game, result } = useGame.getState();
  return game ? Math.max(...game.hint.forecast.q90, ...game.hint.yesterday, ...(result?.actual ?? [])) : 0;
}

/** The highest price on the loaded sheet sets the height scale, one scale for every day of it. */
function sheetMax(days: State["days"]): number {
  return Math.max(100, ...days.flatMap((d) => [...d.actual.map((v) => v ?? 0), ...(d.forecast?.q90 ?? [])]));
}

type Refs = { labelRoot: React.RefObject<HTMLDivElement | null>; handle: React.RefObject<HTMLButtonElement | null> };

function hoursShown() {
  const s = useStore.getState();
  return s.days[s.dayIndex]?.hours.length ?? 24;
}

/** Let go of the fog: past most of the day it finishes the job, otherwise it stays where it was left. */
function letGo() {
  if (drag.mode === "fog") {
    const n = hoursShown();
    if (drag.target > n * 0.82) {
      animate({ lift: n }, 0.7);
      useStore.getState().set({ lifted: true });
    } else useStore.getState().set({ lifted: false });
  }
  drag.mode = null;
  wake(900);
}

function Table({ labelRoot, handle }: Refs) {
  const camera = useThree((t) => t.camera) as THREE.PerspectiveCamera;
  const gl = useThree((t) => t.gl);
  const size = useThree((t) => t.size);
  const invalidate = useThree((t) => t.invalidate);
  const high = useStore((s) => s.quality === "high");
  const world = useMemo(() => new World(high ? 36 : 0), [high]);
  const refs = useRef<{ rig: Rig; labels: LabelLayer; dirtyLabels: boolean; frames: number[]; opening: gsap.core.Timeline | null } | null>(null);
  const view = useStore((s) => s.view);

  // one-time wiring
  useEffect(() => {
    stage.invalidate = invalidate;
    const rig = new Rig(camera, gl.domElement);
    const labels = new LabelLayer(labelRoot.current!);
    const r = { rig, labels, dirtyLabels: true, frames: [] as number[], opening: null as gsap.core.Timeline | null };
    refs.current = r;
    world.onLabels = () => { r.dirtyLabels = true; wake(100); };
    (window as unknown as { __gt: unknown }).__gt = {
      renderer: () => {
        const ctx = gl.getContext();
        const ext = ctx.getExtension("WEBGL_debug_renderer_info");
        return String(ctx.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : ctx.RENDERER));
      },
      info: () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles }),
      wake: (ms: number) => wake(ms),
      stage,
    };

    /** Bring the stores onto the map. */
    let last: Partial<State> & { game?: unknown; result?: unknown } = {};
    let marked: string | null = null;
    const sync = () => {
      const s = useStore.getState();
      const g = useGame.getState();
      if (last.days !== s.days && s.days.length) world.setLand(s.days);
      if (last.quality !== s.quality || last.stepped !== s.stepped) {
        world.setQuality(s.quality === "high", s.stepped);
        last = { ...last, view: undefined };
      }
      const inGame = s.view === "game";
      if (s.days.length && (last.days !== s.days || last.view !== s.view || last.game !== g.game || last.result !== g.result)) {
        world.setPriceScale(inGame ? gameScale(sheetMax(s.days), gameMax()) : sheetMax(s.days));
      }
      if (last.view !== s.view) world.showLand(!inGame);
      if (last.view !== s.view || (last as { phase?: string }).phase !== g.phase || last.days !== s.days || last.dayIndex !== s.dayIndex || last.detail !== s.detail || last.model !== s.model || last.game !== g.game || last.result !== g.result || last.stepped !== s.stepped) {
        world.setStrip(stripSpec());
        if (!inGame && !selectedForecast(s)) stage.lift = s.days[s.dayIndex]?.hours.length ?? 24;
        marked = null;
      }
      // the red line of the day shown, once every hour of it is uncovered
      const chosen = s.days[s.dayIndex];
      const open = !inGame && chosen && (!selectedForecast(s) || s.revealed >= chosen.hours.length) ? chosen.day : "";
      if (!inGame && chosen && marked !== open) {
        marked = open;
        world.select(s.days.filter((d) => d.actual.some((v) => v !== null)).findIndex((d) => d.day === open));
      }
      // sun
      const at = sunTime();
      if (at !== null) {
        const sun = world.setSun(at);
        document.documentElement.dataset.sky = daylight(sun.elevation);
      }
      // battery
      if (s.meta) {
        const p = s.meta.battery;
        let plan: { charge_mw: number[]; discharge_mw: number[]; soc_mwh: number[] } | null = null;
        let hour = s.hour;
        if (inGame) {
          if (g.game && (g.phase === "placing" || g.phase === "sending")) { plan = simulate(g.actions, g.game.battery); hour = g.cursor; }
          else if (g.result) { plan = g.result.you; hour = g.shown - 1; }
        } else if (s.detail) plan = s.detail.plan;
        const soc = plan?.soc_mwh[hour] ?? 0;
        const flow = plan ? ((plan.charge_mw[hour] ?? 0) - (plan.discharge_mw[hour] ?? 0)) / p.power_mw : 0;
        world.setBattery(soc / p.energy_mwh, s.reduced ? Math.sign(flow) * Math.min(Math.abs(flow), 1) : flow, flow > 0);
      }
      // pin
      const day = s.days[s.dayIndex];
      if (inGame) {
        const hourAt = g.phase === "placing" ? g.cursor : -1;
        const point = hourAt >= 0 ? world.stripPoint(hourAt, false) : null;
        world.setPin(point, g.game && point ? `${g.game.labels_uk[hourAt]} · forecast ${gbp(g.game.hint.forecast.q50[hourAt])}` : "");
      } else if (day && !s.opening) {
        if (s.hover?.where === "land") {
          const point = world.landPoint(s.hover.day, s.hover.hour);
          const rows = s.days.filter((d) => d.actual.some((v) => v !== null));
          const d = rows[s.hover.day];
          world.setPin(point, point && d ? `${dayShort(d.day)} ${d.labels_uk[s.hover.hour]} · ${gbp(point.price)}` : "");
        } else {
          const f = selectedForecast(s);
          // the same truth as the notes: a real price is written only once its hour is uncovered
          const lifted = !f || s.hour < s.revealed;
          const point = world.stripPoint(s.hour, lifted);
          const real = day.actual[s.hour];
          const text = lifted ? gbp(real) : f ? `${gbp(f.q50[s.hour])} (${gbp(f.q10[s.hour])} to ${gbp(f.q90[s.hour])})` : "";
          world.setPin(point, point ? `${day.labels_uk[s.hour]} · ${text}` : "");
        }
      } else world.setPin(null);
      last = { ...s, game: g.game, result: g.result, ...{ phase: g.phase } };
      wake(200);
    };
    sync();
    const offS = useStore.subscribe(sync);
    const offG = useGame.subscribe(sync);
    return () => { offS(); offG(); rig.controls.dispose(); r.opening?.kill(); };
  }, [world, camera, gl, invalidate, labelRoot]);

  // the labels of a new world group
  useEffect(() => { if (refs.current) refs.current.dirtyLabels = true; }, [world]);

  // camera and view size
  const status = useStore((s) => s.status);
  const phone = isPhone();
  useEffect(() => {
    camera.fov = 30;
    // leave room for the field notes on the right of a wide screen
    const shift = !phone && size.width > 1100 && view !== "how" ? 10 : 0;
    camera.setViewOffset(size.width, size.height, shift, phone ? 0 : Math.round(size.height * 0.02), size.width, size.height);
    camera.updateProjectionMatrix();
    world.resize(size.width, size.height);
    const rig = refs.current?.rig;
    if (!rig || useStore.getState().opening) return;
    const pose = view === "how" ? "plate" : view === "game" ? (phone ? "phoneGame" : "game") : phone ? "phone" : "home";
    rig.go(pose, useStore.getState().reduced ? 0 : 0.9);
    stage.rise = 1;
    if (view === "how") animate({ rise: 0.12 }, 0.8);
  }, [view, size.width, size.height, camera, world, phone, status]);

  // the demo, once the data is here: the sheet rises and the fog lifts off a real past day by itself
  const opening = useStore((s) => s.opening && s.status === "ready");
  useEffect(() => {
    const r = refs.current;
    if (!r || !opening) return;
    const store = useStore.getState();
    const n = hoursShown();
    const home = phone ? "phone" : "home";
    const day = store.days[store.dayIndex];
    const settled = Boolean(day?.forecast) && day.actual.every((v) => v !== null);
    const end = () => useStore.getState().set({ opening: false, ...(settled ? { lifted: true } : {}) });
    if (store.reduced) {
      stage.rise = stage.draw = stage.fog = 1;
      stage.lift = settled ? n : 0;
      r.rig.go(home, 0);
      useStore.setState({ revealed: settled ? n : 0 });
      end();
      return;
    }
    stage.rise = 0;
    stage.draw = 0;
    stage.fog = 0;
    stage.lift = 0;
    r.rig.go(phone ? "low" : "start", 0);
    r.rig.go(home, 2.2);
    const tl = gsap.timeline({ onUpdate: () => wake(100), onComplete: end });
    r.opening = tl;
    tl.to(stage, { draw: 1, duration: 0.6, ease: "none" }, 0)
      .to(stage, { rise: 1, duration: 1.3, ease: "power2.out" }, 0.1)
      .to(stage, { fog: 1, duration: 0.5 }, 0.8);
    if (settled) tl.to(stage, { lift: n, duration: 3.2, ease: "power1.inOut" }, 1.2);
    // any click or key hands over at once
    const skip = () => {
      if (tl.progress() >= 1) return;
      tl.progress(1);
      r.rig.go(home, 0.4);
    };
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [opening, phone]);

  // drag along the strip: pull the fog off, or run along the ridge hour by hour
  useEffect(() => {
    const el = gl.domElement;
    const grip = handle.current!;
    const ray = new THREE.Raycaster();
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
    const point = new THREE.Vector3();
    const cast = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1), camera);
      return ray.ray;
    };
    const along = (e: PointerEvent) => {
      plane.constant = -drag.z;
      return cast(e).intersectPlane(plane, point) ? Math.min(0.999, Math.max(0, point.x / 12 + 0.5)) : null;
    };
    const begin = (e: PointerEvent) => {
      const s = useStore.getState();
      if (s.view !== "atlas" || e.button > 0) return;
      const onGrip = e.target === grip;
      if (!onGrip && e.target !== el) return;
      const hit = onGrip ? { u: stage.lift / hoursShown(), z: STRIP_Z1 } : world.stripHit(cast(e));
      if (!hit) return;
      const day = s.days[s.dayIndex];
      const n = hoursShown();
      const liftable = selectedForecast(s) && day.actual.some((v) => v !== null);
      drag.mode = onGrip || (liftable && hit.u * n > stage.lift - 1) ? "fog" : "scrub";
      drag.z = hit.z;
      drag.target = stage.lift;
      if (refs.current) refs.current.rig.controls.enabled = false;
      refs.current?.rig.stop();
      if (drag.mode === "scrub") s.set({ hour: Math.floor(hit.u * n), hover: null });
      e.preventDefault();
      wake(600);
    };
    const move = (e: PointerEvent) => {
      if (!drag.mode) return;
      const u = along(e);
      if (u === null) return;
      const n = hoursShown();
      const hour = Math.min(n - 1, Math.floor(u * n));
      if (drag.mode === "fog") drag.target = Math.min(n, Math.max(0, u * n + 0.6));
      const s = useStore.getState();
      if (s.hour !== hour) s.set({ hour, hover: null });
      wake(600);
    };
    const finish = () => {
      if (refs.current) refs.current.rig.controls.enabled = true;
      if (drag.mode) letGo();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const n = hoursShown();
      const next = Math.min(n, Math.max(0, Math.round(stage.lift) + (e.key === "ArrowRight" ? 1 : -1)));
      animate({ lift: next }, 0.2);
      useStore.getState().set({ lifted: next === n });
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("pointerdown", begin, { capture: true });
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    grip.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", begin, { capture: true });
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      grip.removeEventListener("keydown", key);
    };
  }, [world, camera, gl, handle]);

  // camera commands from the interface
  useEffect(() => {
    const reset = () => refs.current?.rig.go(useStore.getState().view === "game" ? "game" : phone ? "phone" : "home", useStore.getState().reduced ? 0 : 0.9);
    const pose = (e: Event) => refs.current?.rig.go((e as CustomEvent).detail, useStore.getState().reduced ? 0 : 0.9);
    window.addEventListener("gt-reset", reset);
    window.addEventListener("gt-pose", pose);
    return () => { window.removeEventListener("gt-reset", reset); window.removeEventListener("gt-pose", pose); };
  }, [phone]);

  // pointer: hover pins an hour, click chooses it, double-click lands on the day
  useEffect(() => {
    const el = gl.domElement;
    const ray = new THREE.Raycaster();
    let down = { x: 0, y: 0 };
    let queued: PointerEvent | null = null;
    const under = (e: MouseEvent) => {
      const box = el.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1), camera);
      return world.pick(ray.ray);
    };
    const move = (e: PointerEvent) => {
      if (e.buttons && e.pointerType !== "touch") return;
      const first = queued === null;
      queued = e;
      if (!first) return;
      requestAnimationFrame(() => {
        const hit = queued && under(queued);
        queued = null;
        const s = useStore.getState();
        if (s.view !== "atlas" || s.opening) return;
        if (!hit) { if (s.hover) s.set({ hover: null }); return; }
        if (s.hover?.where === hit.where && s.hover.hour === hit.hour && s.hover.day === hit.row) return;
        s.set({ hover: { where: hit.where, day: hit.row, hour: hit.hour }, ...(hit.where === "strip" ? { hour: hit.hour } : {}) });
      });
    };
    const press = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const click = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const hit = under(e);
      const s = useStore.getState();
      if (!hit) return;
      if (s.view === "game") { useGame.getState().cycle(hit.hour); return; }
      if (hit.where === "strip") { s.setHour(hit.hour); return; }
      const priced = s.days.filter((d) => d.actual.some((v) => v !== null));
      s.selectDay(s.days.indexOf(priced[hit.row]), hit.hour);
    };
    const land = (e: MouseEvent) => {
      const hit = under(e);
      if (hit?.where === "land") refs.current?.rig.go("low", useStore.getState().reduced ? 0 : 0.9);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", press);
    el.addEventListener("click", click);
    el.addEventListener("dblclick", land);
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("click", click);
      el.removeEventListener("dblclick", land);
    };
  }, [world, camera, gl]);

  useFrame((_, delta) => {
    const r = refs.current;
    if (!r) return;
    const s = useStore.getState();
    const now = performance.now();
    if (drag.mode === "fog") {
      // the fog follows the hand with a little weight
      stage.lift += (drag.target - stage.lift) * Math.min(1, delta * 14);
      wake(200);
    }
    drag.pull += ((drag.mode === "fog" ? 1 : 0) - drag.pull) * Math.min(1, delta * 8);
    world.setPull(s.reduced ? 0 : drag.pull);
    if (s.view !== "game") {
      const shown = Math.min(hoursShown(), Math.floor(stage.lift + 0.5));
      if (shown !== s.revealed) useStore.setState({ revealed: shown });
    }
    const moving = world.update(Math.min(delta, 0.1), now / 1000, s.reduced);
    if (r.dirtyLabels && s.meta) {
      r.labels.set(world.labels(s.meta.battery.energy_mwh));
      r.dirtyLabels = false;
    }
    // the drag handle rides on the edge of the fog
    const grip = handle.current;
    const covered: [number, number, number, number][] = [];
    if (grip) {
      const day = s.days[s.dayIndex];
      const show = s.view === "atlas" && Boolean(day?.forecast) && day.actual.some((v) => v !== null);
      grip.style.display = show && stage.rise > 0.98 ? "" : "none";
      labelRoot.current?.classList.toggle("dragging", drag.mode === "fog");
      if (show) {
        const n = hoursShown();
        const at = world.fogTop(Math.min(0.8, Math.max(0.02, stage.lift / n))).project(camera);
        const x = Math.min(size.width - 100, Math.max(100, (at.x * 0.5 + 0.5) * size.width));
        const y = (-at.y * 0.5 + 0.5) * size.height;
        grip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
        if (stage.rise > 0.98) covered.push([x - 74, y - 46, x + 74, y]);
        grip.textContent = stage.lift >= n - 0.5 ? "⇆ Drag the fog back" : "⇆ Drag the fog off";
        grip.setAttribute("aria-valuenow", String(Math.round(stage.lift)));
        grip.setAttribute("aria-valuemax", String(n));
      }
    }
    r.labels.project(camera, size.width, size.height, covered);
    // quality, judged from the first 90 frames after the opening
    if (!s.opening && !s.qualityChosen && s.quality === "high" && r.frames.length < 91) {
      if (delta < 0.2) r.frames.push(delta);
      if (r.frames.length === 91) {
        const median = [...r.frames].sort((a, b) => a - b)[45];
        if (median > 1 / 38) s.set({ quality: "low", notice: "Switched to low quality to keep it smooth. Change it under Settings." });
      }
    }
    if (document.hidden) return;
    // drift for a while after the last action, then stop drawing
    if (now < stage.until || moving || (!s.reduced && now < stage.until + 20000)) invalidate();
  });

  useEffect(() => {
    const onVisible = () => wake(500);
    const touch = () => wake(800);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pointermove", touch, { passive: true });
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("pointermove", touch); };
  }, []);

  return <primitive object={world.group} />;
}

export default function Scene() {
  const labelRoot = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const [touched, setTouched] = useState(false);
  const opening = useStore((s) => s.opening);
  const quality = useStore((s) => s.quality);
  return (
    <>
    {opening && <div className="blank-sheet" aria-hidden="true" />}
    <div className={`scene ${opening ? "opening" : ""}`} aria-label="Relief map of electricity prices: hours from west to east, days from back to front, height is price. The Simple 2D view tab gives every number.">
      <Canvas
        frameloop="demand"
        flat
        dpr={quality === "high" ? [1, 1.5] : 1}
        camera={{ fov: 30, near: 0.5, far: 200, position: [0, 20, 20] }}
        gl={{ antialias: true, powerPreference: "high-performance", alpha: true }}
        onCreated={({ gl }) => {
          // unmounting a canvas also "loses" its context: only a canvas still on the page counts
          gl.domElement.addEventListener("webglcontextlost", () => {
            if (gl.domElement.isConnected) useStore.getState().set({ webgl: false, view: "flat" });
          });
        }}
      >
        <Table labelRoot={labelRoot} handle={handle} />
      </Canvas>
      <div className="map-labels" ref={labelRoot} aria-hidden="true" />
      <button ref={handle} className={`fog-handle ${touched ? "" : "beckon"}`} style={{ display: "none" }} role="slider"
        aria-label="Hours of fog lifted" aria-valuemin={0} onPointerDown={() => setTouched(true)}
        data-tip="Drag right to uncover the real prices, or use the arrow keys." />
    </div>
    </>
  );
}
