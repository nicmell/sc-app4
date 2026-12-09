import { createContext, useContext, useEffect, useState } from "react";

import type { ReactElement, ReactNode } from "react";
import type { SclangService } from "sclang-rpc";

const SclangContext = createContext<SclangService | undefined>(undefined);

export interface SclangRpcProviderProps {
  readonly service: SclangService;
  readonly children?: ReactNode;
}

/** Gives `service` to the components under it. */
export function SclangRpcProvider({
  service,
  children,
}: SclangRpcProviderProps): ReactElement {
  return <SclangContext value={service}>{children}</SclangContext>;
}

/** The SclangService of the nearest SclangRpcProvider. */
export function useSclang(): SclangService {
  const service = useContext(SclangContext);
  if (!service) {
    throw new Error("useSclang needs a SclangRpcProvider above the component");
  }
  return service;
}

/** True while sclang answers. */
export function useSclangReady(): boolean {
  const service = useSclang();
  const [ready, setReady] = useState(false);
  useEffect(() => service.onReady(setReady), [service]);
  return ready;
}
