---
name: fhir-source-intake
description: >-
  Guide for Phase 1 Source Intake & File Parsing (CSV, XLSX, TSV, JSON) in the
  SmartHealth AI Healthcare ETL Platform. Use when modifying file parsing,
  handling new column formats, updating Step1SourceIntake UI, or managing
  column selection presets.
---

# Phase 1: Source Intake & File Parsing Skill

Use this skill when working on **Phase 1 (Upload & Describe)** of the ingestion wizard or backend file parsing.

## How Phase 1 Works

1. **Frontend Intake (`ui/src/components/wizard/Step1SourceIntake.jsx` & `ui/src/hooks/useUploadIngestion.js`)**
   - Supports **File Upload** (`DropZone.jsx`) and **Sample Dataset** (`loadSamplePlanData`).
   - Once a file is loaded (`fileData` is set), the `DropZone` collapses into the **"Clinical Dataset Loaded"** state with a **Replace File** toggle, dataset `Tag`, `Resource` selector (`Patient`, `Observation`, `Condition`, `Encounter`), `Columns` picker (with saved `localStorage` presets per resource), and 3-row `Preview`.
   - Uploads `FormData` to `POST /upload/parse` (`api.uploadFile`).

2. **Backend Parsing (`parse_uploaded_file` in `app/upload_pipeline.py`)**
   - **`.xlsx`:** Parsed with standard-library `zipfile` + `xml.etree.ElementTree` in `_parse_xlsx_bytes()` (no heavy Excel dependency required).
   - **`.csv` / `.tsv`:** Parsed via Python `csv.DictReader` / delimiter detection.
   - **`.json` / `.ndjson`:** Parsed into a list of row dicts.
   - Endpoint `/upload/parse` (`app/main.py`) returns `{ filename, total_rows, sample_rows, all_rows, headers }`.

## Key Files

| Component | File | Purpose |
|---|---|---|
| File Parser | `app/upload_pipeline.py` | `parse_uploaded_file()`, `_parse_xlsx_bytes()` |
| Upload Endpoint | `app/main.py` | `POST /upload/parse` |
| Intake UI | `ui/src/components/wizard/Step1SourceIntake.jsx` | Dynamic upload card, Tag/Resource, Columns, Preview |
| DropZone | `ui/src/components/ui/DropZone.jsx` | Drag-and-drop file picker |
| State & Presets | `ui/src/hooks/useUploadIngestion.js` | `handleFileUpload()`, `COL_PRESET_KEY` |

## Verification
- Backend: `pytest -q`
- UI: `cd ui && npm test -- --run`
