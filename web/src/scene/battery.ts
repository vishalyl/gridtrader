// The accumulator on the map table: brass, glass and teal fluid, with a cable to the forecast strip.
import * as THREE from "three";
import { BUY, INK, SELL } from "../lib/palette.ts";
import { BASE, STRIP_Z0, STRIP_D, W } from "./layout.ts";

export const BATTERY_X = W / 2 + 1.45;
export const BATTERY_Z = STRIP_Z0 + STRIP_D / 2;
export const GLASS_Y0 = BASE + 0.52;
export const GLASS_H = 2.2;
const RADIUS = 0.56;

export class Battery {
  readonly group = new THREE.Group();
  private fluid: THREE.Mesh;
  private brass = new THREE.MeshStandardMaterial({ color: "#B08D45", metalness: 0.55, roughness: 0.38 });
  private cableUniforms = { uTime: { value: 0 }, uFlow: { value: 0 }, uColour: { value: new THREE.Color(INK) } };
  private cable: THREE.Mesh;
  private level = 0;
  private target = 0;

  constructor() {
    const at = (mesh: THREE.Mesh, y: number) => {
      mesh.position.set(BATTERY_X, y, BATTERY_Z);
      this.group.add(mesh);
      return mesh;
    };
    const cylinder = (r: number, h: number, material: THREE.Material) =>
      new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 40), material);
    const wood = new THREE.MeshStandardMaterial({ color: "#6B4F36", roughness: 0.8 });
    at(new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.22, 1.75), wood), BASE + 0.11);
    at(cylinder(RADIUS + 0.12, 0.3, this.brass), BASE + 0.37);
    this.fluid = at(cylinder(RADIUS - 0.07, 1, new THREE.MeshStandardMaterial({ color: BUY, roughness: 0.25, emissive: "#0d3338" })), GLASS_Y0);
    const glass = at(cylinder(RADIUS, GLASS_H, new THREE.MeshStandardMaterial({
      color: "#d9eef0", transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.2, depthWrite: false,
    })), GLASS_Y0 + GLASS_H / 2);
    glass.renderOrder = 3;
    for (let i = 0; i <= 4; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(RADIUS + 0.008, i % 2 ? 0.009 : 0.018, 8, 48), this.brass);
      ring.rotation.x = Math.PI / 2;
      at(ring, GLASS_Y0 + (GLASS_H * i) / 4);
    }
    at(cylinder(RADIUS + 0.1, 0.16, this.brass), GLASS_Y0 + GLASS_H + 0.08);
    at(cylinder(0.14, 0.2, this.brass), GLASS_Y0 + GLASS_H + 0.26);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(W / 2, -0.15, BATTERY_Z),
      new THREE.Vector3(W / 2 + 0.3, -0.75, BATTERY_Z + 0.35),
      new THREE.Vector3(W / 2 + 0.65, BASE + 0.14, BATTERY_Z + 0.4),
      new THREE.Vector3(BATTERY_X - 0.55, BASE + 0.4, BATTERY_Z),
    ]);
    this.cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.05, 10), new THREE.ShaderMaterial({
      uniforms: this.cableUniforms,
      vertexShader: "uniform float uFlow; varying float vU; void main(){ vU = uv.x; vec3 p = position + normal * 0.045 * abs(uFlow); gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0); }",
      fragmentShader: "uniform float uTime; uniform float uFlow; uniform vec3 uColour; varying float vU; void main(){ float pulse = step(0.62, fract(vU * 5.0 + uTime * 1.6 * sign(uFlow))) * step(0.001, abs(uFlow)); vec3 c = mix(vec3(0.17,0.16,0.15), uColour, step(0.001, abs(uFlow))); gl_FragColor = vec4(mix(c, vec3(0.97,0.94,0.85), pulse * 0.8), 1.0); }",
    }));
    this.group.add(this.cable);
  }

  /** share is state of charge 0..1; flow is +charge or -discharge as a share of full power. */
  set(share: number, flow: number, warm = false) {
    this.target = Math.min(Math.max(share, 0), 1);
    this.cableUniforms.uFlow.value = flow;
    this.cableUniforms.uColour.value.set(flow >= 0 ? BUY : SELL).convertLinearToSRGB();
    this.brass.emissive.set(warm ? "#3a1c08" : "#000000");
  }

  /** Returns true while something still moves. */
  update(dt: number, time: number): boolean {
    this.level += (this.target - this.level) * Math.min(1, dt * 7);
    const h = Math.max(this.level * GLASS_H, 0.001);
    this.fluid.scale.y = h;
    this.fluid.position.y = GLASS_Y0 + h / 2;
    this.fluid.visible = this.level > 0.004;
    this.cableUniforms.uTime.value = time;
    return Math.abs(this.target - this.level) > 0.002 || this.cableUniforms.uFlow.value !== 0;
  }
}
