---
name: smarthealth-backend
description: >-
  Architecture and development guide for the SmartHealth ETL FastAPI + Pydantic +
  FHIR R4B Python backend (app/ and tests/). Use when modifying API endpoints,
  mapping/validation/healing modules, HAPI/Medplum connectors, telemetry, or
  running pytest suites.
---

# SmartHealth ETL Backend Skill (`app/` & `tests/`)

Use this skill when modifying any backend Python code in `app/` or tests in `tests/`.

## Tech Stack & Startup
- **Framework:** FastAPI (`app/main.py`) with `truststore.inject_into_ssl()` injected at startup for OS/corporate certificate store compatibility.
- **Configuration & Logging:** `get_settings()` (`app/config.py`) and `get_logger()` (`app/logging_setup.py`).
- **FHIR Models & Validation:** `fhir.resources.R4B` (`app/validation.py`) + Pydantic v2 models (`app/mapping/models.py`).
- **HTTP Client:** `httpx` with retry helper `request_with_retry()` (`app/connectors/http.py`).

## Directory Map

| Area | Path | Key Files & Symbols |
|---|---|---|
| API Server | `app/main.py` | `/health`, `/health/services`, `/stats/overview`, `/stats/infrastructure`, `/stats/reset`, `/pipelines/hapi-to-medplum`, `/mappings/*`, `/transform`, `/upload/*` |
| Upload ETL | `app/upload_pipeline.py` | `parse_uploaded_file()`, `_parse_xlsx_bytes()`, `ingest_uploaded_records()`, `stream_uploaded_records()` |
| Sync & Audit | `app/pipeline.py` | `run_hapi_to_medplum()`, `generate_dynamic_reconciliation()`, `RecordResult`, `RunReport` |
| Validation | `app/validation.py` | `validate_fhir()`, `REQUIRED_CODES` |
| Mapping & AI | `app/mapping/` | `engine.py` (`apply_mapping`, `sanitize_uri_segment`), `suggest.py` (`suggest_mapping`), `heal.py` (`heal_mapping_config`), `privacy.py` (`redact_sample_for_llm`), `storage.py`, `models.py` |
| Connectors | `app/connectors/` | `hapi.py` (`HapiClient`), `medplum.py` (`MedplumClient`, `MedplumError`), `http.py` (`request_with_retry`) |
| Telemetry | `app/telemetry.py` | `TelemetryManager`, `BASELINE_SEED`, `ZERO_SEED`, `telemetry` |
| Tests | `tests/` | `conftest.py`, `test_uri_sanitization.py`, `test_privacy_and_dates.py`, `test_telemetry.py`, `test_api_telemetry.py` |

## Conventions & Rules
- Keep `apply_mapping` deterministic and safe: always sanitize URI segments with `sanitize_uri_segment()` and enforce `cfg.status == "approved"` unless `require_approved=False`.
- Never send raw PHI to Gemini (`suggest_mapping` and `heal_mapping_config` must pass samples/errors through `app/mapping/privacy.py`).
- Record telemetry in `try ... finally` blocks for streaming endpoints so aborted runs still report accurate counts.

## Commands
- **Run all tests:** `pytest -q`
- **Run API server:** `uvicorn app.main:app --reload --port 8000`
