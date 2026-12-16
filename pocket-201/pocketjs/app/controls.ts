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

export function pageTarget(start:number, dx:number, velocity:number, short:boolean) {
  const directed = start ? dx : -dx;
  const speed = start ? velocity : -velocity;
  return directed>=(short?72:120) || (directed>=26 && speed>=430) ? 240-start : start;
}

export function panelHandle(panel:string, y:number, tap=false) {
  if (panel==="settings") return y<(tap?21:44);
  return panel==="quick" && y>=(tap?259:252);
}

export function panelCommit(opening:boolean, distance:number, speed:number, handle:boolean) {
  if (opening) return distance>=54 || (distance>=22 && speed>410);
  return distance>=(handle?10:18) || (distance>=10 && speed>=240);
}
