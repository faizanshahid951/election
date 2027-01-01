import { createContext, createElement, useContext, type ReactNode } from "react";
import type { Language } from "../../shared/language/language";

export type ShellContext = {
  notify: (msg: string) => void;
  live: Record<string, unknown> | null;
  liveError: string;
  reloadLive: () => void;
  language: Language;
};

const ShellReactContext = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const value = useContext(ShellReactContext);
  if (!value) {
    throw new Error("useShell must be used within AppShell");
  }
  return value;
}

export function ShellProvider({ value, children }: { value: ShellContext; children: ReactNode }) {
  return createElement(ShellReactContext.Provider, { value }, children);
}
