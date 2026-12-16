interface Preview {
  enter(id:string):void;
  leave():void;
  tick(visible:boolean,held:boolean):ArrayBuffer | undefined;
  tap(x:number,y:number):"back" | "home" | undefined;
  back():void;
  offset:number;
  readonly id:string;
  readonly task?:string;
  readonly limit:number;
  readonly bottom:number;
  readonly remaining:number;
  readonly nested:boolean;
  readonly actions:{action:string,x:number,y:number,w:number,h:number}[];
}
export function preview(clock:{mv:number,language:number,minute:number,second:number},changeLanguage:()=>void):Preview;
