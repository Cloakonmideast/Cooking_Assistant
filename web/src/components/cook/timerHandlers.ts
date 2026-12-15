import { useMemo } from "react";
import type { ActionName } from "../../api/types";
import { useKitchenActions } from "../../kitchen";
import { failureMessage } from "./cookModel";

export interface TimerHandlers {
  onPause: (id: number) => void;
  onResume: (id: number) => void;
  onExtend: (id: number, seconds: number) => void;
  onCancel: (id: number) => void;
  onAcknowledge: (id: number) => void;
}

/**
 * Timer taps as kitchen actions (the same path voice uses). `report` receives a plain-language
 * failure, so a tap that didn't reach the kitchen is never silent. Timer taps don't cut off the
 * assistant's voice.
 */
export function useTimerHandlers(report: (message: string) => void): TimerHandlers {
  const actions = useKitchenActions();
  return useMemo(() => {
    const send = (name: ActionName, args: Record<string, unknown>) => {
      void actions.action(name, args, { interrupt: false }).then((r) => {
        if (!r.ok) report(failureMessage(r));
      });
    };
    return {
      onPause: (id) => send("timer_pause", { id }),
      onResume: (id) => send("timer_resume", { id }),
      onExtend: (id, seconds) => send("timer_extend", { id, seconds }),
      onCancel: (id) => send("timer_cancel", { id }),
      onAcknowledge: (id) => actions.dismissFired(id),
    };
  }, [actions, report]);
}
