import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
// By the name of the package, never by a relative path: Module Federation shares sclang-rpc by its name, and a
// relative import would bring a second copy of the client into the bundle of a plugin.
import {
  connectSclang,
  createSclangService,
  evaluateOnReady,
  type Bridge,
  type Connection,
  type SclangService,
  type Status,
} from "sclang-rpc";

interface Sclang {
  service: SclangService;
  /** The connection that the provider made from a bridge. */
  connection?: Connection;
}

const SclangContext = createContext<Sclang | undefined>(undefined);

// A connection has no close, and StrictMode mounts a provider twice: two connections would take the bridge from each
// other. So a provider with a bridge makes one connection per page and bridge.
const fromBridge = new Map<string, Required<Sclang>>();

function sclangOf(bridge: Bridge | undefined): Required<Sclang> {
  const key = JSON.stringify(bridge ?? null);
  let sclang = fromBridge.get(key);
  if (!sclang) {
    const connection = connectSclang(bridge);
    sclang = { connection, service: createSclangService(connection) };
    fromBridge.set(key, sclang);
  }
  return sclang;
}

export type SclangRpcProviderProps = { children?: ReactNode } & (
  | { service: SclangService }
  | {
      /** The bridge of the page, such as `window.__SCLANG_RPC__`. */
      bridge: Bridge | undefined;
      /** sclang code to evaluate each time sclang answers. */
      main?: string;
    }
);

/** Gives the components under it `service`, or the service of a connection of its own to `bridge`. */
export function SclangRpcProvider(props: SclangRpcProviderProps) {
  const service = "service" in props ? props.service : undefined;
  const bridge = "bridge" in props ? props.bridge : undefined;
  const main = "main" in props ? props.main : undefined;
  const sclang = useMemo<Sclang>(() => (service ? { service } : sclangOf(bridge)), [service, JSON.stringify(bridge ?? null)]);
  useEffect(() => {
    if (!main) return;
    return evaluateOnReady(sclang.service, main, (error) => console.error(`sclang could not run main: ${error.message}`));
  }, [sclang, main]);
  return <SclangContext value={sclang}>{props.children}</SclangContext>;
}

/** The SclangService of the nearest SclangRpcProvider. */
export function useSclang(): SclangService {
  const sclang = useContext(SclangContext);
  if (!sclang) throw new Error("useSclang needs a SclangRpcProvider above the component");
  return sclang.service;
}

/** True while sclang answers. */
export function useSclangReady(): boolean {
  const service = useSclang();
  const [ready, setReady] = useState(false);
  useEffect(() => service.onReady(setReady), [service]);
  return ready;
}

/** The status of the connection of the nearest SclangRpcProvider with a bridge, or undefined with a service. */
export function useSclangStatus(): Status | undefined {
  const connection = useContext(SclangContext)?.connection;
  const [status, setStatus] = useState<Status | undefined>();
  useEffect(() => connection?.onStatus(setStatus), [connection]);
  return status;
}
