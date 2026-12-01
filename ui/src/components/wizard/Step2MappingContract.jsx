import React from "react";
import { RefreshCw, CheckCircle2, ArrowRight, AlertTriangle, FolderOpen } from "lucide-react";
import MappingContractViewer from "@/components/MappingContractViewer.jsx";
import Button from "@/components/ui/Button.jsx";
import Badge from "@/components/ui/Badge.jsx";
import EmptyState from "@/components/ui/EmptyState.jsx";
import { getSavedContractKey } from "@/utils/mappingCompatibility.js";

export default function Step2MappingContract({
  mapping,
  llmMetrics,
  allHeaders = [],
  mappedSources = new Set(),
  unmappedHeaders = [],
  savedMappings = [],
  selectedSavedContractKey = "",
  onSelectSavedContract,
  contractOrigin = null,
  compatibility = null,
  onSynthesize,
  onApprove,
  onSaveContract,
  savingContract,
  onProceed,
  busy,
  onMapAllRemaining,
  onMapSingleExtension,
  onEditRule,
  onRemoveRule,
  onAddRule,
}) {
  const approved = mapping?.status === "approved";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-bold tracking-tight text-[var(--text-primary)]">
            Phase 2: Mapping Contract
          </h2>
          <p className="m-0 text-xs text-[var(--text-muted)]">
            Review, reuse, or approve HL7 FHIR R4 rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedMappings.length > 0 && onSelectSavedContract && (
            <div className="flex items-center gap-1.5">
              <FolderOpen className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              <select
                aria-label="Load existing saved contract"
                value={contractOrigin === "saved" ? selectedSavedContractKey : ""}
                onChange={(e) => {
                  if (e.target.value) onSelectSavedContract(e.target.value);
                }}
                className="h-[32px] max-w-[260px] rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
              >
                <option value="" disabled>
                  Use Existing Contract ({savedMappings.length})…
                </option>
                {savedMappings.map((m) => {
                  const key = m._key || getSavedContractKey(m);
                  const compat = m.compatibility;
                  const matchText = compat ? ` • ${compat.matchedCount}/${compat.totalBatchCols} cols` : "";
                  return (
                    <option key={key} value={key}>
                      {m.name} (v{m.version} • {m.target_resource}{matchText})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <Button
            size="sm"
            variant="secondary"
            loading={busy === "suggest"}
            onClick={onSynthesize}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {busy === "suggest" ? "Reasoning…" : "Re-Synthesize"}
          </Button>

          {approved && (
            <Badge tone="ok" icon={CheckCircle2}>
              Approved
            </Badge>
          )}
        </div>
      </div>

      {contractOrigin === "saved" && compatibility && (compatibility.missingSources.length > 0 || compatibility.newColumns.length > 0) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--warn-border)] bg-[var(--warn-bg)] px-4 py-2.5 text-xs text-[var(--warn)]"
        >
          <span>
            <strong>Saved Contract Compatibility ({compatibility.matchedCount}/{compatibility.totalBatchCols} batch cols):</strong>{" "}
            {compatibility.newColumns.length > 0 && (
              <span>{compatibility.newColumns.length} new batch column(s) unmapped ({compatibility.newColumns.slice(0, 4).join(", ")}{compatibility.newColumns.length > 4 ? "…" : ""}). </span>
            )}
            {compatibility.missingSources.length > 0 && (
              <span>{compatibility.missingSources.length} contract rule source(s) absent from this batch ({compatibility.missingSources.slice(0, 4).join(", ")}{compatibility.missingSources.length > 4 ? "…" : ""}).</span>
            )}
          </span>
        </div>
      )}

      {!mapping ? (
        <EmptyState
          variant="first-run"
          title={busy === "suggest" ? "AI Architect is synthesizing your FHIR R4 contract…" : "No mapping contract synthesized yet"}
          description="Click Re-Synthesize Contract to inspect the sample payload and generate deterministic mapping rules, or pick a saved contract above."
          actionLabel={busy === "suggest" ? undefined : "Synthesize Mapping Contract"}
          onAction={onSynthesize}
        />
      ) : (
        <MappingContractViewer
          mapping={mapping}
          llmMetrics={llmMetrics || mapping.metadata?.llm_metrics}
          approved={approved}
          contractOrigin={contractOrigin}
          allHeaders={allHeaders}
          mappedSources={mappedSources}
          unmappedHeaders={unmappedHeaders}
          onMapAllRemaining={onMapAllRemaining}
          onMapSingleExtension={onMapSingleExtension}
          onEditRule={onEditRule}
          onRemoveRule={onRemoveRule}
          onAddRule={onAddRule}
          onSaveContract={onSaveContract}
          savingContract={savingContract}
        />
      )}

      {/* Governance Step Footer */}
      {mapping && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--bg-surface)] px-5 py-4 shadow-[var(--shadow-sm)]">
          <div className="space-y-0.5 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
              {approved ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[var(--ok)]" aria-hidden="true" />
                  <span>Contract Approved &amp; Certified for HL7 FHIR R4</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 text-[var(--warn)]" aria-hidden="true" />
                  <span>Human Approval Required Before Validation</span>
                </>
              )}
            </div>
            <div className="text-[var(--text-muted)] tabular-nums">
              {allHeaders.length > 0 &&
                `${mappedSources.size} of ${allHeaders.length} columns mapped (${Math.round(
                  (mappedSources.size / Math.max(1, allHeaders.length)) * 100
                )}% coverage).`}
            </div>
          </div>

          {approved ? (
            <Button variant="primary" onClick={onProceed}>
              <span>Next Step</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : (
            <Button variant="success" onClick={() => onApprove(true)}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Approve &amp; Continue</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
