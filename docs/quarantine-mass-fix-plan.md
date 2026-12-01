# Unified Plan: Date Format Clarity, Full-Month Normalization & Expanded Mass Fix

## Goal Description
This unified plan resolves two related date-handling UX and quarantine gaps:
1. **Normalized FHIR Date Preview in Edit Modal:** [engine.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/mapping/engine.py) intentionally normalizes valid dates (such as `08-Apr-1990` → `1990-04-08` and `28-May-1951` → `1951-05-28`), but [EditRecordModal.jsx](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/components/modals/EditRecordModal.jsx) only shows the raw source value (`08-Apr-1990`), making it unclear what was sent to FHIR.
2. **Expanded Mass Fix for All 31 Quarantined Patterns:** When ingesting `member_data_650_rows_with_format_issues`, **Fix All Date Issues** only matched **1** row (`08-April-1990` → `1990-04-08`) because:
   - **`DOB: 1992-02-28` (`MEM000000000035`, `MEM000000000051`):** `normalizeLocalDateToIso()` does not strip leading label prefixes like `DOB: ` / `Date: `.
   - **`not_available` (`MEM000000000001`, `043`, `047`, etc.):** Placeholder strings (`not_available`, `not available`, `unknown`, `tbd`) are not recognized as clearable empty values—even though `Patient.birthDate` is optional in HL7 FHIR R4.
   - **Full month names (`08-April-1990`):** Python's `date` transform in `engine.py` only parses 3-letter months (`%b`, e.g., `Apr`), not full month names (`%B`, e.g., `April`).

---

## Proposed Changes

### 1. Backend Date Normalization (`app/mapping/engine.py`)
#### [MODIFY] [engine.py](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/app/mapping/engine.py)
- Add `%d-%B-%Y`, `%d %B %Y`, `%B %d, %Y` formats to the date parser so full month names like `"08-April-1990"` normalize automatically to `"1990-04-08"`.

---

### 2. Local Diagnostics & Mass Fix (`ui/src/utils/errorDiagnostics.js`)
#### [MODIFY] [errorDiagnostics.js](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/utils/errorDiagnostics.js)
- **Strip label prefixes in `normalizeLocalDateToIso()`:** Strip `/^(?:dob|birth\s*date|date)\s*[:=-]\s*/i` before parsing (so `"DOB: 1992-02-28"` → `"1992-02-28"`).
- **Support placeholder/sentinel values in `parseHumanDiagnostic()`:** Recognize placeholder strings (`not_available`, `not available`, `unavailable`, `unknown`, `tbd`, `missing`, `n/a`, `none`, `null`) on optional date fields like `dob` and suggest `""` (Clear placeholder) with category `"placeholder_date"`, so `groupFixableQuarantineIssues()` groups all `not_available` rows into a 1-click **Mass Fix: Clear Placeholder Dates (N)** button.

---

### 3. Normalized FHIR Date Preview in Edit Modal (`ui/src/components/modals/EditRecordModal.jsx`)
#### [MODIFY] [EditRecordModal.jsx](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/components/modals/EditRecordModal.jsx)
- Import `normalizeLocalDateToIso` from `@/utils/errorDiagnostics.js`.
- For date columns (e.g., `dob`), when the raw value is not already `YYYY-MM-DD` and `normalizeLocalDateToIso(val)` returns a valid ISO date, display a subtle inline pill: `FHIR: 1990-04-08`.

---

## Verification Plan
### Automated Tests & Build
- Add backend test in `tests/test_uri_sanitization.py` (or `tests/test_privacy_and_dates.py`) for `"08-April-1990"` → `"1990-04-08"`.
- Add UI tests in `ui/src/test/redesign.test.jsx` verifying:
  - `EditRecordModal` displays `FHIR: 1990-04-08` when `dob` is `08-Apr-1990`.
  - `normalizeLocalDateToIso("DOB: 1992-02-28")` returns `"1992-02-28"`.
  - `groupFixableQuarantineIssues()` groups `DOB: 1992-02-28` and `not_available` rows into Mass Fix.
- Run `pytest -q` and `cd ui && npm test -- --run && npm run build`.
