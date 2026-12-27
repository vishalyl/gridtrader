// Animated values shared between GSAP and the frame loop. Changing them never re-renders React.
import gsap from "gsap";

export const stage = {
  rise: 1,
  draw: 1,
  fog: 1,
  /** hours of the strip whose fog has lifted */
  lift: 0,
  /** timestamp until which frames are drawn */
  until: 0,
  dirty: true,
  invalidate: () => {},
};

/** Ask for frames for a while (ms). */
export function wake(ms = 600) {
  stage.until = Math.max(stage.until, performance.now() + ms);
  stage.invalidate();
}

export function animate(to: Partial<typeof stage>, seconds: number, extra: gsap.TweenVars = {}) {
  wake(seconds * 1000 + 300);
  return gsap.to(stage, { ...to, duration: seconds, ease: "power2.out", overwrite: "auto", ...extra, onUpdate: () => {
    wake(100);
    (extra.onUpdate as (() => void) | undefined)?.();
  } });
}
