interface Link {
  name:string; band:string; channel:number; rssi?:number;
  ip:string; gateway?:string; mask:string;
}
interface Stats {
  usb:boolean; ble:boolean; revision:number; rx:number; tx?:number; syncs:number; logSeq?:number; internal:number; psram:number;
  serialLog?:any[];
  fix?:{lat:number;lon:number;sat:number;utc:string;alt?:number};
}
interface Preview {
  enter(id:string):void;
  leave():void;
  tick(visible:boolean,held:boolean,idle?:boolean):ArrayBuffer | undefined;
  tap(x:number,y:number):"back" | "home" | "network" | "clock" | "pushNested" | "popNested" | {reconnect:string} | undefined;
  pan(dx:number,dy:number):void;
  back():string | undefined;
  consumeReset():boolean;
  offset:number;
  readonly id:string;
  readonly limit:number;
  readonly bottom:number;
  readonly nested:boolean;
  readonly actions:{action:string,x:number,y:number,w:number,h:number}[];
}
export function preview(clock:{
  mv:number,language:number,minute:number,second:number,level:number,
  networkState:number,networkAction?:number,link:Link|null,savedLinks?:Link[],savedSsids?:string[],stats:Stats|null,
  mapPoints?:any[],mapSave?:any,
  scanDuration:number,chanHop:number,fixedChannel?:number,scanCmd:number,scanTarget:string,scanChannel:number,scan:any,
  csiCmd?:number,csiTarget?:string,csiSsid?:string,csiChannel?:number,csi?:any,
  bleCmd?:number,bleTarget?:string,bleDuration?:number,bleActive?:number,ble?:any,
  capCmd?:number,capMode?:number,capDuration?:number,capChannel?:number,capTarget?:string,capture?:any,
  lanCmd?:number,lanTarget?:string,lan?:any,
  detectCmd?:number,detect?:any,
  zbCmd?:number,zb?:any,
  consoleCmd?:number,clockBase?:number
},changeLanguage:()=>void):Preview;
