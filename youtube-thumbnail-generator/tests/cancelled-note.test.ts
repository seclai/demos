import { describe, expect, it } from "vitest";

import { canRetryCancelled, cancelledNote, STOPPED_NOTE } from "../app/lib/cancelled-note";
import type { CancelReason } from "../app/lib/types";

describe("cancelled replies", () => {
  it("offers Retry only when no run is left going on Seclai", () => {
    expect(canRetryCancelled("not-sent")).toBe(true);
    expect(canRetryCancelled("run-cancelled")).toBe(true);
    expect(canRetryCancelled("stopped")).toBe(false);
    expect(canRetryCancelled(null)).toBe(false);
  });

  it("shows the cautious note for a reason it doesn't know", () => {
    expect(cancelledNote(null)).toBe(STOPPED_NOTE);
    expect(cancelledNote("timeout" as CancelReason)).toBe(STOPPED_NOTE);
    expect(cancelledNote("run-cancelled")).toBe("The run was cancelled on Seclai.");
  });
});
