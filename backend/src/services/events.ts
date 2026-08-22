import { EventEmitter } from "node:events";
/** Central event bus. The agent engine emits activity; the WS layer broadcasts. */
export const bus = new EventEmitter();
export interface Activity {
  id: string; ts: number; agent: string; msg: string; kind: string; sig?: string;
}
export function emitActivity(a: Omit<Activity, "id" | "ts">) {
  const item: Activity = { id: Math.random().toString(36).slice(2, 9), ts: Date.now(), ...a };
  bus.emit("activity", item);
  return item;
}
