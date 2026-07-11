import type { ReactNode } from "react";
import { Panel, PanelHeader } from "../ui";
import type { TranscriptRow } from "../conversation-detail-view";

export function ConversationTranscript(props: {
  error: string | null;
  isUserAligned: (role: string) => boolean;
  onSelect: (key: string) => void;
  renderContext: (message: TranscriptRow) => ReactNode;
  rows: TranscriptRow[];
}) {
  return (
    <Panel className="mx-auto w-full max-w-5xl">
      <PanelHeader title="Chat history" detail={props.rows.length ? "Click a bubble to inspect journey, trace, graph, and events." : props.error ?? "No message events captured"} />
      <div className="grid gap-3 p-5" data-conversation-transcript-list="true">
        {props.rows.length ? props.rows.map((message) => {
          const userAligned = props.isUserAligned(message.role);
          return (
            <div className={`flex w-full ${userAligned ? "justify-end" : "justify-start"}`} data-conversation-message-align={userAligned ? "right" : "left"} data-conversation-message-row="true" key={message.key}>
              <button aria-label={`Open details for ${message.role} message at offset ${message.offset}`} className={`group flex w-full border-0 bg-transparent p-0 ${userAligned ? "justify-end" : "justify-start"} text-left focus:outline-none`} data-conversation-message-bubble="true" type="button" onClick={() => props.onSelect(message.key)}>
                <span className={`block min-w-0 max-w-[min(76ch,100%)] rounded-lg border p-4 transition group-hover:-translate-y-px group-hover:shadow-sm group-focus-visible:ring-2 group-focus-visible:ring-blue-200 ${userAligned ? "border-blue-300 bg-blue-50 group-hover:bg-blue-100 dark:border-blue-500/70 dark:bg-blue-950/45 dark:group-hover:bg-blue-900/55" : "border-slate-200 bg-white group-hover:bg-slate-50 dark:bg-slate-900/70 dark:group-hover:bg-slate-800/80"}`} data-conversation-message-bubble-surface="true">
                  <span className={`mb-2 flex flex-wrap items-center gap-2 text-xs ${userAligned ? "text-blue-700 dark:text-blue-200/80" : "text-slate-500 dark:text-slate-400"}`}>
                    <span className={`font-medium uppercase ${userAligned ? "text-blue-900 dark:text-blue-100" : "text-slate-700 dark:text-slate-200"}`}>{message.role}</span>
                    <span>{message.createdAt}</span><span>offset {message.offset}</span>{props.renderContext(message)}
                    {message.traceId !== "-" ? <span className="truncate">trace {message.traceId}</span> : null}
                  </span>
                  <span className={`block whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere] ${userAligned ? "text-slate-900 dark:text-blue-50" : "text-slate-800 dark:text-slate-100"}`}>{message.text}</span>
                </span>
              </button>
            </div>
          );
        }) : <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No customer or assistant messages were found in the runtime events.</div>}
      </div>
    </Panel>
  );
}
