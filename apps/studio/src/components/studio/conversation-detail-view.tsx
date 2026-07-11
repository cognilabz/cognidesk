"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowLeft, ChevronDown, GitBranch, ListChecks, MessageSquare, SlidersHorizontal, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { StudioAgentIntrospection } from "@cognidesk/studio-contracts";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { JourneyGraph } from "../journey-graph";
import type { StudioConversationRow } from "./types";
import { formatDateTime } from "./format";
import { Metric, PageHeader, Panel, PanelHeader } from "./ui";
import { createConversationDetailViewModel } from "./conversation-detail/model";
import { ConversationTranscript } from "./conversation-detail/transcript";
import { BubbleDetailDialog, CustomerRelationPanel, JourneyContextBadge } from "./conversation-detail/detail-dialog";

export function ConversationDetailView(props: {
  conversationId: string;
  conversation: StudioConversationRow | null;
  conversationError: string | null;
  events: unknown[];
  eventsError: string | null;
  introspection: StudioAgentIntrospection | null;
  introspectionError: string | null;
  snapshot: unknown;
  snapshotError: string | null;
}) {
  const detailModel = useMemo(
    () => createConversationDetailViewModel(props.conversation, props.snapshot),
    [props.conversation, props.snapshot],
  );
  const { activeJourneyId, activeJourneyLabel, activeStateIds, lifecycle, snapshot } = detailModel;
  const transcriptRows = useMemo(
    () => messageTranscriptRows(props.events),
    [props.events],
  );
  const traceIds = props.conversation?.traceIds ?? traceIdsFromEvents(props.events);
  const [detailMessageKey, setDetailMessageKey] = useState<string | null>(null);
  const detailMessage = detailMessageKey
    ? transcriptRows.find((message) => message.key === detailMessageKey) ?? null
    : null;
  const detailJourneyContext = detailJourneyContextForMessage(detailMessage);
  const detailJourneyId = detailJourneyContext.journeyId;
  const detailStateIds = detailJourneyContext.stateIds;
  const detailJourney = detailJourneyForContext(props.introspection?.journeys, detailJourneyContext);
  const detailMessageAnalysis = useMemo(
    () => bubbleAnalysisForMessage(props.events, detailMessage),
    [detailMessage, props.events],
  );
  const detailEventRows = useMemo(() => eventTableRows(props.events), [props.events]);
  const customerRelation = props.conversation?.customerRelation ?? null;

  return (
    <section>
      <PageHeader
        eyebrow="Conversation session"
        title={props.conversation?.customerLabel ?? `Conversation ${props.conversationId.slice(0, 8)}`}
        description={props.conversation?.summary ?? props.conversationError ?? "Runtime events and snapshot for the selected conversation."}
        actions={(
          <Link className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 transition hover:bg-slate-50" href="/">
            <ArrowLeft size={16} />
            Overview
          </Link>
        )}
      />
      <div className="space-y-6 px-8 py-6">
        <section className="grid grid-cols-4 gap-3 max-xl:grid-cols-2 max-md:grid-cols-1">
          <Metric label="State" value={labelLifecycle(lifecycle)} detail={props.conversationError ?? (props.conversation?.updatedAt ? `Updated ${formatDateTime(props.conversation.updatedAt)}` : "Live snapshot")} tone={lifecycle === "handoff" ? "red" : lifecycle === "active" ? "blue" : "green"} />
          <Metric label="Journey" value={activeJourneyLabel} detail={activeStateIds.length ? activeStateIds.join(", ") : "No active state"} tone="violet" />
          <Metric label="Messages" value={String(transcriptRows.length)} detail={props.eventsError ?? `${props.events.length} runtime events`} tone="slate" />
          <Metric label="Traces" value={String(traceIds.length)} detail={traceIds[0] ?? "No trace IDs"} tone="blue" />
        </section>

        {customerRelation ? <CustomerRelationPanel relation={customerRelation} /> : null}

        <ConversationTranscript error={props.eventsError} isUserAligned={isUserTranscriptRole} rows={transcriptRows} onSelect={setDetailMessageKey} renderContext={(message) => <JourneyContextBadge context={message} compact />} />
      </div>
      <BubbleDetailDialog
        allEventRows={detailEventRows}
        key={detailMessage?.key ?? "conversation-bubble-dialog"}
        analysis={detailMessageAnalysis}
        eventCount={props.events.length}
        graphError={props.introspectionError}
        journey={detailJourney}
        message={detailMessage}
        onOpenChange={(open) => {
          if (!open) setDetailMessageKey(null);
        }}
        open={Boolean(detailMessage)}
        stateIds={detailStateIds}
        {...(detailJourneyId ? { journeyId: detailJourneyId } : {})}
      />
    </section>
  );
}

export type EventRow = {
  key: string;
  eventIndex: number;
  offset: string;
  createdAt: string;
  type: string;
  signal: string;
  traceId: string;
  summary: string;
};

export type TranscriptRow = {
  key: string;
  role: string;
  offset: string;
  createdAt: string;
  traceId: string;
  text: string;
  journeyId?: string;
  stateIds: string[];
};

export type JourneyStepContext = {
  journeyId?: string;
  stateIds: string[];
};

export type BubbleAnalysis = {
  relatedRows: EventRow[];
  traceRows: EventRow[];
  journeyRows: EventRow[];
  nearbyRows: EventRow[];
};

type BubbleDetailTab = "message" | "journey" | "events";
type EventTableMatchFilter = "related" | "trace" | "journey" | "unmatched";
type EventHeaderFilterOption<T extends string> = { value: T; label: string; description?: string; count?: number };

export type EventTableFilterState = {
  query: string;
  types: string[];
  signals: string[];
  matches: EventTableMatchFilter[];
};

const emptyEventTableFilter: EventTableFilterState = {
  query: "",
  types: [],
  signals: [],
  matches: [],
};

const eventMatchFilterOptions: Array<EventHeaderFilterOption<EventTableMatchFilter>> = [
  { value: "related", label: "Bubble related", description: "Events directly tied to the selected bubble" },
  { value: "trace", label: "Trace", description: "Events in the same telemetry trace" },
  { value: "journey", label: "Journey", description: "Events in the related journey context" },
  { value: "unmatched", label: "Unmatched", description: "Events outside bubble, trace, and journey matches" },
];
export { filterEventTableRows } from "./conversation-detail/detail-dialog";

export function messageTranscriptRows(events: unknown[]): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  const contexts = journeyContextsForEvents(events);
  let pendingRole: string | undefined;
  let pendingContext: JourneyStepContext | undefined;
  for (const [index, event] of events.entries()) {
    const record = asRecord(event);
    const data = asRecord(record?.data);
    const type = stringField(record, "type");
    if (type === "message.started") {
      pendingRole = stringField(data, "role") ?? pendingRole;
      pendingContext = contexts[index];
      continue;
    }
    if (type !== "message.completed") continue;
    const text = stringField(data, "text");
    if (!text) continue;
    rows.push(transcriptRow(record, pendingRole ?? stringField(data, "role") ?? "message", text, index, contextForRow(contexts[index], pendingContext)));
    pendingRole = undefined;
    pendingContext = undefined;
  }
  return dedupeTranscriptRows([...rows, ...channelTranscriptRows(events, contexts)])
    .sort((left, right) => numericOffset(left) - numericOffset(right));
}

export function detailJourneyContextForMessage(message: TranscriptRow | null): JourneyStepContext {
  if (!message?.journeyId || message.stateIds.length === 0) return { stateIds: [] };
  return {
    journeyId: message.journeyId,
    stateIds: message.stateIds,
  };
}

export function detailJourneyForContext(
  journeys: StudioAgentIntrospection["journeys"] | undefined,
  context: JourneyStepContext,
) {
  if (!context.journeyId || context.stateIds.length === 0) return null;

  const journey = journeys?.find((candidate) => candidate.id === context.journeyId) ?? null;
  if (!journey) return null;

  const graphStateIds = new Set(
    journey.graph.states.length > 0
      ? journey.graph.states.map((state) => state.id)
      : [journey.id],
  );
  return context.stateIds.some((stateId) => graphStateIds.has(stateId)) ? journey : null;
}

function channelTranscriptRows(events: unknown[], contexts: JourneyStepContext[]): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  for (const [index, event] of events.entries()) {
    const record = asRecord(event);
    const data = asRecord(record?.data);
    const type = stringField(record, "type");
    const text = stringField(data, "text") ?? stringField(asRecord(data?.payload), "text");
    if (!text) continue;
    if (type === "channel.received" || type === "channel.event.received") {
      rows.push(transcriptRow(record, "customer", text, index, contexts[index]));
    }
    if (type === "channel.sent") {
      rows.push(transcriptRow(record, "assistant", text, index, contexts[index]));
    }
  }
  return rows;
}

function transcriptRow(record: Record<string, unknown> | null, role: string, text: string, index: number, context?: JourneyStepContext): TranscriptRow {
  const row: TranscriptRow = {
    key: stringField(record, "id") ?? `${role}-${index}`,
    role,
    offset: numberField(record, "offset")?.toString() ?? "-",
    createdAt: stringField(record, "createdAt") ? formatDateTime(stringField(record, "createdAt") as string) : "-",
    traceId: stringField(asRecord(record?.telemetry), "traceId") ?? "-",
    text,
    stateIds: context?.stateIds ?? [],
  };
  if (context?.journeyId) row.journeyId = context.journeyId;
  return row;
}

function dedupeTranscriptRows(rows: TranscriptRow[]) {
  const uniqueRows: TranscriptRow[] = [];
  for (const row of rows) {
    const duplicate = uniqueRows.some((candidate) => {
      const sameRole = normalizeTranscriptRole(candidate.role) === normalizeTranscriptRole(row.role);
      const sameText = candidate.text.trim() === row.text.trim();
      if (!sameRole || !sameText) return false;
      if (candidate.traceId !== "-" && row.traceId !== "-") return candidate.traceId === row.traceId;
      return candidate.createdAt === row.createdAt;
    });
    if (!duplicate) uniqueRows.push(row);
  }
  return uniqueRows;
}

function normalizeTranscriptRole(role: string) {
  return role === "customer" ? "user" : role;
}

function isUserTranscriptRole(role: string) {
  return normalizeTranscriptRole(role) === "user";
}

function numericOffset(row: TranscriptRow) {
  const parsed = Number(row.offset);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

function journeyContextsForEvents(events: unknown[], fallbackContext?: JourneyStepContext) {
  let current = normalizeJourneyContext(fallbackContext);
  return events.map((event) => {
    const record = asRecord(event);
    const data = asRecord(record?.data);
    const type = stringField(record, "type") ?? "";
    const directJourneyId = eventJourneyId(data);
    const directStateIds = eventStateIds(data);

    if (type === "journey.completed") {
      const completedJourneyId = directJourneyId ?? current.journeyId;
      const completedContext = normalizeJourneyContext({
        ...(completedJourneyId ? { journeyId: completedJourneyId } : {}),
        stateIds: directStateIds.length ? directStateIds : current.stateIds,
      });
      current = { stateIds: [] };
      return completedContext;
    }

    if (type === "journey.activated" && directJourneyId) {
      current = { journeyId: directJourneyId, stateIds: [] };
      return current;
    }

    if (type === "journey.state.entered" && directJourneyId && directStateIds.length) {
      current = { journeyId: directJourneyId, stateIds: directStateIds };
      return current;
    }

    const nextJourneyId = directJourneyId ?? current.journeyId;
    current = normalizeJourneyContext({
      ...(nextJourneyId ? { journeyId: nextJourneyId } : {}),
      stateIds: directStateIds.length ? directStateIds : current.stateIds,
    });
    return current;
  });
}

function eventJourneyId(data: Record<string, unknown> | null) {
  return stringField(data, "journeyId")
    ?? stringField(asRecord(data?.target), "journeyId");
}

function eventStateIds(data: Record<string, unknown> | null) {
  const explicitStateIds = stringArrayField(data, "activeStateIds");
  if (explicitStateIds.length) return explicitStateIds;
  const directStateId = stringField(data, "stateId")
    ?? stringField(asRecord(data?.target), "stateId");
  return directStateId ? [directStateId] : [];
}

function contextForRow(current?: JourneyStepContext, pending?: JourneyStepContext) {
  if (current?.journeyId || current?.stateIds.length) return current;
  return pending;
}

function normalizeJourneyContext(context?: JourneyStepContext): JourneyStepContext {
  return {
    ...(context?.journeyId ? { journeyId: context.journeyId } : {}),
    stateIds: Array.from(new Set(context?.stateIds ?? [])),
  };
}

export function bubbleAnalysisForMessage(events: unknown[], message: TranscriptRow | null): BubbleAnalysis {
  if (!message) {
    return {
      relatedRows: [],
      traceRows: [],
      journeyRows: [],
      nearbyRows: [],
    };
  }

  const rows = eventTableRows(events);
  const messageOffset = numericOffset(message);
  const traceRows = message.traceId !== "-"
    ? rows.filter((row) => row.traceId === message.traceId)
    : [];
  const journeyRows = rows.filter((row) => eventMatchesJourneyContext(events[row.eventIndex], message));
  const nearbyRows = Number.isFinite(messageOffset)
    ? rows
      .filter((row) => {
        const offset = numericEventOffset(row);
        return offset <= messageOffset && offset >= Math.max(0, messageOffset - 16);
      })
      .slice(-8)
    : [];

  return {
    traceRows,
    journeyRows,
    nearbyRows,
    relatedRows: uniqueEventRows([
      ...traceRows,
      ...journeyRows,
      ...nearbyRows,
    ]).sort((left, right) => numericEventOffset(left) - numericEventOffset(right)),
  };
}

function eventMatchesJourneyContext(event: unknown, context: JourneyStepContext) {
  const data = asRecord(asRecord(event)?.data);
  const journeyId = eventJourneyId(data);
  const stateIds = eventStateIds(data);
  return Boolean(context.journeyId && journeyId === context.journeyId)
    || stateIds.some((stateId) => context.stateIds.includes(stateId));
}

function uniqueEventRows(rows: EventRow[]) {
  const seen = new Set<string>();
  const uniqueRows: EventRow[] = [];
  for (const row of rows) {
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    uniqueRows.push(row);
  }
  return uniqueRows;
}

function numericEventOffset(row: EventRow) {
  const parsed = Number(row.offset);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

export function eventTableRows(events: unknown[]): EventRow[] {
  return events.map((event, index) => {
    const record = asRecord(event);
    const data = asRecord(record?.data);
    const type = stringField(record, "type") ?? "-";
    return {
      key: stringField(record, "id") ?? `${type}-${index}`,
      eventIndex: index,
      offset: numberField(record, "offset")?.toString() ?? "-",
      createdAt: stringField(record, "createdAt") ? formatDateTime(stringField(record, "createdAt") as string) : "-",
      type,
      signal: eventSignal(type, data),
      traceId: stringField(asRecord(record?.telemetry), "traceId") ?? "-",
      summary: eventSummary(type, data),
    };
  });
}

function eventSignal(type: string, data: Record<string, unknown> | null) {
  return stringField(data, "role")
    ?? stringField(data, "speaker")
    ?? stringField(data, "journeyId")
    ?? stringField(data, "stateId")
    ?? stringField(data, "toolName")
    ?? stringField(data, "actionName")
    ?? stringField(asRecord(data?.channel), "channel")
    ?? type.split(".")[0]
    ?? "-";
}

function eventSummary(type: string, data: Record<string, unknown> | null) {
  const text = stringField(data, "text")
    ?? stringField(data, "textDelta")
    ?? stringField(data, "partialText")
    ?? stringField(data, "message")
    ?? stringField(data, "reason")
    ?? stringField(data, "error");
  if (text) return truncate(text, 260);
  if (type === "message.generated") {
    const textLength = numberField(data, "textLength");
    const toolCallCount = numberField(data, "toolCallCount");
    return [`${textLength ?? 0} chars`, toolCallCount ? `${toolCallCount} tool calls` : ""].filter(Boolean).join(", ");
  }
  if (type === "tool.completed" || type === "action.completed") {
    const success = data?.success;
    return success === undefined ? "Completed" : success ? "Completed successfully" : "Completed with error";
  }
  return truncate(formatJson(data), 260);
}

function traceIdsFromEvents(events: unknown[]) {
  return Array.from(new Set(events.map((event) => stringField(asRecord(asRecord(event)?.telemetry), "traceId")).filter((traceId): traceId is string => Boolean(traceId))));
}

function snapshotRecord(snapshot: unknown) {
  return asRecord(asRecord(snapshot)?.snapshot ?? snapshot);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function stringField(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numberField(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stringArrayField(record: Record<string, unknown> | null, key: string) {
  const value = record?.[key];
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function formatJson(value: unknown) {
  if (value === undefined) return "-";
  return JSON.stringify(value, null, 2) ?? "-";
}

function truncate(value: string, maxLength: number) {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}...` : value;
}

function labelLifecycle(value: string) {
  return value[0]?.toUpperCase() + value.slice(1);
}
