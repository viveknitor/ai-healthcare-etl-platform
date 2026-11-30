---
name: fhir-live-sync-telemetry
description: >-
  Guide for HAPI-to-Medplum Live Sync, Persistent KPI Telemetry, and
  Infrastructure Health Probing in the SmartHealth AI Healthcare ETL Platform.
  Use when modifying HAPI sync pipelines, TelemetryManager, dashboard KPIs,
  or /stats/* and /health/services endpoints.
---

# HAPI Live Sync & Telemetry Skill

Use this skill when working on **Live Sync** (`PipelinePage.jsx`), **Dashboard KPIs** (`OverviewDashboardPage.jsx`), or **Telemetry & Health** (`app/telemetry.py`, `app/main.py`).

## 1. HAPI-to-Medplum Live Sync
- `HapiClient` (`app/connectors/hapi.py`) fetches FHIR R4 resources from the configured HAPI server.
- `run_hapi_to_medplum()` (`app/pipeline.py`) normalizes resources, resolves referenced parent resources, runs `validate_fhir()`, and optionally upserts to Medplum (`dry_run=False`).
- Exposed via `POST /pipelines/hapi-to-medplum` (`app/main.py`) and `ui/src/pages/PipelinePage.jsx`.

## 2. Persistent Telemetry (`app/telemetry.py`)
- `TelemetryManager` is a thread-safe singleton persisted to `data/telemetry.json` (with `TelemetryManager.for_path(path)` for isolated testing).
- Starts from `BASELINE_SEED` (1,420 records, 99.8% quality rate, 14 auto-healed rules, 155 rec/s peak velocity) when no store exists, and supports `reset(use_baseline=True|False)`.
- Tracks:
  - `record_run(...)` — called by `run_hapi_to_medplum`, `ingest_uploaded_records`, and `stream_uploaded_records` (inside `try ... finally` so partial/aborted streams are still recorded; tiny dry-runs are guarded from inflating `peak_velocity_rec_per_sec`).
  - `record_heal(...)` — called by `/mappings/auto-heal`.
  - `record_llm_call(...)` — called by `/mappings/suggest` and `/mappings/auto-heal`.

## 3. Infrastructure Health & Dashboard Endpoints (`app/main.py`)
- `GET /stats/overview` → `telemetry.get_summary()` (consumed by `OverviewDashboardPage.jsx`).
- `GET /stats/infrastructure` & `GET /health/services` (alias) → Probes Medplum `/healthcheck`, HAPI `/metadata?_summary=true`, FastAPI uptime, and Gemini key/model status with a 15s cache (`?refresh=true` bypasses cache).
- `POST /stats/reset?baseline=true|false` → Resets telemetry to baseline or zeros.

## Verification
- Backend: `pytest -q` (includes `tests/test_telemetry.py` and `tests/test_api_telemetry.py`)
- UI: `cd ui && npm test -- --run`
