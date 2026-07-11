import { z } from "zod";
import type { StudioConversationRow } from "../types";

const snapshotSchema = z.object({
  activeJourneyId: z.string().optional(),
  activeStateIds: z.array(z.string()).optional(),
  lifecycle: z.string().optional(),
}).passthrough();

export type ConversationDetailViewModel = {
  activeJourneyId?: string;
  activeJourneyLabel: string;
  activeStateIds: string[];
  lifecycle: string;
  snapshot: Record<string, unknown>;
};

export function createConversationDetailViewModel(
  conversation: StudioConversationRow | null,
  snapshotInput: unknown,
): ConversationDetailViewModel {
  const parsed = snapshotSchema.safeParse(snapshotInput);
  const snapshot = parsed.success ? parsed.data : {};
  const activeJourneyId = conversation?.activeJourneyId ?? snapshot.activeJourneyId;
  return {
    ...(activeJourneyId ? { activeJourneyId } : {}),
    activeJourneyLabel: activeJourneyId ?? "-",
    activeStateIds: conversation?.activeStateIds.length
      ? conversation.activeStateIds
      : snapshot.activeStateIds ?? [],
    lifecycle: conversation?.lifecycle ?? snapshot.lifecycle ?? "unknown",
    snapshot,
  };
}
