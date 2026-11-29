// What a cancelled reply says, by why it was cancelled. Stored in the reply's
// `error` column by `onRunEnd`, and shared with the chat for replies saved
// before the reason was stored.

import type { RunOutcome } from "@seclai/handlers";

export const STOPPED_NOTE = "Stopped before this reply was saved. The run may still have finished on Seclai.";

export function cancelledNote(reason: RunOutcome["reason"]): string {
  switch (reason) {
    case "not-sent":
      return "Stopped before the request was sent. Nothing reached Seclai.";
    case "run-cancelled":
      return "The run was cancelled on Seclai.";
    case "stopped":
    case undefined:
      return STOPPED_NOTE;
    default: {
      // A reason a later @seclai/handlers adds fails the type check here.
      const unhandled: never = reason;
      return unhandled;
    }
  }
}
