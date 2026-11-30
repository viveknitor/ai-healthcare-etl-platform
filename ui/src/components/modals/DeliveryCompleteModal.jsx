import React from "react";
import { CheckCircle2, Download, ExternalLink, AlertTriangle } from "lucide-react";
import AppDialog from "@/components/ui/Dialog.jsx";
import Button from "@/components/ui/Button.jsx";

export default function DeliveryCompleteModal({
  summary,
  onClose,
  onDownloadReport,
  targetResource = "Patient",
  datasetName = "Dataset",
}) {
  const isOpen = Boolean(summary);
  const delivered = summary?.delivered ?? 0;
  const created = summary?.created ?? 0;
  const updated = summary?.updated ?? 0;
  const held = (summary?.invalid ?? 0) + (summary?.failed ?? 0);

  return (
    <AppDialog
      open={isOpen}
      onClose={onClose}
      sheetOnMobile={false}
      maxWidth="520px"
      title="Data Delivered to Medplum"
      subtitle={`HL7 FHIR R4 Destination: ${targetResource} • Batch: ${datasetName}`}
      footer={
        <>
          <div className="flex flex-wrap items-center gap-2">
            {onDownloadReport && (
              <Button variant="secondary" onClick={onDownloadReport}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Audit CSV
              </Button>
            )}
            <a
              href={`http://localhost:3000/${targetResource}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-[34px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <span>Open Medplum</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
          <Button variant="primary" autoFocus onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--ok-border)] bg-[var(--ok-bg)] p-3.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--ok)]" aria-hidden="true" />
          <div className="space-y-0.5 text-xs">
            <div className="font-bold text-[var(--ok)]">
              {delivered} {targetResource} {delivered === 1 ? "record" : "records"} successfully delivered
            </div>
            <p className="m-0 text-[var(--text-secondary)]">
              {created} created, {updated} updated in Medplum FHIR R4.
            </p>
          </div>
        </div>

        <div className={held > 0 ? "grid grid-cols-2 gap-3" : "grid grid-cols-1 gap-3"}>
          <div className="rounded-[var(--radius-md)] border border-[var(--ok-border)] bg-[var(--bg-subtle)]/50 p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--ok)]">
              Delivered
            </div>
            <div className="my-1 text-2xl font-bold tabular-nums text-[var(--ok)]">
              {delivered}
            </div>
            <div className="text-xs text-[var(--text-muted)]">
              {created} created • {updated} updated
            </div>
          </div>

          {held > 0 && (
            <div className="rounded-[var(--radius-md)] border border-[var(--warn-border)] bg-[var(--warn-bg)] p-3.5">
              <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-[var(--warn)]">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Held / Quarantined</span>
              </div>
              <div className="my-1 text-2xl font-bold tabular-nums text-[var(--warn)]">
                {held}
              </div>
              <div className="text-xs text-[var(--text-muted)]">
                Not sent to Medplum.
              </div>
            </div>
          )}
        </div>
      </div>
    </AppDialog>
  );
}
