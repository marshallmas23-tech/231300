import {createContext, useContext, useEffect} from "react";
import type {AskState} from "./useTrader88";
import "./orb.css";

const labels: Record<AskState,string> = {
  idle:"Ready", listening:"Listening", thinking:"Thinking", speaking:"Speaking",
  transcribing:"Transcribing", capturing:"Looking", error:"Needs attention"
};

export const OrbStatus = createContext<(state: AskState) => void>(()=>{});

export function useOrbStatus(state: AskState) {
  const report = useContext(OrbStatus);
  useEffect(()=>{
    report(state);
    return ()=>report("idle");
  },[state,report]);
}

export function AdaOrb({state,caption=false}:{state:AskState;caption?:boolean}) {
  const mood = state==="capturing" || state==="transcribing" ? "thinking" : state;
  return <div className="ada-companion" data-mood={mood} data-state={state}>
    <div className="ada-orb" aria-hidden="true">
      <div className="ada-ring"/>
      <div className="ada-lens">
        <div className="ada-face">
          <div className="ada-eyes"><i/><i/></div>
          {mood==="speaking" ? <div className="ada-wave">{[0,1,2,3,4].map(i=><i key={i}/>)}</div>
            : <div className="ada-mouth"/>}
        </div>
      </div>
    </div>
    {caption && <div className="ada-caption"><strong>ADA</strong><span role="status">{labels[state]}</span></div>}
  </div>;
}
