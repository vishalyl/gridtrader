// Camera: orbit, zoom and pan with limits, and interruptible 900 ms moves between named views.
import gsap from "gsap";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { wake } from "./stage.ts";

export type PoseName = "home" | "start" | "low" | "top" | "strip" | "game" | "plate" | "phone" | "phoneGame";

interface Pose { target: [number, number, number]; az: number; el: number; halfW: number; halfH: number }

const POSES: Record<PoseName, Pose> = {
  home: { target: [0.6, 0, 3.9], az: -14, el: 32, halfW: 12.2, halfH: 8.7 },
  start: { target: [0.6, 0, 4.6], az: -30, el: 24, halfW: 13.4, halfH: 9.4 },
  low: { target: [0, 0.6, 3.0], az: -32, el: 14, halfW: 8.4, halfH: 4.2 },
  top: { target: [0, 0, 1.6], az: 0, el: 86, halfW: 8.4, halfH: 9.6 },
  strip: { target: [0.9, 0.5, 8.2], az: -8, el: 20, halfW: 8.4, halfH: 3.2 },
  game: { target: [1.3, -0.2, 8.2], az: -10, el: 29, halfW: 11.6, halfH: 6.0 },
  plate: { target: [0, 0, 1.6], az: 0, el: 88, halfW: 9, halfH: 10 },
  phone: { target: [1.0, 0, 5.0], az: -20, el: 34, halfW: 8.8, halfH: 5.6 },
  phoneGame: { target: [0.7, 1.8, 8.2], az: -12, el: 30, halfW: 7.9, halfH: 3.4 },
};

export class Rig {
  readonly controls: OrbitControls;
  private tween: gsap.core.Tween | null = null;
  private current: PoseName = "home";

  constructor(private camera: THREE.PerspectiveCamera, element: HTMLElement) {
    const c = (this.controls = new OrbitControls(camera, element));
    c.enableDamping = false;
    c.minDistance = 8;
    c.maxDistance = 70;
    c.minPolarAngle = 0.03;
    c.maxPolarAngle = 1.43;
    c.screenSpacePanning = false;
    c.addEventListener("start", () => this.tween?.kill());
    c.addEventListener("change", () => {
      c.target.x = THREE.MathUtils.clamp(c.target.x, -7, 8);
      c.target.z = THREE.MathUtils.clamp(c.target.z, -7, 11);
      wake(200);
    });
  }

  private place(p: Pose) {
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(p.halfH / half, p.halfW / (half * this.camera.aspect));
    const az = THREE.MathUtils.degToRad(p.az);
    const el = THREE.MathUtils.degToRad(p.el);
    const target = new THREE.Vector3(...p.target);
    const position = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(distance).add(target);
    return { position, target };
  }

  go(name: PoseName, seconds = 0.9, ease = "power2.inOut") {
    this.current = name;
    this.tween?.kill();
    const to = this.place(POSES[name]);
    const from = { position: this.camera.position.clone(), target: this.controls.target.clone() };
    const t = { k: 0 };
    const apply = () => {
      this.camera.position.lerpVectors(from.position, to.position, t.k);
      this.controls.target.lerpVectors(from.target, to.target, t.k);
      this.controls.update();
      wake(100);
    };
    if (seconds <= 0) {
      t.k = 1;
      apply();
      return;
    }
    wake(seconds * 1000 + 200);
    this.tween = gsap.to(t, { k: 1, duration: seconds, ease, onUpdate: apply });
  }

  /** Glide to keep a day of the sheet in view. */
  glideTo(z: number) {
    if (this.current !== "home") return;
    const dz = z * 0.12 + 4.4 - this.controls.target.z;
    const from = { z: this.controls.target.z, c: this.camera.position.z };
    const t = { k: 0 };
    this.tween?.kill();
    this.tween = gsap.to(t, {
      k: 1, duration: 0.5, ease: "power2.out",
      onUpdate: () => {
        this.controls.target.z = from.z + dz * t.k;
        this.camera.position.z = from.c + dz * t.k;
        this.controls.update();
        wake(100);
      },
    });
  }

  stop() {
    this.tween?.kill();
  }
}
