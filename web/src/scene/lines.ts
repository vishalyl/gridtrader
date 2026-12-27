import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

/** A thick ink line whose points can be replaced. */
export class Stroke {
  readonly line: Line2;
  private material: LineMaterial;
  has = false;

  constructor(colour: string, width: number, dash = 0, opacity = 1) {
    this.material = new LineMaterial({
      color: colour, linewidth: width, dashed: dash > 0, dashSize: dash, gapSize: dash * 0.7,
      transparent: true, opacity, depthWrite: false,
    });
    this.line = new Line2(new LineGeometry(), this.material);
    this.line.renderOrder = 5;
    this.line.frustumCulled = false;
    this.line.visible = false;
  }

  set(points: number[]) {
    this.has = points.length >= 6;
    this.line.visible = this.has;
    if (!this.has) return;
    this.line.geometry.dispose();
    this.line.geometry = new LineGeometry();
    this.line.geometry.setPositions(points);
    this.line.computeLineDistances();
  }

  resize(width: number, height: number) {
    this.material.resolution.set(width, height);
  }
}
