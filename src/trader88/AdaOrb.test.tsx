import {render} from "@testing-library/react";
import {it,expect} from "vitest";
import {AdaOrb,useOrbStatus} from "./AdaOrb";
import {Workspace} from "./Workspace";
import type {AskState} from "./useTrader88";

function Activity({state}:{state:AskState}) {
  useOrbStatus(state);
  return null;
}

it("reflects chart activity and resets when switching away",()=>{
  const ui=render(<Workspace><Activity state="listening"/></Workspace>);
  try {
    expect(ui.getByRole("status").textContent).toBe("Listening");
    ui.rerender(<Workspace><Activity state="speaking"/></Workspace>);
    expect(ui.container.querySelectorAll(".ada-wave i")).toHaveLength(5);
    ui.rerender(<Workspace>Stocks</Workspace>);
    expect(ui.getByRole("status").textContent).toBe("Ready");
  } finally {ui.unmount();}
});

it("keeps the thinking expression while identifying capture and transcription",()=>{
  const ui=render(<AdaOrb state="capturing" caption/>);
  try {
    expect(ui.getByText("Looking")).toBeTruthy();
    ui.rerender(<AdaOrb state="transcribing" caption/>);
    expect(ui.container.querySelector('[data-mood="thinking"]')).toBeTruthy();
    expect(ui.getByText("Transcribing")).toBeTruthy();
  } finally {ui.unmount();}
});
