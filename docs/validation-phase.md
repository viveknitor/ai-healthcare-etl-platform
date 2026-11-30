# Phase 3: Validation Phase (Quality Gate) — Complete Guide

## 1. Overview

**Phase 3: Quality Gate** is a **non-destructive dry-run (`dry_run = true`)** check that transforms and validates every row in your uploaded dataset against HL7 FHIR R4 schema rules **before any record is sent to Medplum**.

Its goals are:
- **Zero Bad Data in Medplum:** Catch missing required fields, bad dates, invalid enum codes, type mismatches, and malformed mapping rules upfront.
- **Quarantine Isolation:** Invalid rows are marked `invalid` (`delivery_action: "quarantined"`) and held back safely while valid rows are marked `dry_run` (`delivery_action: "validated"`).
- **Closed-Loop Repair:** If schema/rule errors are found, you can either run the **AI Self-Healer** (zero-PHI contract repair) or fix individual/bulk data issues in Step 4 before delivering.

---

## Simple Summary: Are We Sending Data, and How Do We Validate?

**No — zero data is sent to Medplum during Phase 3.**  
Everything runs locally in Python (`dry_run = true`, `medplum = None`). Normal validation also does **not** send any data to Gemini AI (and even if you trigger AI Self-Healer, patient info is masked locally first).

Here is how every row is checked locally in 3 steps:

### Step 1 — Check Your Mapping Rules
Before checking FHIR rules, we convert your raw row (CSV/Excel/JSON) into a FHIR JSON object using your approved mapping contract:
- **Required columns:** If a rule is marked `required` and the cell is empty or missing, the row fails right away.
- **Format conversions:** Dates (e.g., `15-Jun-1985` or Excel serial `31213`) are converted to `YYYY-MM-DD`, numbers to decimals/integers, and values like `Y`/`N` to `true`/`false`.
- **Code lookup maps:** If a rule uses a `map` transform (e.g., `M` → `male`, `F` → `female`) and encounters an unknown value like `"X"`, it flags a mapping error.
- **URI & field cleanup:** Extension URLs (`urn:source:extension:...`) and identifier systems are sanitized to remove spaces/special characters, and FHIR field names are normalized to exact camelCase (e.g., `birthDate`, `multipleBirthBoolean`).

### Step 2 — Check Against the Official FHIR R4 Rulebook
Next, the converted JSON is checked against Python's official `fhir.resources` rulebook (`validate_fhir`):
- **Structure & field names:** Ensures every property belongs to the target FHIR resource (e.g., `Patient`) and has the right structure (list vs. single object).
- **Data types & formats:** Verifies strict FHIR formats—for example, `birthDate` must be a valid `YYYY-MM-DD` date, `deceasedDateTime` must include a timezone if a time is present, and numbers/booleans must match their FHIR types.
- **Allowed enum values:** Enforces required HL7 FHIR code lists—for example, `Patient.gender` must be one of `male`, `female`, `other`, or `unknown`.
- **Choice-field rules:** Ensures mutually exclusive fields (like `multipleBirthBoolean` vs. `multipleBirthInteger`) are not both set at once.

### Step 3 — Split Pass vs. Quarantine
Based on Steps 1 and 2, every row is sorted into one of two buckets:
- **Pass (`Validated` / `dry_run`):**
  - Tagged with a unique idempotent identifier (`urn:source:<dataset>|<row_id>`) and a field-by-field audit trail.
  - Marked **Validated** and queued for Phase 4 delivery—still **not** sent to Medplum yet.
- **Fail (`Quarantined` / `invalid`):**
  - Held back safely in **Quarantine** along with the exact error reason (e.g., `"Invalid birthDate"` or `"Missing required field"`).
  - Never reaches Medplum until you fix it (via AI Self-Healer, 1-Click Bulk Fix, or manual row edit) and re-validate.

---

## 2. End-to-End Validation Flow

```mermaid
flowchart TD
    UI["UI: Step3QualityGate / useUploadIngestion.runIngestion(true)"] -->|"POST /upload/execute-stream (dry_run=true)"| API["FastAPI: execute_upload_stream"]
    API -->|"Fallback if stream drops"| BatchAPI["POST /upload/execute"]
    API --> Loop["stream_uploaded_records (row by row)"]
    Loop --> Proc["_process_single_record"]

    Proc --> Map["1. apply_mapping(mapping, row)"]
    Map -->|"Exception"| FailExec["status = 'failed' (transform_execution)"]
    Map -->|"mapping_errs non-empty"| QMap["status = 'invalid' (transform_syntax)"]
    Map -->|"Clean resource"| Val["2. validate_fhir(resource)"]

    Val -->|"Pydantic / REQUIRED_CODES error"| QVal["status = 'invalid' (schema_validation)"]
    Val -->|"No errors"| Prep["3. Inject scoped identifier + strip id/meta + build reconciliation_table"]
    Prep --> DryRun["status = 'dry_run' (delivery_action = 'validated')"]

    QMap --> Repair{"Optional Repair"}
    QVal --> Repair
    Repair -->|"AI Self-Healer"| Heal["POST /mappings/auto-heal -> re-validate"]
    Repair -->|"Manual / Bulk Fix"| Edit["Step 4 EditRecordModal / Bulk Fix -> re-validate"]
```

---

## 3. Step-by-Step: What Happens During Validation

### Step A: Frontend Trigger & Streaming (`useUploadIngestion.js` & `Step3QualityGate.jsx`)
1. When you click **Validate** (or **Re-Validate**) in [Step3QualityGate.jsx](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/components/wizard/Step3QualityGate.jsx), [useUploadIngestion.js](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/hooks/useUploadIngestion.js) calls `runIngestion(true)` (`dryRun = true`).
2. It streams the rows to `POST /upload/execute-stream` ([app/main.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/main.py#L340-L363)) via Server-Sent Events (SSE), falling back to `POST /upload/execute` if the stream is interrupted.
3. Because `dry_run=True`, FastAPI passes `medplum=None` into `stream_uploaded_records` / `ingest_uploaded_records` ([app/upload_pipeline.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/upload_pipeline.py)).

---

### Step B: Mapping & Normalization (`apply_mapping` in `app/mapping/engine.py`)
For each row, `_process_single_record` ([app/upload_pipeline.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/upload_pipeline.py#L130-L235)) first extracts `source_id` (`memid` → `member_id` → `id` → `entityid` → `row-{i+1}`) and runs `apply_mapping(mapping, row)` ([app/mapping/engine.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/mapping/engine.py#L477-L535)):

1. **Contract Approval Check:** Ensures `mapping.status == "approved"` (raises `MappingNotApproved` otherwise).
2. **Constants & Rules:** Applies `cfg.constants`, checks `required` fields and sentinel nulls, and executes each rule's transform (`direct`, `strip`, `date`, `map`, `decimal`, `integer`, etc.).
3. **Target-Aware Coercion (`_coerce_for_target`):** Normalizes numbers, booleans, dates, and strings to match the target FHIR path.
4. **URI & System Injection:**
   - Auto-injects `extension[*].url` as `urn:source:extension:<sanitized_source>` using `sanitize_uri_segment()`.
   - Auto-injects `identifier[*].system` and `identifier[*].type.text` when mapping `identifier[n].value`.
5. **Compaction & Sanitization (`_compact`, `_sanitize_extensions`):**
   - Prunes empty/null fields and empty extensions.
   - Normalizes case-sensitive FHIR keys (e.g., `birthdate` → `birthDate`, `multiplebirthboolean` → `multipleBirthBoolean`).
   - Harmonizes extension choice types (`valueDecimal`, `valueInteger`, `valueBoolean`, `valueDateTime`, `valueString`) and ensures every `extension[].url` is a valid non-whitespace URI.

If any rule fails (for example, a `required` source column is empty or a `map` transform has an unmapped code), `apply_mapping` returns `mapping_errs`. The record is immediately quarantined with:
- `status`: `"invalid"`
- `delivery_action`: `"quarantined"`
- `error_category`: `"transform_syntax"`

---

### Step C: Official FHIR Schema Validation (`validate_fhir` in `app/validation.py`)
If mapping succeeds with no `mapping_errs`, `_process_single_record` calls `validate_fhir(resource)` ([app/validation.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/validation.py#L10-L28)):

1. **Resource Type Lookup:** Checks `resource["resourceType"]` and loads the official Pydantic model via `fhir.resources.R4B.get_fhir_model_class(rt)` (which matches R4 for core resources like `Patient`, `Observation`, `Condition`, `Encounter`).
2. **Structural & Type Validation (`model.model_validate(resource)`):**
   - Enforces FHIR field names, nested object structures, array vs. scalar cardinality, JSON primitive types, date/dateTime regexes (e.g., `YYYY-MM-DD`, timezone on `dateTime`), and choice-type exclusivity (e.g., `multipleBirthBoolean` vs. `multipleBirthInteger`).
   - On `ValidationError`, captures up to the first 10 error lines.
3. **Required Code Bindings (`REQUIRED_CODES`):**
   - Explicitly verifies bindings that structural models may not enforce, such as:
     - `Patient.gender` ∈ `{"male", "female", "other", "unknown"}`

If `validate_fhir(resource)` returns any errors, the record is quarantined with:
- `status`: `"invalid"`
- `delivery_action`: `"quarantined"`
- `error_category`: `"schema_validation"`

---

### Step D: Pre-Flight Packaging & Reconciliation (`dry_run = True`)
For every record that passes both mapping and `validate_fhir`:
1. **Idempotent Scoped Identifier:** Ensures `resource["identifier"]` contains `{ "system": "urn:source:<sanitized_dataset>", "value": source_id }` so Phase 4 can perform safe conditional upserts without duplicates.
2. **Transient Field Stripping:** Removes any client-side `id` or `meta` keys.
3. **Reconciliation Matrix:** Calls `generate_dynamic_reconciliation(...)` ([app/pipeline.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/pipeline.py)) to build the field-by-field audit table (`Preserved`, `Transformed`, `Empty`, `Omitted`, `Scoped ID`).
4. **Dry-Run Result:** Returns `RecordResult(status="dry_run", ...)` with `delivery_action: "validated"`. **Nothing is written to Medplum.**

---

## 4. Handling Validation Failures (Quarantine & Repair)

When `invalidCount > 0`, Phase 3 gives you two ways to resolve quarantined records:

1. **AI Self-Healer (`POST /mappings/auto-heal` → `heal_mapping_config` in [app/mapping/heal.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/mapping/heal.py)):**
   - Redacts PHI from the failing sample and error messages (`redact_sample_for_llm`, `redact_errors_for_llm` in [app/mapping/privacy.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/mapping/privacy.py)).
   - Sends only structural metadata and error traces to Gemini to repair rules (e.g., fixing `date` transforms, `map` dictionaries, or camelCase target paths).
   - Verifies the repaired `MappingConfig` locally and automatically re-runs Phase 3 validation.
2. **Row-Level & 1-Click Bulk Fix (Step 4):**
   - [errorDiagnostics.js](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/utils/errorDiagnostics.js) parses validation errors locally (missing fields, Excel serial dates, non-ISO dates, missing timezones, boolean mismatches, choice collisions, invalid URIs) and offers 1-click fixes or inline editing via `EditRecordModal.jsx`, followed by automatic re-validation of the edited row(s).

---

## 5. Local Pre-Flight Validation vs. Live Medplum Validation

| Aspect | Phase 3 (Pre-Flight / `validate_fhir`) | Phase 4 (Live Medplum / `medplum.upsert`) |
|---|---|---|
| **Engine** | Python `fhir.resources.R4B` Pydantic models + `REQUIRED_CODES` | Medplum FHIR R4 Server (`OperationOutcome` on HTTP 400/422) |
| **Network / DB Writes** | None (`dry_run=True`, `medplum=None`) | Live `POST`/`PUT` conditional upsert to Medplum |
| **Checks Performed** | Types, cardinality, camelCase paths, dates/datetimes, `Patient.gender`, choice exclusivity | All structural checks **plus** strict server-side profile/terminology/RFC 3986 `uri` checks |
| **On Failure** | Quarantined as `status = "invalid"` | Marked as `status = "failed"` with Medplum `OperationOutcome` |

---

## 6. Telemetry Tracking

At the end of every validation run (including cancelled/partial SSE streams via `try ... finally`), `_record_upload_telemetry` ([app/upload_pipeline.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/upload_pipeline.py#L268-L287)) records:
- `total`, `valid` (`dry_run` count), `invalid`, `delivered` (`0` for dry-run), `dry_run=True`, and `duration_sec` into [app/telemetry.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/telemetry.py) (`dry_run_records` is incremented without inflating `delivered_records`).
