interface Link {
  name:string; band:string; channel:number; rssi?:number;
  ip:string; gateway?:string; mask:string;
}
interface Stats {
  usb:boolean; ble:boolean; revision:number; rx:number; syncs:number; internal:number; psram:number;
  fix?:{lat:number;lon:number;sat:number;utc:string;alt?:number};
}
interface Preview {
  enter(id:string):void;
  leave():void;
  tick(visible:boolean,held:boolean):ArrayBuffer | undefined;
  tap(x:number,y:number):"back" | "home" | "network" | "clock" | {reconnect:string} | undefined;
  back():void;
  offset:number;
  readonly id:string;
  readonly limit:number;
  readonly bottom:number;
  readonly nested:boolean;
  readonly actions:{action:string,x:number,y:number,w:number,h:number}[];
}
export function preview(clock:{mv:number,language:number,minute:number,second:number,level:number,networkState:number,link:Link|null,stats:Stats|null},changeLanguage:()=>void):Preview;
