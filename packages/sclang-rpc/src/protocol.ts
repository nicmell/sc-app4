// RPC protocol 7: the JSON-RPC 2.0 messages between a client and the quark in sclang, and the pages of its scopes.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Handle = number;
export type Scalar = null | boolean | number | string;

/** Description of one sclang object; `handle` is absent for nil, Boolean, numbers, Symbol and Char. */
export interface ObjectRef {
  class: string;
  string: string;
  expandable: boolean;
  handle?: Handle;
  size?: number;
  value?: Scalar;
  truncated?: true;
  error?: string;
}

export interface ObjectDetail extends ObjectRef {
  offset: number;
  total: number;
  children: { key: number | string; ref: ObjectRef }[];
  extra?: { [key: string]: Json };
}

type OneOf<T> = {
  [K in keyof T]: { [P in K]: T[K] } & { [P in Exclude<keyof T, K>]?: never };
}[keyof T];

type Letter = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m"
  | "n" | "o" | "p" | "q" | "r" | "s" | "t" | "u" | "v" | "w" | "x" | "y" | "z";

interface TargetKinds {
  handle: Handle;
  /** Name of a ~variable, without the tilde. */
  env: string;
  interp: Letter;
  pin: string;
  class: string;
}

type No<K extends keyof TargetKinds> = { [P in Exclude<keyof TargetKinds, K>]?: never };

/** The object a method works on; `document` selects the environment of an `env` target. */
export type Target =
  | ({ handle: Handle; document?: never } & No<"handle">)
  | ({ env: string; document?: string } & No<"env">)
  | ({ interp: Letter; document?: never } & No<"interp">)
  | ({ pin: string; document?: never } & No<"pin">)
  | ({ class: string; document?: never } & No<"class">);

interface ValueTags {
  nil: true;
  bool: boolean;
  int: number;
  float: number;
  str: string;
  sym: string;
  array: Value[];
  ref: Target;
}

/** Argument of `perform`: an object with exactly one tag. */
export type Value = OneOf<ValueTags>;

export interface Info {
  protocol: 7;
  version: string;
  ide: string;
  langPort: number;
  pid: number;
  transport: "udp";
  methods: string[];
  /** "namespace.selector" of the methods outside the namespace rpc, such as "lsp.start". */
  apis: string[];
}

export interface EvalResult {
  ref: ObjectRef;
  /** ~variables of the evaluation environment that the code created, replaced or removed (ref null). */
  changed: { key: string; ref: ObjectRef | null }[];
}

export interface ArgInfo {
  name: string;
  default: string | null;
}

export interface MethodInfo {
  name: string;
  file: string;
  charPos: number;
  args: ArgInfo[];
}

export interface ClassInfo {
  name: string;
  superclass: string | null;
  file: string;
  charPos: number;
  instVars: string[];
  classVars: string[];
  methods: MethodInfo[];
  classMethods: MethodInfo[];
  subclasses: string[];
}

export interface HistoryLine {
  /** Seconds since the first line of the History. */
  time: number;
  who: string;
  code: string;
}

export type ScopeRate = "audio" | "control";

/** The settings of a scope, as sclang kept them. */
export interface ScopeInfo {
  scope: string;
  numChannels: number;
  index: number;
  bufsize: number;
  /** The frames of each page. */
  cycle: number;
  rate: ScopeRate;
}

/** One page of a scope: `frames` frames of `numChannels` interleaved samples, from the OSC messages `/scope`. */
export interface ScopePage {
  scope: string;
  page: number;
  numChannels: number;
  frames: number;
  data: Float32Array;
}

type NoParams = Record<string, never>;

export interface Methods {
  hello: { params?: NoParams; result: Info };
  methods: { params?: NoParams; result: string[] };
  apis: { params?: NoParams; result: string[] };
  history: { params?: { limit?: number }; result: { started: boolean; lines: HistoryLine[] } };
  eval: { params: { code: string; path?: string; document?: string; post?: boolean }; result: EvalResult };
  inspect: { params: { target: Target; offset?: number; limit?: number }; result: ObjectDetail };
  perform: {
    params: { target: Target; selector: string; args?: Value[]; kwargs?: { [name: string]: Value } };
    result: ObjectRef;
  };
  release: {
    params: { handles: Handle[]; all?: never } | { all: true; handles?: never };
    result: { released: number; live: number };
  };
  roots: { params?: NoParams; result: { name: string; ref: ObjectRef }[] };
  pin: { params: { target: Target; name: string }; result: { name: string } };
  unpin: { params: { name: string }; result: { removed: boolean } };
  subscribe: {
    params: { target: Target; dt?: number } & (
      | { selector: string; args?: Value[]; kwargs?: { [name: string]: Value } }
      | { selector?: never; args?: never; kwargs?: never }
    );
    result: { subscription: string; ref: ObjectRef };
  };
  unsubscribe: { params: { subscription: string }; result: { removed: boolean } };
  watchEnvironment: { params: { enabled: boolean }; result: { enabled: boolean } };
  /** `Server:scope`. With `scope`, it changes that scope like the controls of its window. */
  scope: {
    params?: { scope?: string; numChannels?: number; index?: number; bufsize?: number; zoom?: number; rate?: ScopeRate };
    result: ScopeInfo;
  };
  unscope: { params: { scope: string }; result: { removed: boolean } };
  classes: { params?: NoParams; result: string[] };
  classInfo: { params: { name: string }; result: ClassInfo };
}

export type MethodName = keyof Methods;

/** Methods of the API registry outside the namespace rpc, from the apis/*.rpc.scd files of the quark. */
export interface ApiMethods {
  "lsp.available": { params?: NoParams; result: boolean };
  /** Starts the LanguageServer quark for the client's capabilities and returns the server's. */
  "lsp.start": { params: { capabilities: { [key: string]: Json } }; result: { [key: string]: Json } };
  /** One LSP message as JSON text, or one part of it while `more` is true. Sent as a notification, it gets no response. */
  "lsp.message": { params: { message: string; more?: boolean }; result: null };
  "document.setCurrent": { params: { uri: string }; result: { uri: string } };
}

export type ApiMethodName = keyof ApiMethods;

export type AllMethods = Methods & ApiMethods;

export type AnyMethodName = keyof AllMethods;

export type Request = {
  [M in AnyMethodName]: { jsonrpc: "2.0"; id: string; method: M; params?: AllMethods[M]["params"] };
}[AnyMethodName];

/** A method of the API registry not listed above, or `rpc.<method>` for a method of the namespace rpc. */
export interface ApiCall {
  jsonrpc: "2.0";
  id: string;
  method: `${string}.${string}`;
  params?: Json[] | { [key: string]: Json };
}

export type ErrorCode = -32700 | -32600 | -32601 | -32602 | -32000 | -32001 | -32002 | -32003 | -32004;

export interface Success<R = Json> {
  jsonrpc: "2.0";
  id: string;
  result: R;
}

export interface Failure {
  jsonrpc: "2.0";
  id: string | null;
  error: { code: ErrorCode; message: string; data?: { class: string } };
}

export type Notification =
  | { jsonrpc: "2.0"; method: "evalResult"; params: { code: string; ref: Omit<ObjectRef, "handle"> } }
  | { jsonrpc: "2.0"; method: "changed"; params: { subscription: string; ref: ObjectRef } }
  | { jsonrpc: "2.0"; method: "envChanged"; params: { key: string; ref: ObjectRef | null } }
  /** One message of the LanguageServer quark as JSON text, or one part of it while `more` is true. */
  | { jsonrpc: "2.0"; method: "lsp"; params: { message: string; more?: boolean } }
  /** From the bridge, not from sclang: nothing listens at the port of sclang. */
  | { jsonrpc: "2.0"; method: "unreachable"; params: { message: string } };

export type ClientMessage = Request | ApiCall;
export type ServerMessage = Success | Failure | Notification;
