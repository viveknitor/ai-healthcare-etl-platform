---
name: smarthealth-frontend
description: >-
  Architecture and development guide for the SmartHealth ETL React + Vite +
  Tailwind CSS + Zustand frontend (ui/). Use when building or debugging UI
  pages, wizard steps, modals, state stores, API client calls, styling tokens,
  or Vitest tests.
---

# SmartHealth ETL Frontend Skill (`ui/`)

Use this skill when modifying any frontend code in `ui/`.

## Tech Stack & Structure
- **Framework & Build:** React 18 + Vite (`ui/vite.config.js`), Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React icons, Sonner toasts, `react-virtuoso` for virtualized tables, and Framer Motion (`MotionConfig`).
- **Styling & Tokens:** `ui/src/styles/tokens.css` and `ui/src/styles/globals.css` (do not re-introduce legacy `styles.css`). Use `cn()` from `@/utils/cn.js`.
- **State Management:**
  - Global navigation, health/telemetry polling, and async confirm dialogs: `useAppStore` (`ui/src/stores/useAppStore.js`).
  - 4-step Ingestion wizard state & SSE streaming: `useUploadIngestion()` (`ui/src/hooks/useUploadIngestion.js`).
- **API Client:** `ui/src/api.js` (`api.*` with `timeoutMs`, `AbortSignal`, `ApiError`, and SSE streaming).

## Directory Map

| Area | Path | Key Files |
|---|---|---|
| Shell & Navigation | `ui/src/` | `App.jsx`, `components/layout/SidebarNav.jsx`, `components/layout/TopHeader.jsx`, `components/layout/MetricCard.jsx` |
| Pages | `ui/src/pages/` | `OverviewDashboardPage.jsx`, `UploadPage.jsx`, `PipelinePage.jsx`, `MappingPage.jsx` |
| Ingestion Wizard | `ui/src/components/wizard/` | `StepperHeader.jsx`, `Step1SourceIntake.jsx`, `Step2MappingContract.jsx`, `Step3QualityGate.jsx`, `Step4ReconciliationHub.jsx` |
| Modals | `ui/src/components/modals/` | `DeliveryConfirmationModal.jsx`, `DeliveryCompleteModal.jsx`, `EditRecordModal.jsx`, `InspectRecordModal.jsx`, `AddRecordModal.jsx`, `AgentDossierDialog.jsx` |
| UI Primitives | `ui/src/components/ui/` | `Button.jsx`, `Badge.jsx`, `Card.jsx`, `Dialog.jsx`, `ConfirmDialog.jsx`, `DataTableShell.jsx`, `DropZone.jsx`, `EmptyState.jsx`, `Tabs.jsx`, `RegionErrorBoundary.jsx` |
| Utilities | `ui/src/utils/` | `errorDiagnostics.js`, `exportReports.js`, `extensionInference.js`, `cn.js` |
| Tests | `ui/src/test/` | `redesign.test.jsx`, `setup.js` |

## Commands
- **Dev server:** `cd ui && npm run dev`
- **Unit tests:** `cd ui && npm test -- --run` (Vitest + Testing Library + jsdom)
- **Production build:** `cd ui && npm run build`
