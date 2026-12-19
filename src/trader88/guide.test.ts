import {it,expect} from "vitest";
import {point,readGuide,validMark} from "./guide";
it("keeps edge clicks on the selected display",()=>{
  for(const x of [0,.5,1]) for(const y of [0,.5,1]) expect(validMark(point(x,y))).toBe(true);
});
it("only accepts bounded rectangles and discards actions",()=>{
  const mark=point(.5,.5);
  expect(readGuide(JSON.stringify({text:"Watchlist",mark,click:true}))).toEqual({text:"Watchlist",mark});
  for(const x of [-1,1,"0",null]) expect(readGuide(JSON.stringify({text:"Location",mark:{...mark,x}})).mark).toBeNull();
  expect(()=>readGuide("[POINT:0,0]")).toThrow();
});
