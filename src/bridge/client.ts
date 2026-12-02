import { Channel, invoke } from "@tauri-apps/api/core";
import type { AllMethods, AnyMethodName, ErrorCode } from "./protocol";

/** Rejection of the rpc command: an error of sclang, or one of the Rust client's own codes. */
export interface RpcFailure {
  code: ErrorCode | -32010 | -32011 | -32012;
  message: string;
  data?: { class: string };
}

/** A failed rpc call, with the code and the data of its RpcFailure. */
export class RpcError extends Error {
  readonly code: RpcFailure["code"];
  readonly data?: RpcFailure["data"];

  constructor(failure: RpcFailure) {
    super(failure.message);
    this.name = "RpcError";
    this.code = failure.code;
    this.data = failure.data;
  }
}

type Params<M extends AnyMethodName> = AllMethods[M]["params"];

/** Calls a method of the bridge. The params may be left out when the method allows it. */
export async function rpc<M extends AnyMethodName>(
  method: M,
  ...[params]: undefined extends Params<M> ? [params?: Params<M>] : [params: Params<M>]
): Promise<AllMethods[M]["result"]> {
  try {
    return await invoke<AllMethods[M]["result"]>("rpc", { method, params });
  } catch (failure) {
    throw isFailure(failure) ? new RpcError(failure) : failure;
  }
}

function isFailure(value: unknown): value is RpcFailure {
  const failure = value as RpcFailure | null;
  return typeof failure?.code === "number" && typeof failure.message === "string";
}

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
