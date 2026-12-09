import type {
  AllMethods,
  AnyMethodName,
  ArgInfo,
  ClassInfo,
  ErrorCode,
  EvalResult,
  HistoryLine,
  Info,
  Json,
  JsonObject,
  MethodInfo,
  NotificationMethod,
  NotificationParams,
  ObjectDetail,
  ObjectRef,
  Scalar,
} from "./protocol.ts";

/** A check that a value has the type `T`. */
export type Guard<T> = (value: unknown) => value is T;

/** Whether `value` is an object, not an array, whose keys can be read. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isNull(value: unknown): value is null {
  return value === null;
}

function isArrayOf<T>(value: unknown, guard: Guard<T>): value is T[] {
  return Array.isArray(value) && value.every((item) => guard(item));
}

function isStrings(value: unknown): value is string[] {
  return isArrayOf(value, isString);
}

function isOptional<T>(
  value: unknown,
  guard: Guard<T>,
): value is T | undefined {
  return value === undefined || guard(value);
}

function isScalar(value: unknown): value is Scalar {
  return (
    value === null || isBoolean(value) || isNumber(value) || isString(value)
  );
}

/** Whether `value` is JSON: null, a boolean, a number, a string, or an array or an object of JSON. */
export function isJson(value: unknown): value is Json {
  if (isScalar(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every((item) => isJson(item));
  }
  return isJsonObject(value);
}

/** Whether `value` is an object of JSON: a plain object, not an instance such as a Map, whose values are JSON. */
export function isJsonObject(value: unknown): value is JsonObject {
  if (!isRecord(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(value).every((item) => isJson(item))
  );
}

const ERROR_CODES = {
  [-32700]: true,
  [-32600]: true,
  [-32601]: true,
  [-32602]: true,
  [-32000]: true,
  [-32001]: true,
  [-32002]: true,
  [-32003]: true,
  [-32004]: true,
} satisfies Record<ErrorCode, true>;

/** Whether `value` is one of the error codes of the quark. */
export function isErrorCode(value: unknown): value is ErrorCode {
  return isNumber(value) && Object.hasOwn(ERROR_CODES, value);
}

export function isObjectRef(value: unknown): value is ObjectRef {
  return (
    isRecord(value) &&
    isString(value["class"]) &&
    isString(value["string"]) &&
    isBoolean(value["expandable"]) &&
    isOptional(value["handle"], isNumber) &&
    isOptional(value["size"], isNumber) &&
    isOptional(value["value"], isScalar) &&
    (value["truncated"] === undefined || value["truncated"] === true) &&
    isOptional(value["error"], isString)
  );
}

function isNullableObjectRef(value: unknown): value is ObjectRef | null {
  return value === null || isObjectRef(value);
}

function isChild(value: unknown): value is ObjectDetail["children"][number] {
  return (
    isRecord(value) &&
    (isNumber(value["key"]) || isString(value["key"])) &&
    isObjectRef(value["ref"])
  );
}

export function isObjectDetail(value: unknown): value is ObjectDetail {
  return (
    isRecord(value) &&
    isObjectRef(value) &&
    isNumber(value["offset"]) &&
    isNumber(value["total"]) &&
    isArrayOf(value["children"], isChild) &&
    isOptional(value["extra"], isJsonObject)
  );
}

export function isInfo(value: unknown): value is Info {
  return (
    isRecord(value) &&
    value["protocol"] === 7 &&
    isString(value["version"]) &&
    isString(value["ide"]) &&
    isNumber(value["langPort"]) &&
    isNumber(value["pid"]) &&
    value["transport"] === "udp" &&
    isStrings(value["methods"]) &&
    isStrings(value["apis"])
  );
}

function isChange(value: unknown): value is EvalResult["changed"][number] {
  return (
    isRecord(value) &&
    isString(value["key"]) &&
    isNullableObjectRef(value["ref"])
  );
}

export function isEvalResult(value: unknown): value is EvalResult {
  return (
    isRecord(value) &&
    isObjectRef(value["ref"]) &&
    isArrayOf(value["changed"], isChange)
  );
}

function isHistoryLine(value: unknown): value is HistoryLine {
  return (
    isRecord(value) &&
    isNumber(value["time"]) &&
    isString(value["who"]) &&
    isString(value["code"])
  );
}

function isHistory(value: unknown): value is AllMethods["history"]["result"] {
  return (
    isRecord(value) &&
    isBoolean(value["started"]) &&
    isArrayOf(value["lines"], isHistoryLine)
  );
}

function isArgInfo(value: unknown): value is ArgInfo {
  return (
    isRecord(value) &&
    isString(value["name"]) &&
    (value["default"] === null || isString(value["default"]))
  );
}

function isMethodInfo(value: unknown): value is MethodInfo {
  return (
    isRecord(value) &&
    isString(value["name"]) &&
    isString(value["file"]) &&
    isNumber(value["charPos"]) &&
    isArrayOf(value["args"], isArgInfo)
  );
}

export function isClassInfo(value: unknown): value is ClassInfo {
  return (
    isRecord(value) &&
    isString(value["name"]) &&
    (value["superclass"] === null || isString(value["superclass"])) &&
    isString(value["file"]) &&
    isNumber(value["charPos"]) &&
    isStrings(value["instVars"]) &&
    isStrings(value["classVars"]) &&
    isArrayOf(value["methods"], isMethodInfo) &&
    isArrayOf(value["classMethods"], isMethodInfo) &&
    isStrings(value["subclasses"])
  );
}

function isRelease(value: unknown): value is AllMethods["release"]["result"] {
  return (
    isRecord(value) && isNumber(value["released"]) && isNumber(value["live"])
  );
}

function isRoot(
  value: unknown,
): value is AllMethods["roots"]["result"][number] {
  return (
    isRecord(value) && isString(value["name"]) && isObjectRef(value["ref"])
  );
}

function isRoots(value: unknown): value is AllMethods["roots"]["result"] {
  return isArrayOf(value, isRoot);
}

function isPin(value: unknown): value is AllMethods["pin"]["result"] {
  return isRecord(value) && isString(value["name"]);
}

function isRemoved(value: unknown): value is { removed: boolean } {
  return isRecord(value) && isBoolean(value["removed"]);
}

function isSubscription(
  value: unknown,
): value is AllMethods["subscribe"]["result"] {
  return (
    isRecord(value) &&
    isString(value["subscription"]) &&
    isObjectRef(value["ref"])
  );
}

function isEnabled(value: unknown): value is { enabled: boolean } {
  return isRecord(value) && isBoolean(value["enabled"]);
}

function isUri(value: unknown): value is { uri: string } {
  return isRecord(value) && isString(value["uri"]);
}

/** The guard of the result of each method of protocol.ts. */
export const resultGuards: {
  [M in AnyMethodName]: Guard<AllMethods[M]["result"]>;
} = {
  hello: isInfo,
  methods: isStrings,
  apis: isStrings,
  history: isHistory,
  eval: isEvalResult,
  inspect: isObjectDetail,
  perform: isObjectRef,
  release: isRelease,
  roots: isRoots,
  pin: isPin,
  unpin: isRemoved,
  subscribe: isSubscription,
  unsubscribe: isRemoved,
  watchEnvironment: isEnabled,
  classes: isStrings,
  classInfo: isClassInfo,
  "lsp.available": isBoolean,
  "lsp.start": isJsonObject,
  "lsp.message": isNull,
  "document.setCurrent": isUri,
};

function isEvalResultParams(
  value: unknown,
): value is NotificationParams<"evalResult"> {
  return (
    isRecord(value) && isString(value["code"]) && isObjectRef(value["ref"])
  );
}

function isChangedParams(
  value: unknown,
): value is NotificationParams<"changed"> {
  return (
    isRecord(value) &&
    isString(value["subscription"]) &&
    isObjectRef(value["ref"])
  );
}

function isEnvChangedParams(
  value: unknown,
): value is NotificationParams<"envChanged"> {
  return (
    isRecord(value) &&
    isString(value["key"]) &&
    isNullableObjectRef(value["ref"])
  );
}

function isLspParams(value: unknown): value is NotificationParams<"lsp"> {
  return (
    isRecord(value) &&
    isString(value["message"]) &&
    isOptional(value["more"], isBoolean)
  );
}

function isUnreachableParams(
  value: unknown,
): value is NotificationParams<"unreachable"> {
  return isRecord(value) && isString(value["message"]);
}

/** The guard of the params of each notification of protocol.ts. */
export const notificationGuards: {
  [N in NotificationMethod]: Guard<NotificationParams<N>>;
} = {
  evalResult: isEvalResultParams,
  changed: isChangedParams,
  envChanged: isEnvChangedParams,
  lsp: isLspParams,
  unreachable: isUnreachableParams,
};

/** Whether `method` is a notification of protocol.ts. */
export function isNotificationMethod(
  method: string,
): method is NotificationMethod {
  return Object.hasOwn(notificationGuards, method);
}
