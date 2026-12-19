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
    await waitFor(()=>expect((view.getByText("Start preview") as HTMLButtonElement).disabled).toBe(false),{timeout:5000});
    fireEvent.click(view.getByText("Start preview"));
    const send=await view.findByText("Send frame & guide me",{},{timeout:5000});
    expect(analyze).not.toHaveBeenCalled();
    fireEvent.click(send);
    await view.findByText("Test direction",{},{timeout:5000});
    expect(analyze).toHaveBeenCalledWith(expect.any(String),["data:image/png;base64,fake"],null);
    expect(draw).toHaveBeenCalledWith(42,mark);
    expect(view.getByText("Read step aloud")).toBeTruthy();
    fireEvent.click(view.getByText("Close panel"));
    expect(draw).toHaveBeenLastCalledWith(42,null);
  } finally {view.unmount();vi.restoreAllMocks();}
});

it("expands and restores ClickyX without replacing the panel or widening Screen guide",()=>{
  const displays=vi.spyOn(commands,"traderDisplays").mockResolvedValue([42]);
  const client=new QueryClient();
  const view=render(<QueryClientProvider client={client}><Workspace>Chart</Workspace></QueryClientProvider>);
  try {
    fireEvent.click(view.getByText("ClickyX tools"));
    const panel=view.getByRole("complementary");
    expect(panel.dataset.size).toBe("wide");
    fireEvent.click(view.getByText("Expand panel"));
    expect(panel.dataset.size).toBe("full");
    fireEvent.click(view.getByText("Restore panel"));
    expect(panel.dataset.size).toBe("wide");
    fireEvent.click(view.getByText("Screen guide"));
    expect(panel.dataset.size).toBe("guide");
  } finally {view.unmount();client.clear();displays.mockRestore();}
});
