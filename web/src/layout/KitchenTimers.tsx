import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "../auth";
import { useToast } from "../components/ui";
import { useTimerHandlers } from "../components/cook/timerHandlers";
import { getKitchen } from "../kitchen";
import type { KitchenState } from "../kitchen";
import { EMPTY_TIMERS, ShellTimersSlot, type ShellTimersValue } from "./ShellTimersSlot";

function useKitchenField<T>(select: (s: KitchenState) => T): T {
  const store = getKitchen();
  // Reads the store without connecting it: the socket only starts once someone is signed in.
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}

const selectTimers = (s: KitchenState) => s.timers;
const selectOffset = (s: KitchenState) => s.serverOffsetMs;

/**
 * Feeds the shell's timer strip from the kitchen store, and keeps the kitchen socket running while
 * someone is signed in. Signed out, the strip is empty and nothing connects.
 */
export function KitchenTimers({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const toast = useToast();
  const timers = useKitchenField(selectTimers);
  const serverOffsetMs = useKitchenField(selectOffset);
  const handlers = useTimerHandlers(toast.error);
  const signedIn = user !== null;

  useEffect(() => {
    if (signedIn) getKitchen().ensureConnected();
  }, [signedIn]);

  const value = useMemo<ShellTimersValue>(
    () => (signedIn ? { live: true, timers, serverOffsetMs, ...handlers } : EMPTY_TIMERS),
    [signedIn, timers, serverOffsetMs, handlers],
  );
  return <ShellTimersSlot.Provider value={value}>{children}</ShellTimersSlot.Provider>;
}
