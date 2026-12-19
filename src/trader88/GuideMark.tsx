import {useEffect, useState} from "react";
import {getCurrentWindow} from "../bindings";
import {useTauriEvent} from "../hooks/useTauriEvent";
import {type Mark, validMark} from "./guide";
import "./guide.css";

export function GuideMark({mark:m}: {mark:Mark}) {
  return <div className="t88-mark" style={{left:m.x*100+"%",top:m.y*100+"%",width:m.width*100+"%",height:m.height*100+"%"}}>
    <span style={{[m.y < .1 ? "top":"bottom"]:"110%",[m.x>.5?"right":"left"]:0}}>{m.label}</span>
  </div>;
}

export function DesktopMark() {
  const [mark,setMark] = useState<Mark|null>(null);
  useTauriEvent<{label:string;mark:Mark|null}>("trader-guide",({payload})=>{
    setMark(payload.label===getCurrentWindow().label && validMark(payload.mark) ? payload.mark : null);
  });
  useEffect(()=>{
    if (!mark) return;
    const timer=setTimeout(()=>setMark(null),6500);
    return ()=>clearTimeout(timer);
  },[mark]);
  return mark ? <GuideMark mark={mark}/> : null;
}
