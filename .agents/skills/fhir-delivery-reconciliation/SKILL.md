---
name: fhir-delivery-reconciliation
description: >-
  Guide for Phase 4 Medplum Delivery, Idempotent Conditional Upserts,
  Reconciliation Audit Matrix, Record Editing/Bulk Fix, and Audit Exports in
  the SmartHealth AI Healthcare ETL Platform. Use when debugging Medplum
  delivery, reconciliation tables, or Step 4 UI modals.
---

# Phase 4: Medplum Delivery, Reconciliation & Audit Skill

Use this skill when working on **Phase 4 (Deliver & Audit)**, Medplum upserts, reconciliation tables, or record remediation.

## How Delivery & Reconciliation Work

1. **Confirmation & Live Streaming (`dry_run=False`)**
   - `DeliveryConfirmationModal.jsx` confirms how many validated records will be sent and how many quarantined records will be held back.
   - `useUploadIngestion.runIngestion(false)` streams to `POST /upload/execute-stream` (or falls back to `POST /upload/execute`).
   - `Step3QualityGate.jsx` and `Step4ReconciliationHub.jsx` track `deliveredCount` vs `pendingValidCount` (`isDeliveredComplete` disables double-delivery until records are edited/added/re-validated).
   - On completion, `DeliveryCompleteModal.jsx` pops up with delivered/created/updated/held counts and export/Medplum links.

2. **Idempotent Medplum Upsert (`app/connectors/medplum.py` & `app/upload_pipeline.py`)**
   - Every record carries a scoped identifier: `urn:source:<sanitized_dataset>|<source_id>`.
   - `MedplumClient.upsert()` performs a conditional upsert (`_is_created` distinguishes `created` vs. `updated`), preventing duplicates on re-runs.
   - `app/pipeline.py` also supports `auto_resolve_parent` for referenced parent resources during HAPI syncs.

3. **Reconciliation Matrix & Remediation**
   - `generate_dynamic_reconciliation()` (`app/pipeline.py`) compares source columns against the target FHIR payload (`preserved`, `transformed`, `empty`, `dropped`, `Scoped ID`).
   - Both `app/pipeline.py` (`_extract_target_val`) and `InspectRecordModal.jsx` match sanitized `urn:source:extension:<slug>` URLs even when extension indices shift after compaction.
   - `EditRecordModal.jsx` + `errorDiagnostics.js` + `handleBulkFixCategory` allow 1-click local fixes and automatic re-validation.

## Key Files

| Component | File | Purpose |
|---|---|---|
| Medplum Connector | `app/connectors/medplum.py` | `MedplumClient`, `MedplumError`, OAuth & conditional upsert |
| Retry HTTP Helper | `app/connectors/http.py` | `request_with_retry()` |
| Reconciliation | `app/pipeline.py` | `generate_dynamic_reconciliation()`, `RecordResult` |
| Step 4 Hub & Modals | `ui/src/components/wizard/Step4ReconciliationHub.jsx`, `DeliveryConfirmationModal.jsx`, `DeliveryCompleteModal.jsx`, `EditRecordModal.jsx`, `InspectRecordModal.jsx` | Virtualized table, remediation, and delivery popups |
| Exports | `ui/src/utils/exportReports.js` | Audit CSV, Quarantine CSV, Manifest, and FHIR Bundle JSON |

## Verification
- Backend: `pytest -q`
- UI: `cd ui && npm test -- --run && npm run build`
