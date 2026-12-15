import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

interface ShellMetaValue {
  title: string | null;
  setTitle: (t: string | null) => void;
}
const ShellMetaContext = createContext<ShellMetaValue>({ title: null, setTitle: () => {} });

export function ShellMetaProvider({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState<string | null>(null);
  const value = useMemo(() => ({ title, setTitle }), [title]);
  return <ShellMetaContext.Provider value={value}>{children}</ShellMetaContext.Provider>;
}

export function useShellTitle(): string | null {
  return useContext(ShellMetaContext).title;
}

/**
 * Sets the browser tab title ("{title} · Cooking Assistant"). Pass the recipe name, for example.
 * Pass null/undefined to use the section name.
 */
export function usePageTitle(title: string | null | undefined): void {
  const { setTitle } = useContext(ShellMetaContext);
  useEffect(() => {
    setTitle(title ?? null);
    return () => setTitle(null);
  }, [title, setTitle]);
}
