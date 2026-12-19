export type Mark = { x: number; y: number; width: number; height: number; label: string };

export function validMark(m: Mark | null): m is Mark {
  return !!m && [m.x,m.y,m.width,m.height].every(Number.isFinite)
    && m.x >= 0 && m.y >= 0 && m.width > 0 && m.height > 0
    && m.x + m.width <= 1 && m.y + m.height <= 1
    && typeof m.label === "string" && m.label.length <= 48;
}

export function readGuide(raw: string): {text: string; mark: Mark | null} {
  const reply = JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?/i,"").replace(/\x60{3}$/,""));
  if (typeof reply?.text !== "string" || !reply.text.trim()) throw Error("No directions returned. Try again.");
  return {text: reply.text, mark: validMark(reply.mark) ? reply.mark : null};
}

export function point(x:number,y:number): Mark {
  return {x: Math.min(.92,Math.max(0,x-.04)), y: Math.min(.94,Math.max(0,y-.03)),
    width:.08,height:.06,label:"Look here"};
}
