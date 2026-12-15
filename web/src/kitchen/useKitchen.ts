import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { Timer } from "../api/types";
import { remainingMs, useNow } from "./clock";
import type { KitchenState } from "./model";
import { type FocusIds, type KitchenActions, getKitchen } from "./store";
import type { Screen } from "./socket";

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(rb, k) && Object.is(ra[k], rb[k]));
}

/**
 * Subscribe to a slice of the kitchen state. Connects the socket on first use.
 * The selector must be pure. If it builds a new object or array each time, pass `shallowEqual`
 * as the second argument (or select single fields) to avoid needless re-renders.
 */
export function useKitchen<T>(selector: (state: KitchenState) => T, isEqual: (a: T, b: T) => boolean = Object.is): T {
  const store = getKitchen();
  const cache = useRef<{ state: KitchenState; selector: (s: KitchenState) => T; value: T } | null>(null);

  useEffect(() => {
    store.ensureConnected();
  }, [store]);

  const getSnapshot = useCallback((): T => {
    const state = store.getState();
    const c = cache.current;
    if (c && c.state === state && c.selector === selector) return c.value;
    const next = selector(state);
    if (c && isEqual(c.value, next)) {
      cache.current = { state, selector, value: c.value };
      return c.value;
    }
    cache.current = { state, selector, value: next };
    return next;
  }, [store, selector, isEqual]);

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/** The pre-bound, referentially stable actions. Doesn't subscribe, never re-renders. */
export function useKitchenActions(): KitchenActions {
  return getKitchen().actions;
}

/**
 * Tell the server which screen this device is on while the component is mounted
 * (so the right device gets the draft/cook updates). Resets to "other" on unmount.
 */
export function useKitchenFocus(screen: Screen, ids: FocusIds = {}): void {
  const { cookId, draftId } = ids;
  useEffect(() => {
    const k = getKitchen();
    k.ensureConnected();
    k.actions.focus(screen, { cookId, draftId });
    return () => k.actions.focus("other");
  }, [screen, cookId, draftId]);
}

/** Milliseconds left on a timer, re-rendering every `intervalMs` (default 250 ms). */
export function useTimerRemaining(timer: Timer, intervalMs: number = 250): number {
  const offset = useKitchen((s) => s.serverOffsetMs);
  const now = useNow(intervalMs);
  return remainingMs(timer, offset, now);
}
