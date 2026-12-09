export type * from "./protocol.ts";
export { encodeRequest, type OscArgument } from "./codec.ts";
export {
  DISCONNECTED,
  INVALID_RESPONSE,
  NOT_CONNECTED,
  RpcError,
  SclangClient,
  TIMEOUT,
  type CallArgs,
  type CallOptions,
  type RpcFailure,
} from "./client.ts";
export { errorMessage } from "./error-message.ts";
export { isJson, isJsonObject, isRecord, type Guard } from "./guards.ts";
export { Listeners } from "./listeners.ts";
export {
  connectSclang,
  statusLight,
  statusText,
  type Bridge,
  type Connection,
  type Status,
} from "./connection.ts";
export { LspSession, REQUEST_FAILED } from "./lsp.ts";
export {
  createSclangService,
  type SclangService,
  type ScopedSclangService,
  type ServiceMethod,
} from "./service.ts";
export {
  CLOSE_REPLACED,
  websocketTransport,
  type CloseInfo,
  type Transport,
} from "./transport.ts";
