import { describe, expect, it } from "vitest";
import {
  createChannelEventRequestBody,
  createMessageChannelEventInput,
} from "../src/index.js";

describe("channel event input normalization", () => {
  it("normalizes shortcut message fields into the canonical envelope", () => {
    expect(createMessageChannelEventInput({
      channel: "chat",
      text: "Hello",
      conversationId: "conversation-1",
    })).toMatchObject({
      conversationId: "conversation-1",
      event: {
        channel: "chat",
        nature: "message",
        direction: "inbound",
        intent: "customer-message",
        actor: { type: "customer" },
        payload: { text: "Hello" },
      },
    });
  });

  it("removes runtime-only callbacks from request bodies", () => {
    const signal = new AbortController().signal;
    const body = createChannelEventRequestBody({
      channel: "email",
      text: "Need help",
      signal,
      onAssistantTextDelta: () => undefined,
    });

    expect(body).not.toHaveProperty("signal");
    expect(body).not.toHaveProperty("onAssistantTextDelta");
  });
});
