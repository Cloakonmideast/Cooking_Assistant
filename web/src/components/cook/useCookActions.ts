import { useCallback, useEffect, useRef, useState } from "react";
import type { CookState } from "../../api/types";
import { useKitchenActions } from "../../kitchen";
import { failureMessage } from "./cookModel";
import type { RunAction } from "./context";

/**
 * Sends cook actions through the kitchen and keeps the last failure for an inline error line.
 * The same tap twice while the first is still in flight is ignored (wet fingers double-tap).
 */
export function useCookActions(cook: CookState | null): {
  run: RunAction;
  error: string | null;
  clearError: () => void;
  reportError: (message: string) => void;
} {
  const actions = useKitchenActions();
  const [error, setError] = useState<string | null>(null);
  const cookRef = useRef(cook);
  cookRef.current = cook;
  const inFlight = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback<RunAction>(
    async (name, args, options = {}) => {
      const key = `${name}:${JSON.stringify(args ?? {})}`;
      if (inFlight.current.has(key)) return { ok: false };
      inFlight.current.add(key);
      try {
        const current = cookRef.current;
        const result = await actions.action(name, args, {
          ...(options.guard && current ? { expectedRev: current.rev } : {}),
          ...(options.interrupt === false ? { interrupt: false } : {}),
        });
        if (result.ok) {
          if (alive.current) setError(null);
          return { ok: true };
        }
        const message = failureMessage(result);
        if (!options.quiet && alive.current) setError(message);
        return { ok: false, message };
      } finally {
        inFlight.current.delete(key);
      }
    },
    [actions],
  );

  return { run, error, clearError: useCallback(() => setError(null), []), reportError: setError };
}
