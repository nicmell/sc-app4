import { isRecord } from "sclang-rpc";

import type { Json, OscArgument } from "sclang-rpc";

export type ScopeRate = "audio" | "control";

export function isScopeRate(value: unknown): value is ScopeRate {
  return value === "audio" || value === "control";
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value);
}

/** The settings of a scope, as DisplaysScope kept them: the answer of displays.scope. */
export interface ScopeInfo {
  scope: string;
  numChannels: number;
  index: number;
  bufsize: number;
  /** The frames of each page. */
  cycle: number;
  rate: ScopeRate;
}

/** The parameters of displays.scope: those of Server:scope, and the id of a scope to change. */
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

/** The answer of displays.scope as a ScopeInfo, or undefined if it is not one. */
export function scopeInfo(answer: Json): ScopeInfo | undefined {
  if (!isRecord(answer)) {
    return undefined;
  }
  const { scope, numChannels, index, bufsize, cycle, rate } = answer;
  if (
    typeof scope !== "string" ||
    typeof numChannels !== "number" ||
    typeof index !== "number" ||
    typeof bufsize !== "number" ||
    typeof cycle !== "number" ||
    !isScopeRate(rate)
  ) {
    return undefined;
  }
  return { scope, numChannels, index, bufsize, cycle, rate };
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
 * Joins the parts that DisplaysScope sends as OSC messages /displays/scope into whole pages. It drops a page that a newer
 * page of the same scope overtakes, and a part that does not fit its page.
 */
export class ScopePages {
  private readonly filling = new Map<string, Filling>();
  private readonly onPage: (page: ScopePage) => void;

  constructor(onPage: (page: ScopePage) => void) {
    this.onPage = onPage;
  }

  /** Takes the arguments of one OSC message /displays/scope. */
  push(args: OscArgument[]): void {
    const [scope, number, numChannels, frames, offset, ...samples] = args;
    if (
      !isInteger(scope) ||
      !isInteger(number) ||
      !isInteger(numChannels) ||
      !isInteger(frames) ||
      !isInteger(offset) ||
      !samples.every((value) => typeof value === "number")
    ) {
      return;
    }
    const key = String(scope);
    let page = this.filling.get(key);
    if (page && number < page.page) {
      return;
    }
    if (!page || number > page.page) {
      page = {
        page: number,
        numChannels,
        frames,
        data: new Float32Array(numChannels * frames),
        received: 0,
      };
      this.filling.set(key, page);
    }
    if (
      page.received >= page.data.length ||
      offset < 0 ||
      offset + samples.length > page.data.length
    ) {
      return;
    }
    page.data.set(samples, offset);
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
