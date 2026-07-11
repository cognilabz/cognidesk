import type { CognideskClient, ListConversationsResult } from "@cognidesk/react";
import { usePollingResource } from "./use-polling-resource";

export type DiscordGatewayStatus = { enabled?: boolean; ready?: boolean };
export type ConversationSummary = ListConversationsResult["conversations"][number];

export function useFlightResources(input: { activeConversationId: string | null; agentId: string; apiBaseUrl: string; client: CognideskClient }) {
  const conversations = usePollingResource({ intervalMs: 2_500, load: async () => (await input.client.listConversations({ agentId: input.agentId, limit: 50 })).conversations });
  const events = usePollingResource({ enabled: Boolean(input.activeConversationId), intervalMs: 2_500, load: async () => input.activeConversationId ? (await input.client.listEvents(input.activeConversationId)).events : [] });
  const discord = usePollingResource({
    intervalMs: 2_500,
    load: async (signal) => {
      const response = await fetch(`${input.apiBaseUrl}/demo/discord/status`, { signal });
      if (!response.ok) throw new Error(`Discord status request failed with ${response.status}`);
      return parseDiscordGatewayStatus(await response.json());
    },
  });
  return { conversations, discord, events };
}

function parseDiscordGatewayStatus(value: unknown): DiscordGatewayStatus | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return { enabled: record.enabled === true, ready: record.ready === true };
}
