// What a cancelled reply says, and whether it offers Retry, by why it was
// cancelled. `onRunEnd` stores the reason with the reply; the chat reads it.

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
      // A reason a later @seclai/handlers adds fails the type check here, and
      // at runtime shows the cautious note.
      const unhandled: never = reason;
      void unhandled;
      return STOPPED_NOTE;
    }
  }
}

/**
 * Whether Retry is safe: only when no run is still going on Seclai. After
 * `stopped` the first run may still be generating (and billing), so a retry
 * would start a second one.
 *
 * This app turns on `keepReadingAfterDisconnect`, so with it the handlers
 * never report `stopped` or `not-sent`: when the user clicks Stop or leaves,
 * the run is still read to the end and its real reply saved. In practice only
 * `run-cancelled` reaches the chat, and a null reason only on a reply saved
 * by an older version of this app.
 */
export function canRetryCancelled(reason: CancelReason | null): boolean {
  return reason === "not-sent" || reason === "run-cancelled";
}
