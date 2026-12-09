import type { Json, OscArgument } from "sclang-rpc";

export type ScopeRate = "audio" | "control";

/** The settings of a scope, as ExampleScope kept them: the answer of example.scope. */
export interface ScopeInfo {
  scope: string;
  numChannels: number;
  index: number;
  bufsize: number;
  /** The frames of each page. */
  cycle: number;
  rate: ScopeRate;
}

/** The parameters of example.scope: those of Server:scope, and the id of a scope to change. */
export interface ScopeParams {
  scope?: string;
  numChannels?: number;
  index?: number;
  bufsize?: number;
  zoom?: number;
  rate?: ScopeRate;
}

/** One page of a scope: `frames` frames of `numChannels` interleaved samples. */
export interface ScopePage {
  scope: string;
  page: number;
  numChannels: number;
  frames: number;
  data: Float32Array;
}

/** `params` without its undefined values, as JSON. */
export function scopeParams(params: {
  [K in keyof ScopeParams]?: ScopeParams[K] | undefined;
}): { [key: string]: Json } {
  return Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined,
    ),
  );
}

/** The answer of example.scope as a ScopeInfo, or undefined if it is not one. */
export function scopeInfo(answer: Json): ScopeInfo | undefined {
  if (answer === null || typeof answer !== "object" || Array.isArray(answer)) {
    return undefined;
  }
  const { scope, numChannels, index, bufsize, cycle, rate } = answer;
  const numbers = [numChannels, index, bufsize, cycle].every(
    (value) => typeof value === "number",
  );
  if (
    typeof scope !== "string" ||
    !numbers ||
    (rate !== "audio" && rate !== "control")
  ) {
    return undefined;
  }
  return { scope, numChannels, index, bufsize, cycle, rate } as ScopeInfo;
}

/** The newest page of a scope, while its parts arrive. */
interface Filling {
  page: number;
  numChannels: number;
  frames: number;
  data: Float32Array;
  received: number;
}

/**
 * Joins the parts that ExampleScope sends as OSC messages /example/scope into whole pages. It drops a page that a newer
 * page of the same scope overtakes, and a part that does not fit its page.
 */
export class ScopePages {
  private readonly filling = new Map<string, Filling>();
  private readonly onPage: (page: ScopePage) => void;

  constructor(onPage: (page: ScopePage) => void) {
    this.onPage = onPage;
  }

  /** Takes the arguments of one OSC message /example/scope. */
  push(args: OscArgument[]) {
    const [scope, number, numChannels, frames, offset, ...samples] = args;
    const ints = [scope, number, numChannels, frames, offset].every((value) =>
      Number.isInteger(value),
    );
    if (!ints || !samples.every((value) => typeof value === "number")) {
      return;
    }
    const key = String(scope);
    let page = this.filling.get(key);
    if (page && (number as number) < page.page) {
      return;
    }
    if (!page || (number as number) > page.page) {
      const data = new Float32Array(
        (numChannels as number) * (frames as number),
      );
      page = {
        page: number as number,
        numChannels: numChannels as number,
        frames: frames as number,
        data,
        received: 0,
      };
      this.filling.set(key, page);
    }
    const start = offset as number;
    if (
      page.received >= page.data.length ||
      start < 0 ||
      start + samples.length > page.data.length
    ) {
      return;
    }
    page.data.set(samples, start);
    page.received += samples.length;
    if (page.received < page.data.length) {
      return;
    }
    this.onPage({
      scope: key,
      page: page.page,
      numChannels: page.numChannels,
      frames: page.frames,
      data: page.data,
    });
  }
}
