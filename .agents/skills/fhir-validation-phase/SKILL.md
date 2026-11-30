---
name: fhir-validation-phase
description: >-
  Guide and runbook for Phase 3 Quality Gate (FHIR R4 local dry-run validation,
  mapping normalization, quarantine handling, AI Self-Healer, and UI diagnostics)
  in the SmartHealth AI Healthcare ETL Platform. Use when explaining how validation
  works, debugging quarantined records, adding new FHIR validation rules, or
  resolving Medplum vs. local pre-flight validation discrepancies.
---

# Phase 3: Quality Gate (FHIR R4 Validation) Skill

Use this skill when working on, explaining, or troubleshooting the **Validation Phase (Phase 3)** of the SmartHealth ETL platform.

## Core Guarantee: Zero External Data Transmission
- Phase 3 runs in **dry-run mode** (`dry_run=True`, `medplum=None`). **No records are sent to Medplum** during validation.
- Standard validation makes **no calls to Gemini AI**. Even when the user explicitly triggers **AI Self-Healer** (`POST /mappings/auto-heal`), `redact_sample_for_llm` and `redact_errors_for_llm` (`app/mapping/privacy.py`) mask PHI locally before sending only structural error traces.

---

## 3-Step Local Validation Flow

1. **Step 1 — Mapping & Normalization (`apply_mapping` in `app/mapping/engine.py`)**
   - Verifies `mapping.status == "approved"`.
   - Applies constants, required-field checks, and transforms (`direct`, `strip`, `date`, `map`, `decimal`, `integer`).
   - Runs `_coerce_for_target`, injects sanitized `urn:source:extension:*` and `identifier[*].system` URIs (`sanitize_uri_segment`), compacts empty nodes (`_compact`), and normalizes FHIR camelCase keys (`_sanitize_extensions`).
   - Failures return `mapping_errs` → row is quarantined (`status="invalid"`, `error_category="transform_syntax"`).

2. **Step 2 — Official FHIR Rulebook (`validate_fhir` in `app/validation.py`)**
   - Loads the local `fhir.resources.R4B` Pydantic model via `get_fhir_model_class(rt)` and runs `model.model_validate(resource)`.
   - Enforces `REQUIRED_CODES` (e.g., `("Patient", "gender"): {"male", "female", "other", "unknown"}`).
   - Failures return up to 10 error lines → row is quarantined (`status="invalid"`, `error_category="schema_validation"`).

3. **Step 3 — Split Pass vs. Quarantine (`_process_single_record` in `app/upload_pipeline.py`)**
   - **Pass (`status="dry_run"`, `delivery_action="validated"`):** Injects `urn:source:<sanitized_dataset>|<source_id>`, strips transient `id`/`meta`, builds `reconciliation_table`, and queues for Phase 4 delivery.
   - **Fail (`status="invalid"`, `delivery_action="quarantined"`):** Held safely with exact error traces; never sent to Medplum until repaired and re-validated.

---

## Key Files & Extension Points

| Component | File | Purpose |
|---|---|---|
| FHIR Validator | `app/validation.py` | `validate_fhir()` & `REQUIRED_CODES` enum bindings |
| Mapping Engine | `app/mapping/engine.py` | `apply_mapping()`, `sanitize_uri_segment()`, `_sanitize_extensions()` |
| Upload Pipeline | `app/upload_pipeline.py` | `_process_single_record()`, `ingest_uploaded_records()`, `stream_uploaded_records()` |
| AI Self-Healer | `app/mapping/heal.py` | `heal_mapping_config()` (PHI-redacted contract repair) |
| UI Diagnostics | `ui/src/utils/errorDiagnostics.js` | `parseHumanDiagnostic()` for 1-click fixes & human-readable errors |
| Full Reference | `docs/validation-phase.md` | Architecture diagram, detailed walkthrough, and Medplum vs. local comparison |

---

## Common Tasks

- **Add a new required FHIR enum check:** Add `(ResourceType, field_name): set_of_allowed_values` to `REQUIRED_CODES` in `app/validation.py`.
- **Add a new 1-click UI diagnostic:** Add a branch in `parseHumanDiagnostic()` in `ui/src/utils/errorDiagnostics.js` before the generic fallback.
- **Verify changes:**
  - Backend: `pytest -q`
  - UI: `cd ui && npm test -- --run`
