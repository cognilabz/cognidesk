import type { StudioConfigurationSurface } from "@cognidesk/studio-contracts";
import {
  capabilityAvailabilityRows, channelBehaviorRows, channelConfigurationRows, channelFlowRows,
  channelHandoffRows, channelPolicyRows, channelSetRows, integrationLifecycleRows,
  providerCredentialRows, providerPackageRows, providerReadinessRows,
} from "../data";
import { formatDateTime } from "../format";
import { DataTable, EmptyState, Panel, PanelHeader } from "../ui";

export function ConfigurationSection(props: { configuration: StudioConfigurationSurface | null; error?: string | null }) {
  if (!props.configuration) return <EmptyState title="Configuration surface" text={props.error ?? "No configuration surface returned by the Studio Adapter."} />;
  const configuration = props.configuration;
  const tables = [
    ["Channel sets", ["Set", "State", "Channel IDs", "Channel kinds", "Conversation continuity", "Metadata"], channelSetRows(configuration), "No channel sets returned."],
    ["Channels", ["ID", "Channel", "Audience", "State", "Sets", "Providers", "Capabilities", "Policies", "Metadata"], channelConfigurationRows(configuration), "No channel configuration returned."],
    ["Flow activation by channel", ["Channel", "Journey", "State", "Policies", "Providers", "Reason", "Metadata"], channelFlowRows(configuration), "No per-channel flow activation returned."],
    ["Outbound and handoff policy", ["Channel", "Policy", "State", "Providers / destinations", "Gate", "Policy IDs", "Metadata"], channelHandoffRows(configuration), "No outbound or handoff policy returned."],
    ["SDK policy details", ["Channel", "Policy", "Owner", "Fields"], channelPolicyRows(configuration), "No SDK policy details returned."],
    ["Channel behavior", ["Channel", "Tone", "Max words", "Max chars", "Markdown", "Widgets", "Draft first", "Other policy"], channelBehaviorRows(configuration), "No channel behavior policy returned."],
    ["Integration readiness", ["Integration", "ID", "Category", "Catalog", "Target", "Readiness", "Status", "Credentials", "Blockers"], integrationLifecycleRows(configuration), "No integration readiness metadata returned."],
    ["Provider packages", ["Provider", "Package", "Category", "Trust", "Coverage", "Directions", "Audience", "Capabilities", "Credentials", "Privacy", "Limitations", "Maintainers", "Metadata"], providerPackageRows(configuration), "No provider packages returned."],
    ["Capability availability", ["Provider", "Capability", "Status", "Enabled for", "Blockers", "Metadata"], capabilityAvailabilityRows(configuration), "No capability availability returned."],
    ["Provider readiness", ["Provider", "Status", "Live", "Sandbox", "Source", "Checked", "Blockers", "Actions", "Metadata"], providerReadinessRows(configuration), "No provider readiness returned."],
    ["Credential status", ["Provider", "Requirement", "State", "Scopes", "Expires", "Message"], providerCredentialRows(configuration), "No credential status returned."],
  ] as const;
  return <div className="grid min-w-0 gap-4">{tables.map(([title, columns, rows, emptyText], index) => <Panel key={title}><PanelHeader title={title} {...(index === 0 ? { detail: `Captured ${formatDateTime(configuration.capturedAt)}` } : {})} /><DataTable columns={[...columns]} rows={rows} emptyText={emptyText} /></Panel>)}</div>;
}
