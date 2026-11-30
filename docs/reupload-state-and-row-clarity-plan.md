# File Re-Upload State Reset, Row Number Clarity & Step 1 Preview Plan

## Why It Matters & Is It Required?

- **Is FHIR `dateTime` validation required on `createdate`?** **No.** Audit columns (`createdate`, `lastupdate`, `createid`, `updateid`) are stored as `extension[].valueString` (plain text), which is 100% valid HL7 FHIR R4. Strict ISO-8601 calendar validation is only required for core clinical date fields like `Patient.birthDate` or `Patient.deceasedDateTime`.
- **Why this UI/UX plan still matters:**
  1. **Same-file re-uploads (`DropZone.jsx`):** Without clearing `input.value`, editing a CSV/Excel file on disk and re-selecting the same filename silently does nothing in the browser. **Recommended (prevents confusion).**
  2. **Stale progress/modal state (`useUploadIngestion.js`):** Without resetting `streamProgress` and `deliveryCompleteSummary` on upload, old progress bars or completion states can linger from a previous run. **Recommended (state hygiene).**
  3. **Row # vs. Excel/CSV Line # (`Step1SourceIntake.jsx`, `Step4ReconciliationHub.jsx`):** Because Row 1 in CSV/Excel is the header row, Record `#7` in the UI is Excel `Line 8`. Showing `Line {idx + 2}` alongside `#` removes the illusion that edits "didn't reflect." **Optional UX polish.**

---

## Root Cause Analysis (Header Offset & Re-Upload State)

1. **Header Row Offset (`Line 1` = Column Headers):**
   - In CSV/Excel files, line 1 holds headers (`fullname`, `createdate`, …), so data record `#7` corresponds to **Line 8** in Excel, and data record `#8` corresponds to **Line 9**.
2. **Re-Upload & Stale State Gaps:**
   - `handleFileUpload()` in [useUploadIngestion.js](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/hooks/useUploadIngestion.js) resets `report`, `mapping`, `isValidated`, `isDelivered`, and `healedChanges`, **but does not reset `streamProgress` or `deliveryCompleteSummary`**.
   - [DropZone.jsx](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/components/ui/DropZone.jsx) does not clear `e.target.value = ""` after selecting a file, so re-selecting an edited file with the same path may not trigger `onChange`.
   - [Step1SourceIntake.jsx](file:///e:/ai-healthcare-etl-platform/ai-healthcare-etl-platform/ui/src/components/wizard/Step1SourceIntake.jsx) Preview only displays 3 rows (`sample_rows.slice(0, 3)`), making it harder to verify edits in rows 4–10 immediately after upload.

---

## Proposed Changes

### 1. Clean State Reset & Same-File Re-Upload
#### [MODIFY] `ui/src/hooks/useUploadIngestion.js`
In `handleFileUpload()` and `loadSamplePlanData()`, also reset:
```js
setStreamProgress(null);
setDeliveryCompleteSummary(null);
setCurrentStep(1);
```

#### [MODIFY] `ui/src/components/ui/DropZone.jsx`
Clear `e.target.value = ""` in the file input `onChange` handler so re-uploading an edited file with the same filename always triggers `onFileSelected`.

---

### 2. Row Number & Preview Clarity
#### [MODIFY] `ui/src/components/wizard/Step1SourceIntake.jsx`
Expand the collapsible Preview table in Step 1 to show up to 10 rows (with `#` and `File Line` column `i + 2`) so edits in rows 4–10 can be verified immediately upon upload.

#### [MODIFY] `ui/src/components/wizard/Step4ReconciliationHub.jsx`
In the `#` column of the Step 4 table, show the record index and a subtle `Line {globalIdx + 2}` hint (accounting for the CSV/Excel header row).

---

## Verification Plan
### Automated Tests & Build
- Add a unit test in `ui/src/test/redesign.test.jsx` verifying `DropZone` resets `input.value` after selection so re-selecting the same file works, and Step 1 Preview displays `Line 2` / row numbers.
- Run `cd ui && npm test -- --run && npm run build`.
