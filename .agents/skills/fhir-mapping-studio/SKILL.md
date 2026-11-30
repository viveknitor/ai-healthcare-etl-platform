---
name: fhir-mapping-studio
description: >-
  Guide for Phase 2 AI Mapping Synthesis, Zero-PHI Privacy Masking, Mapping
  Contract Governance, and Extension Rule Inference in the SmartHealth AI
  Healthcare ETL Platform. Use when modifying Gemini mapping synthesis,
  privacy redaction, saved contracts, or Mapping Studio UI.
---

# Phase 2: AI Mapping & Contract Governance Skill

Use this skill when working on **Phase 2 (Mapping Contract)**, `Mapping Studio`, or Gemini schema synthesis.

## Core Principles

1. **Zero-PHI Privacy Masking (`app/mapping/privacy.py`)**
   - Before any sample row or error trace is sent to Gemini (`suggest_mapping` or `heal_mapping_config`), `redact_sample_for_llm()` and `mask_value_for_llm()` replace raw clinical/patient values with structural type/format descriptors (e.g., ISO date shape, boolean/numeric type, masked IDs).
2. **Human-Governed Approval Gate**
   - Newly synthesized contracts start with `status: "pending_review"`.
   - `apply_mapping()` (`app/mapping/engine.py`) enforces `cfg.status == "approved"` (raising `MappingNotApproved` → HTTP `409` if unapproved).
3. **Extension Inference & URI Safety**
   - Unmapped source columns can be mapped individually or in bulk to `extension[n].value[x]` via `ui/src/utils/extensionInference.js`.
   - `sanitize_uri_segment()` in `app/mapping/engine.py` ensures column headers with spaces or special characters generate valid `urn:source:extension:<slug>` URIs.

## Key Files & Endpoints

| Component | File | Purpose |
|---|---|---|
| AI Synthesis | `app/mapping/suggest.py` | `suggest_mapping()` via Gemini Flash |
| PHI Redaction | `app/mapping/privacy.py` | `redact_sample_for_llm()`, `redact_errors_for_llm()` |
| Contract Storage | `app/mapping/storage.py` | `list_mappings()`, `load_mapping()`, `save_mapping()` |
| Contract Models | `app/mapping/models.py` | `MappingConfig` Pydantic schema |
| API Endpoints | `app/main.py` | `POST /mappings/suggest`, `GET /mappings`, `POST /mappings/save`, `POST /transform` |
| Wizard & Studio UI | `ui/src/components/wizard/Step2MappingContract.jsx`, `ui/src/components/MappingContractViewer.jsx`, `ui/src/pages/MappingPage.jsx` | Rule editing, extension mapping, approval, and saving |

## Verification
- Backend: `pytest -q` (includes `tests/test_privacy_and_dates.py`, `tests/test_uri_sanitization.py`)
- UI: `cd ui && npm test -- --run`
