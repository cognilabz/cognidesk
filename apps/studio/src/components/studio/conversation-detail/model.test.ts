import { describe, expect, it } from "vitest";
import { createConversationDetailViewModel } from "./model";

describe("createConversationDetailViewModel", () => {
  it("normalizes untrusted snapshots", () => {
    expect(createConversationDetailViewModel(null, {
      activeJourneyId: "booking",
      activeStateIds: ["choose"],
      lifecycle: "active",
    })).toMatchObject({ activeJourneyLabel: "booking", activeStateIds: ["choose"], lifecycle: "active" });
    expect(createConversationDetailViewModel(null, { activeStateIds: [1], lifecycle: 4 })).toMatchObject({
      activeJourneyLabel: "-",
      activeStateIds: [],
      lifecycle: "unknown",
    });
  });
});
