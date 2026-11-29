import type { CancelReason } from "./types";

export const STOPPED_NOTE = "Stopped before this reply was saved. The run may still have finished on Seclai.";

export function cancelledNote(reason: CancelReason | null): string {
  switch (reason) {
    case "not-sent":
      return "Stopped before the request was sent. Nothing reached Seclai.";
    case "run-cancelled":
      return "The run was cancelled on Seclai.";
    case "stopped":
    case null:
      return STOPPED_NOTE;
    default: {
      // A reason added to @seclai/handlers fails the type check here.
      const unhandled: never = reason;
      void unhandled;
      return STOPPED_NOTE;
    }
  }
}

/** No Retry after `stopped`: the first run may still be going on Seclai. */
export function canRetryCancelled(reason: CancelReason | null): boolean {
  return reason === "not-sent" || reason === "run-cancelled";
}
