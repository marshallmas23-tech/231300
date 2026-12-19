import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {fireEvent,render,waitFor} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {commands} from "../bindings";
import {Workspace} from "./Workspace";
import {point} from "./guide";

it("keeps preview local until asked and clears the returned annotation on exit",async()=>{
  const mark=point(.4,.2);
  vi.spyOn(commands,"traderDisplays").mockResolvedValue([42]);
  vi.spyOn(commands,"traderFrame").mockResolvedValue({id:42,width:4,height:4,data:"fake"});
  const analyze=vi.spyOn(commands,"trader88Analyze").mockResolvedValue(JSON.stringify({text:"Test direction",mark}));
  const draw=vi.spyOn(commands,"traderMark").mockResolvedValue(undefined);
  const view=render(<QueryClientProvider client={new QueryClient()}><Workspace>Chart</Workspace></QueryClientProvider>);
  try {
    fireEvent.click(view.getByText("Screen guide"));
    await waitFor(()=>expect((view.getByText("Start preview") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(view.getByText("Start preview"));
    const send=await view.findByText("Send frame & guide me");
    expect(analyze).not.toHaveBeenCalled();
    fireEvent.click(send);
    await view.findByText("Test direction");
    expect(analyze).toHaveBeenCalledWith(expect.any(String),["data:image/png;base64,fake"],null);
    expect(draw).toHaveBeenCalledWith(42,mark);
    expect(view.getByText("Read step aloud")).toBeTruthy();
    fireEvent.click(view.getByText("Close panel"));
    expect(draw).toHaveBeenLastCalledWith(42,null);
  } finally {view.unmount();vi.restoreAllMocks();}
});
