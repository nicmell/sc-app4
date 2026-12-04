import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
// Types only: a value imported from the rest of the package would bring a second copy of the client into the
// bundle of a plugin, next to the copy that Module Federation shares as sclang-rpc.
import type { SclangService } from "../service.ts";

const SclangContext = createContext<SclangService | undefined>(undefined);

/** Gives the components under it `service`, which `useSclang` returns. */
export function SclangRpcProvider({ service, children }: { service: SclangService; children?: ReactNode }) {
  return <SclangContext value={service}>{children}</SclangContext>;
}

/** The SclangService of the nearest SclangRpcProvider. */
export function useSclang(): SclangService {
  const service = useContext(SclangContext);
  if (!service) throw new Error("useSclang needs a SclangRpcProvider above the component");
  return service;
}

/** True while sclang answers. */
export function useSclangReady(): boolean {
  const service = useSclang();
  const [ready, setReady] = useState(false);
  useEffect(() => service.onReady(setReady), [service]);
  return ready;
}
