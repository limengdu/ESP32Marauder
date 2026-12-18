import { curve } from "./catalog.ts";

export function estimate(mv:number, previous:number) {
  if (mv < 0) return -1;
  if (mv <= curve[0]) return 0;
  // The BAT divider on this unit settles at 4115-4119 mV at full charge.
  const full = 4116, knee = curve[7], top = curve[curve.length-1];
  if (mv >= full-5 || (previous===100 && mv >= full-12)) return 100;
  const normalized = mv<=knee ? mv : knee+(mv-knee)*(top-knee)/(full-knee);
  const i = curve.findIndex(v=>v>=normalized);
  const low = curve[i-1];
  const value = 10*(i-1+(normalized-low)/(curve[i]-low));
  return Math.abs(value-previous)<0.8 ? previous : Math.round(value);
}

export function pageTarget(start:number, dx:number, velocity:number, short:boolean, maxPageX=240) {
  const dir = dx < 0 ? 1 : dx > 0 ? -1 : 0;
  if (!dir) return start;
  const next = Math.max(0, Math.min(maxPageX, start + dir * 240));
  if (next === start) return start;
  const commit = Math.abs(dx) >= (short ? 72 : 120) ||
    (Math.abs(dx) >= 26 && Math.abs(velocity) >= 430 && Math.sign(velocity) === Math.sign(dx));
  return commit ? next : start;
}

export function panelHandle(panel:string, y:number, tap=false) {
  if (panel==="settings") return y<(tap?21:44);
  return panel==="quick" && y>=(tap?259:252);
}

export function panelCommit(opening:boolean, distance:number, speed:number, handle:boolean) {
  if (opening) return distance>=54 || (distance>=22 && speed>410);
  return distance>=(handle?10:18) || (distance>=10 && speed>=240);
}

export function rubberBand(overshoot:number, dim:number, maxTravel:number): number {
  if (overshoot <= 0 || dim <= 0 || maxTravel <= 0) return 0;
  return Math.min(maxTravel, (1 - 1 / ((overshoot * 0.55) / dim + 1)) * dim);
}

export interface SpringOptions {
  stiffness: number;
  damping: number;
  initial?: number;
  precision?: number;
  vPrecision?: number;
}

export function createSpring(opts: SpringOptions) {
  let pos = opts.initial ?? 0;
  let targetVal = pos;
  let vel = 0;
  let isActive = false;
  const precision = opts.precision ?? 0.3;
  const vPrecision = opts.vPrecision ?? 10;

  return {
    get value() { return pos; },
    get target() { return targetVal; },
    get velocity() { return vel; },
    get active() { return isActive; },
    snap(to: number) {
      pos = to;
      targetVal = to;
      vel = 0;
      isActive = false;
    },
    set(to: number, velOverride?: number) {
      targetVal = to;
      if (velOverride !== undefined) vel = velOverride;
      if (Math.abs(targetVal - pos) > precision || Math.abs(vel) > vPrecision) {
        isActive = true;
      } else {
        pos = targetVal;
        vel = 0;
        isActive = false;
      }
    },
    step(dt: number): boolean {
      if (!isActive) return false;
      const clamped = Math.min(0.05, Math.max(0.001, dt));
      const steps = Math.max(1, Math.ceil(clamped / 0.004));
      const h = clamped / steps;
      for (let i = 0; i < steps; i++) {
        const a = opts.stiffness * (targetVal - pos) - opts.damping * vel;
        vel += a * h;
        pos += vel * h;
      }
      if (Math.abs(targetVal - pos) <= precision && Math.abs(vel) <= vPrecision) {
        pos = targetVal;
        vel = 0;
        isActive = false;
      }
      return true;
    },
  };
}
