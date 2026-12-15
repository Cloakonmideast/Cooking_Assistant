import { createContext, useContext } from "react";
import type { Timer } from "../api/types";

export interface ShellTimersValue {
  /** True once the kitchen layer is providing live timers; false means "nobody is feeding this yet". */
  live: boolean;
  timers: Timer[];
  /** server_now - Date.now(), refreshed whenever the server sends its clock. */
  serverOffsetMs: number;
  onPause?: (id: number) => void;
  onResume?: (id: number) => void;
  onExtend?: (id: number, seconds: number) => void;
  onCancel?: (id: number) => void;
  onAcknowledge?: (id: number) => void;
}

export const EMPTY_TIMERS: ShellTimersValue = { live: false, timers: [], serverOffsetMs: 0 };

/**
 * The shell's rail and top bar read their timer strip from here. The kitchen layer wraps the
 * authenticated routes in <ShellTimersSlot.Provider value={...}>; until then it is empty.
 */
export const ShellTimersSlot = createContext<ShellTimersValue>(EMPTY_TIMERS);

export function useShellTimers(): ShellTimersValue {
  return useContext(ShellTimersSlot);
}
