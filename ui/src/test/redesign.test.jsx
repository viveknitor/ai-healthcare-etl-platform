import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  buildCsvString,
} from "@/utils/exportReports.js";
import {
  inferFhirExtensionValueType,
  appendAllRemainingExtensionRules,
} from "@/utils/extensionInference.js";
import {
  convertExcelSerialToIso,
  normalizeLocalDateToIso,
  parseHumanDiagnostic,
  groupFixableQuarantineIssues,
} from "@/utils/errorDiagnostics.js";
import { computeScenarioCounts } from "@/hooks/useUploadIngestion.js";
import MappingContractViewer from "@/components/MappingContractViewer.jsx";
import EmptyState from "@/components/ui/EmptyState.jsx";
import DropZone from "@/components/ui/DropZone.jsx";
import EditRecordModal from "@/components/modals/EditRecordModal.jsx";
import SidebarNav from "@/components/layout/SidebarNav.jsx";
import Step1SourceIntake from "@/components/wizard/Step1SourceIntake.jsx";
import Step2MappingContract from "@/components/wizard/Step2MappingContract.jsx";
import {
  generateUniqueContractName,
  computeContractCompatibility,
  rankSavedContracts,
} from "@/utils/mappingCompatibility.js";
import AgentWorkflowVisualizer from "@/components/AgentWorkflowVisualizer.jsx";
import StepperHeader from "@/components/wizard/StepperHeader.jsx";
import DeliveryCompleteModal from "@/components/modals/DeliveryCompleteModal.jsx";
import { useAppStore } from "@/stores/useAppStore.js";

describe("exportReports utilities", () => {
  it("builds UTF-8 BOM CSV with escaped quotes", () => {
    const csv = buildCsvString([
      { memid: "M1", note: 'Has "quoted", text' },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Has ""quoted"", text"');
  });
});

describe("extensionInference utilities", () => {
  it("infers FHIR extension value types accurately", () => {
    expect(inferFhirExtensionValueType("medincome")).toBe("valueDecimal");
    expect(inferFhirExtensionValueType("isvip")).toBe("valueBoolean");
    expect(inferFhirExtensionValueType("EligibilityOfficeId")).toBe("valueString");
  });

  it("appends remaining columns and resets status to pending_review", () => {
    const mapping = {
      name: "test",
      status: "approved",
      rules: [{ source: "memid", target: "identifier[0].value", transform: "direct" }],
    };
    const next = appendAllRemainingExtensionRules(mapping, ["medincome", "isvip"]);
    expect(next.status).toBe("pending_review");
    expect(next.rules).toHaveLength(3);
    expect(next.rules[1].target).toBe("extension[0].valueDecimal");
    expect(next.rules[2].target).toBe("extension[1].valueBoolean");
  });
});

describe("errorDiagnostics utilities", () => {
  it("converts Excel serial dates (39216, 18476) to ISO YYYY-MM-DD", () => {
    expect(convertExcelSerialToIso("39216")).toBe("2007-05-14");
    expect(convertExcelSerialToIso("18476")).toBe("1950-08-01");
    expect(convertExcelSerialToIso("1990-01-15")).toBeNull();
  });

  it("prioritizes dob column and offers 1-click serial fix", () => {
    const diag = parseHumanDiagnostic(
      "birthDate; Value error, Date value string does not match spec regex. [input_value='39216']",
      { lastupdate: "39216", dob: "39216" },
      "MEM-100"
    );
    expect(diag.col).toBe("dob");
    expect(diag.suggestedFix).toBe("2007-05-14");
  });

  it("normalizes DD-Mon-YYYY and YY-MM-DD locally and groups bulk quarantine fixes", () => {
    expect(normalizeLocalDateToIso("15-Jun-1985")).toBe("1985-06-15");
    expect(normalizeLocalDateToIso("85-06-15")).toBe("1985-06-15");

    const groups = groupFixableQuarantineIssues(
      [
        { status: "dry_run", errors: [], source_record: { memid: "M1", dob: "1985-06-15" } },
        {
          status: "invalid",
          source_id: "M2",
          errors: ["1 validation error for Patient\nbirthDate"],
          source_record: { memid: "M2", dob: "15-Jun-1985" },
        },
        {
          status: "invalid",
          source_id: "M3",
          errors: ["1 validation error for Patient\nbirthDate"],
          source_record: { memid: "M3", dob: "85-06-15" },
        },
      ],
      []
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].category).toBe("date_format");
    expect(groups[0].count).toBe(2);
    expect(groups[0].fixes[0].suggestedFix).toBe("1985-06-15");
    expect(groups[0].fixes[1].suggestedFix).toBe("1985-06-15");
  });
});

describe("computeScenarioCounts", () => {
  it("counts delivered, created, updated, validated, invalid, failed in one pass", () => {
    const counts = computeScenarioCounts([
      { status: "delivered", mapping_details: { delivery_action: "created" } },
      { status: "delivered", mapping_details: { delivery_action: "updated" } },
      { status: "dry_run" },
      { status: "invalid" },
      { status: "failed" },
    ]);
    expect(counts).toEqual({
      ALL: 5,
      delivered: 2,
      created: 1,
      updated: 1,
      validated: 1,
      invalid: 1,
      failed: 1,
    });
  });
});

describe("Redesigned UI components", () => {
  it("MappingContractViewer creates custom rule inline without window.prompt", () => {
    const onAddRule = vi.fn();
    render(
      <MappingContractViewer
        mapping={{
          name: "patient_test",
          status: "approved",
          rules: [{ source: "memid", target: "identifier[0].value", transform: "direct", required: true }],
        }}
        approved={true}
        allHeaders={["memid", "isvip"]}
        mappedSources={new Set(["memid"])}
        unmappedHeaders={["isvip"]}
        onEditRule={() => {}}
        onRemoveRule={() => {}}
        onAddRule={onAddRule}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /add custom rule/i }));
    fireEvent.change(screen.getByLabelText(/source column/i), { target: { value: "isvip" } });
    fireEvent.change(screen.getByLabelText(/^Target FHIR Path$/i), {
      target: { value: "extension[0].valueBoolean" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^add rule$/i }));

    expect(onAddRule).toHaveBeenCalledWith({
      source: "isvip",
      target: "extension[0].valueBoolean",
      transform: "direct",
    });
  });

  it("DropZone rejects unsupported extensions inline", () => {
    const onFile = vi.fn();
    const { container } = render(<DropZone onFileSelected={onFile} />);
    const input = container.querySelector('input[type="file"]');
    const badFile = new File(["abc"], "malware.exe", { type: "application/octet-stream" });
    fireEvent.change(input, { target: { files: [badFile] } });
    expect(onFile).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/unsupported file/i);
  });

  it("EmptyState renders filtered-to-zero clear button", () => {
    const onReset = vi.fn();
    render(
      <EmptyState
        variant="filtered"
        title='No records match "xyz"'
        actionLabel="Clear Filters"
        onAction={onReset}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("EditRecordModal applies 1-click serial date fix inside dialog", () => {
    render(
      <EditRecordModal
        editingRow={{
          index: 0,
          sourceId: "MEM-9",
          errors: ["birthDate; Date value string does not match spec regex. [input_value='39216']"],
          data: { memid: "MEM-9", dob: "39216" },
        }}
        headers={["memid", "dob"]}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /apply fix: 2007-05-14/i }));
    expect(screen.getByLabelText("dob")).toHaveValue("2007-05-14");
    expect(screen.getByRole("status")).toHaveTextContent(/dob:/i);
  });

  it("SidebarNav triggers tab navigation and displays minimal status indicator", () => {
    const onSelectTab = vi.fn();
    render(
      <SidebarNav
        activeTab="overview"
        onSelectTab={onSelectTab}
        isCollapsed={false}
        onToggleCollapse={() => {}}
      />
    );

    expect(useAppStore.getState().theme).toBe("light");
    expect(screen.getByText("FHIR R4")).toBeInTheDocument();
    expect(screen.getByText("Connecting…")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Ingestion$/i }));
    expect(onSelectTab).toHaveBeenCalledWith("upload");

    expect(screen.queryByRole("button", { name: /Slate/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Auto/i })).not.toBeInTheDocument();
  });

  it("Step1SourceIntake renders two-column Phase 1 layout with What We'll Do guide, column selector, and Next Step", () => {
    const onLoadSample = vi.fn();
    const onProceed = vi.fn();
    const setSelectedColumns = vi.fn();
    render(
      <Step1SourceIntake
        fileData={{
          filename: "test.csv",
          total_rows: 1,
          headers: ["memid", "dob", "lastupdate"],
          sample_rows: [{ memid: "M1", dob: "1985-06-15", lastupdate: "2025-01-01" }],
        }}
        datasetName="PlanData"
        setDatasetName={() => {}}
        targetResource="Patient"
        setTargetResource={() => {}}
        selectedColumns={["memid", "dob", "lastupdate"]}
        setSelectedColumns={setSelectedColumns}
        onFileUpload={() => {}}
        onLoadSample={onLoadSample}
        onProceed={onProceed}
        busy={null}
      />
    );

    expect(screen.getByText("Phase 1: Upload & Describe")).toBeInTheDocument();
    expect(screen.getByText("SOURCE DATA")).toBeInTheDocument();
    expect(screen.getByText("Clinical Dataset Loaded")).toBeInTheDocument();
    expect(screen.queryByText("Drop file here or browse")).not.toBeInTheDocument();
    expect(screen.getByText("WHAT WE'LL DO")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Next Step/i })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: /Columns \(3\/3\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /FHIR Core/i }));
    expect(setSelectedColumns).toHaveBeenCalledWith(["memid", "dob"]);

    fireEvent.click(screen.getByRole("button", { name: /Replace File/i }));
    expect(screen.getByText("Drop file here or browse")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Sample Dataset/i }));
    fireEvent.click(screen.getByRole("button", { name: /Load Sample Data/i }));
    expect(onLoadSample).toHaveBeenCalledTimes(1);
  });

  it("AgentWorkflowVisualizer collapses by default when defaultCollapsed is true and expands on Details", () => {
    render(<AgentWorkflowVisualizer defaultCollapsed={true} recordsCount={0} />);
    expect(screen.getByText("Agent Pipeline")).toBeInTheDocument();
    expect(screen.queryByText("Extraction")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Details/i }));
    expect(screen.getByText("Extraction")).toBeInTheDocument();
  });

  it("useAppStore openConfirm resolves async without window.confirm", async () => {
    const promise = useAppStore.getState().openConfirm({
      title: "Deliver batch?",
      confirmLabel: "Deliver",
    });
    expect(useAppStore.getState().confirmRequest?.title).toBe("Deliver batch?");
    useAppStore.getState().resolveConfirm(true);
    await expect(promise).resolves.toBe(true);
    expect(useAppStore.getState().confirmRequest).toBeNull();
  });

  it("parseHumanDiagnostic explains Medplum OperationOutcome Invalid uri format clearly", () => {
    const raw =
      '400: {"resourceType":"OperationOutcome","issue":[{"severity":"error","code":"structure","details":{"text":"Invalid uri format"},"expression":["Patient.extension[1].url"]},{"severity":"error","code":"structure","details":{"text":"Invalid uri format"},"expression":["Patient.extension[2].url"]}]}';
    const diag = parseHumanDiagnostic(raw, {}, "row-3");
    expect(diag.title).toContain("Invalid FHIR URI Format");
    expect(diag.field).toContain("Patient.extension[1].url");
    expect(diag.aiInstructions[0]).toContain("Pre-Flight Validation");
  });

  it("StepperHeader shows past-tense labels for completed steps including Delivered", () => {
    const { rerender } = render(
      <StepperHeader currentStep={3} maxUnlockedStep={3} onSelectStep={() => {}} isDelivered={false} />
    );
    expect(screen.getByText("1. Uploaded")).toBeInTheDocument();
    expect(screen.getByText("2. Mapped")).toBeInTheDocument();
    expect(screen.getByText("3. Validate")).toBeInTheDocument();
    expect(screen.getByText("4. Deliver")).toBeInTheDocument();

    rerender(
      <StepperHeader currentStep={4} maxUnlockedStep={4} onSelectStep={() => {}} isDelivered={true} />
    );
    expect(screen.getByText("3. Validated")).toBeInTheDocument();
    expect(screen.getByText("4. Delivered")).toBeInTheDocument();
  });

  it("DeliveryCompleteModal displays delivered summary and triggers actions", () => {
    const onClose = vi.fn();
    const onDownloadReport = vi.fn();
    render(
      <DeliveryCompleteModal
        summary={{ delivered: 10, created: 8, updated: 2, invalid: 1, failed: 0, total: 11 }}
        onClose={onClose}
        onDownloadReport={onDownloadReport}
        targetResource="Patient"
        datasetName="member_boundary_tests.csv"
      />
    );
    expect(screen.getByText("Data Delivered to Medplum")).toBeInTheDocument();
    expect(screen.getByText(/10 Patient records successfully delivered/i)).toBeInTheDocument();
    expect(screen.getByText("8 created, 2 updated in Medplum FHIR R4.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Audit CSV/i }));
    expect(onDownloadReport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Done/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("EditRecordModal parses multi-line Pydantic errors immediately and suggests clamped date 2025-02-28 for 2025-02-30", () => {
    const onSave = vi.fn();
    render(
      <EditRecordModal
        editingRow={{
          sourceId: "MEM000000000012",
          data: { memid: "MEM000000000012", dob: "2025-02-30" },
          errors: [
            "1 validation error for Patient",
            "birthDate",
            "  Value error, Invalid date [type=value_error, input_value='2025-02-30', input_type=str]",
          ],
        }}
        editingError=""
        headers={["memid", "dob"]}
        onClose={() => {}}
        onSave={onSave}
      />
    );

    expect(screen.getByText(/Date of Birth Format Violation/i)).toBeInTheDocument();
    const fixBtn = screen.getByRole("button", { name: /Apply Fix: 2025-02-28/i });
    fireEvent.click(fixBtn);
    expect(screen.getByDisplayValue("2025-02-28")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Applied: 2025-02-28/i })).toBeDisabled();
  });

  it("groupFixableQuarantineIssues groups 10 same-type date errors for 1-click Mass Fix", () => {
    const results = Array.from({ length: 10 }, (_, idx) => ({
      source_id: `MEM-${idx + 1}`,
      status: "invalid",
      source_record: { memid: `MEM-${idx + 1}`, dob: "2025-02-30" },
      errors: [
        "1 validation error for Patient",
        "birthDate",
        "  Value error, Invalid date [type=value_error, input_value='2025-02-30', input_type=str]",
      ],
    }));

    const groups = groupFixableQuarantineIssues(results);
    expect(groups).toHaveLength(1);
    expect(groups[0].category).toBe("date_format");
    expect(groups[0].count).toBe(10);
    expect(groups[0].fixes[0].suggestedFix).toBe("2025-02-28");
  });

  it("DropZone resets input value after selection so same-file re-uploads trigger onFileSelected", () => {
    const onFileSelected = vi.fn();
    const { container } = render(<DropZone onFileSelected={onFileSelected} />);
    const input = container.querySelector('input[type="file"]');
    const file = new File(["memid,dob\nM1,1985-06-15\n"], "test.csv", { type: "text/csv" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFileSelected).toHaveBeenCalledWith(file);
    expect(input.value).toBe("");
  });

  it("Step1SourceIntake Preview displays up to 10 rows with # index", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ memid: `M${i + 1}`, dob: "1985-06-15" }));
    render(
      <Step1SourceIntake
        fileData={{
          filename: "twelve.csv",
          total_rows: 12,
          headers: ["memid", "dob"],
          sample_rows: rows.slice(0, 5),
          all_rows: rows,
        }}
        datasetName="twelve"
        setDatasetName={() => {}}
        targetResource="Patient"
        setTargetResource={() => {}}
        selectedColumns={["memid", "dob"]}
        setSelectedColumns={() => {}}
        onFileUpload={() => {}}
        onLoadSample={() => {}}
        onProceed={() => {}}
        busy={null}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Preview \(10 rows\)/i }));
    expect(screen.getByText("M1")).toBeInTheDocument();
    expect(screen.getByText("M10")).toBeInTheDocument();
    expect(screen.queryByText("M11")).not.toBeInTheDocument();
  });

  it("EditRecordModal displays FHIR normalized date preview for valid non-ISO dates like 08-Apr-1990", () => {
    render(
      <EditRecordModal
        editingRow={{
          sourceId: "MEM000000000110",
          data: { memid: "MEM000000000110", dob: "08-Apr-1990" },
          errors: [],
        }}
        editingError=""
        headers={["memid", "dob"]}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    expect(screen.getByText("FHIR: 1990-04-08")).toBeInTheDocument();
  });

  it("groupFixableQuarantineIssues groups DOB: prefixes and not_available placeholders for Mass Fix", () => {
    const results = [
      {
        source_id: "MEM-35",
        status: "invalid",
        source_record: { memid: "MEM-35", dob: "DOB: 1992-02-28" },
        errors: ["1 validation error for Patient\nbirthDate\n  Value error, input_value='DOB:'"],
      },
      {
        source_id: "MEM-1",
        status: "invalid",
        source_record: { memid: "MEM-1", dob: "not_available" },
        errors: ["1 validation error for Patient\nbirthDate\n  Value error, input_value='not_available'"],
      },
      {
        source_id: "MEM-43",
        status: "invalid",
        source_record: { memid: "MEM-43", dob: "not_available" },
        errors: ["1 validation error for Patient\nbirthDate\n  Value error, input_value='not_available'"],
      },
    ];

    const groups = groupFixableQuarantineIssues(results);
    const dateGroup = groups.find((g) => g.category === "date_format");
    const placeholderGroup = groups.find((g) => g.category === "placeholder_date");

    expect(dateGroup?.count).toBe(1);
    expect(dateGroup?.fixes[0].suggestedFix).toBe("1992-02-28");
    expect(placeholderGroup?.count).toBe(2);
    expect(placeholderGroup?.buttonLabel).toBe("Clear Placeholder Dates");
    expect(placeholderGroup?.fixes[0].suggestedFix).toBe("");
  });
});

describe("reuse existing mapping contracts", () => {
  it("generates collision-safe contract names for newly synthesized batches", () => {
    const existing = [
      { name: "member_data_patient", filename: "member_data_patient.json" },
      { name: "member_data_patient_2", filename: "member_data_patient_2.json" },
    ];
    expect(generateUniqueContractName("member_data", "Patient", existing)).toBe(
      "member_data_patient_3"
    );
    expect(generateUniqueContractName("claims_feed", "Patient", existing)).toBe(
      "claims_feed_patient"
    );
  });

  it("computes column compatibility and ranks best matching contracts first", () => {
    const contracts = [
      {
        name: "partial_contract",
        filename: "partial_contract.json",
        target_resource: "Patient",
        rules: [{ source: "memid" }, { source: "legacy_col" }],
      },
      {
        name: "exact_contract",
        filename: "exact_contract.json",
        target_resource: "Patient",
        rules: [{ source: "memid" }, { source: "dob" }],
      },
    ];
    const compat = computeContractCompatibility(contracts[0], ["memid", "dob"]);
    expect(compat.matchedCount).toBe(1);
    expect(compat.newColumns).toEqual(["dob"]);
    expect(compat.missingSources).toEqual(["legacy_col"]);

    const ranked = rankSavedContracts(contracts, ["memid", "dob"], "Patient");
    expect(ranked[0].name).toBe("exact_contract");
    expect(ranked[0].compatibility.isExactMatch).toBe(true);
  });

  it("Step1SourceIntake does not render a mapping strategy dropdown", () => {
    render(
      <Step1SourceIntake
        fileData={{ filename: "batch2.xlsx", total_rows: 10, headers: ["memid", "dob"], all_rows: [{ memid: "M1", dob: "1990-01-01" }] }}
        datasetName="batch2"
        setDatasetName={() => {}}
        targetResource="Patient"
        setTargetResource={() => {}}
        selectedColumns={["memid", "dob"]}
        setSelectedColumns={() => {}}
        onFileUpload={() => {}}
        onLoadSample={() => {}}
        onProceed={() => {}}
        busy=""
      />
    );
    expect(screen.queryByLabelText(/Mapping Strategy for Step 2/i)).toBeNull();
  });

  it("Step2MappingContract renders existing contract picker and drift notice", () => {
    const onSelect = vi.fn();
    render(
      <Step2MappingContract
        mapping={{
          name: "member_patient",
          version: 1,
          target_resource: "Patient",
          status: "pending_review",
          rules: [{ source: "memid", target: "identifier[0].value", transform: "direct", required: true }],
        }}
        allHeaders={["memid", "dob"]}
        mappedSources={new Set(["memid"])}
        unmappedHeaders={["dob"]}
        savedMappings={[
          {
            _key: "member_patient.json",
            filename: "member_patient.json",
            name: "member_patient",
            version: 1,
            target_resource: "Patient",
            compatibility: { matchedCount: 1, totalBatchCols: 2 },
          },
        ]}
        selectedSavedContractKey="member_patient.json"
        onSelectSavedContract={onSelect}
        contractOrigin="saved"
        compatibility={{
          matchedCount: 1,
          totalBatchCols: 2,
          newColumns: ["dob"],
          missingSources: ["old_col"],
        }}
        onSynthesize={() => {}}
        onApprove={() => {}}
        onSaveContract={() => {}}
        onProceed={() => {}}
        busy=""
      />
    );
    expect(screen.getByText(/Saved Contract Compatibility \(1\/2 batch cols\)/i)).toBeInTheDocument();
    const picker = screen.getByLabelText(/Load existing saved contract/i);
    fireEvent.change(picker, { target: { value: "member_patient.json" } });
    expect(onSelect).toHaveBeenCalledWith("member_patient.json");
  });

  it("MappingContractViewer Save Contract shows Update Existing vs Save as New File for saved contracts", () => {
    const onSave = vi.fn();
    render(
      <MappingContractViewer
        mapping={{
          name: "member_patient",
          version: 2,
          target_resource: "Patient",
          status: "approved",
          rules: [{ source: "memid", target: "identifier[0].value", transform: "direct" }],
        }}
        approved={true}
        contractOrigin="saved"
        onSaveContract={onSave}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Contract/i }));
    const nameInput = screen.getByLabelText(/Contract Name/i);
    fireEvent.change(nameInput, { target: { value: "member_patient_copy" } });
    fireEvent.click(screen.getByRole("button", { name: /Save as New File/i }));
    expect(onSave).toHaveBeenCalledWith({ name: "member_patient_copy", createNew: true });
  });
});
