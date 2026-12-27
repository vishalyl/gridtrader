// Scene labels are real text, projected from the map each drawn frame, with simple collision hiding.
import * as THREE from "three";
import type { Label } from "./world.ts";

export class LabelLayer {
  private items: { label: Label; el: HTMLSpanElement; w: number; h: number }[] = [];
  private p = new THREE.Vector3();

  constructor(private root: HTMLElement) {}

  set(labels: Label[]) {
    this.root.textContent = "";
    this.items = labels.sort((a, b) => b.priority - a.priority).slice(0, 40).map((label) => {
      const el = document.createElement("span");
      el.className = `map-label ${label.kind}`;
      el.textContent = label.text;
      this.root.append(el);
      return { label, el, w: 0, h: 0 };
    });
  }

  /** `covered` is what stands in front of the labels (the drag handle): nothing is written under it. */
  project(camera: THREE.Camera, width: number, height: number, covered: [number, number, number, number][] = []) {
    const taken = [...covered];
    for (const item of this.items) {
      this.p.copy(item.label.position).project(camera);
      const x = (this.p.x * 0.5 + 0.5) * width;
      const y = (-this.p.y * 0.5 + 0.5) * height;
      item.w ||= item.el.offsetWidth;
      item.h ||= item.el.offsetHeight;
      const kind = item.label.kind;
      const left = kind.includes("axis-left") ? x - item.w : kind.includes("axis-right") || kind === "strip-title" ? x : x - item.w / 2;
      const top = y - item.h / 2;
      const box: [number, number, number, number] = [left, top, left + item.w, top + item.h];
      const hidden = this.p.z > 1 || box[0] < 2 || box[2] > width - 2 || box[1] < 2 || box[3] > height - 2 ||
        taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      item.el.style.visibility = hidden ? "hidden" : "visible";
      if (hidden) continue;
      taken.push(box);
      item.el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }
  }
}
