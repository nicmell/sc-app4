import { Channel, invoke } from "@tauri-apps/api/core";

export type Status =
  | { state: "starting" }
  | { state: "ready"; langPort: number; version: string }
  | { state: "exited"; code: number | null }
  | { state: "failed"; message: string };

export type SclangEvent =
  | { type: "post"; text: string }
  | { type: "status"; status: Status }
  | { type: "notification"; method: string; params: unknown };

/** Receives the output backlog and the status first, then every new event. */
export function attach(onEvent: (event: SclangEvent) => void): Promise<void> {
  const channel = new Channel<SclangEvent>();
  channel.onmessage = onEvent;
  return invoke("attach", { onEvent: channel });
}

export function evalCode(code: string): Promise<void> {
  return invoke("eval_code", { code });
}

export function stopMain(): Promise<void> {
  return invoke("stop_main");
}
