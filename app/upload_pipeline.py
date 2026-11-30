import csv
import io
import json
import time
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import asdict

from .connectors.medplum import MedplumClient
from .logging_setup import get_logger
from .mapping.engine import apply_mapping
from .mapping.models import MappingConfig
from .pipeline import RecordResult, extract_clinical_summary, generate_dynamic_reconciliation
from .telemetry import telemetry
from .validation import validate_fhir

log = get_logger("upload_pipeline")


def _col_letter_to_index(col_letters: str) -> int:
    """Convert Excel column letter(s) to 0-based integer index.
    'A'->0, 'B'->1, 'Z'->25, 'AA'->26, 'AB'->27, etc.
    """
    result = 0
    for ch in col_letters.upper():
        result = result * 26 + (ord(ch) - ord("A") + 1)
    return result - 1


def _excel_serial_to_iso(serial_str: str) -> str:
    """Convert an Excel date serial number to an ISO 8601 date string (YYYY-MM-DD).

    Excel counts days since Dec 30, 1899 (adjusted for its erroneous
    treatment of 1900 as a leap year).  Fractional parts represent time
    within the day, which we discard to return a plain date.
    """
    try:
        from datetime import date as _date, timedelta as _td
        serial = float(serial_str)
        if serial < 1:
            return serial_str  # time-fraction only or invalid
        base = _date(1899, 12, 30)
        return (base + _td(days=int(serial))).strftime("%Y-%m-%d")
    except Exception:
        return serial_str


def _parse_xlsx_bytes(data: bytes) -> list[dict]:
    """Parse a Microsoft Excel (.xlsx) workbook using pure stdlib zipfile/XML.

    Fixes over the original implementation
    ───────────────────────────────────────
    1. **inlineStr support** – many Excel exporters (LibreOffice, openpyxl
       without optimisation, pandas xlsxwriter) write text cells as
       ``t="inlineStr"`` with the value inside ``<is><t>…</t></is>`` instead
       of a shared-strings lookup.  The original parser read ``<v>`` only, so
       every inlineStr cell produced an empty string.

    2. **Sparse-row / column-reference alignment** – Excel omits empty cells
       entirely from the XML, using the ``r`` attribute (e.g. ``r="E2"``) to
       anchor non-empty cells to their real column position.  The original
       parser appended values positionally, so a gap at column C would shift
       all subsequent values left by one slot.  We now convert the column
       letter to a 0-based index and build a ``{col_index: value}`` dict per
       row, then rehydrate into a full list respecting the gaps.

    3. **Date-serial conversion** – numeric cells whose style is a recognised
       date/datetime format (built-in IDs 14-17, 22, 27-36, 45-47, 50-58 and
       any custom ``numFmt`` containing y/m/d/h) are converted from Excel
       floating-point serial numbers (e.g. ``45899.455``) to ISO-8601 strings
       (``2025-08-14``) so they appear as human-readable dates in the parsed
       rows and in the schema manifest.
    """
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            ns = {"ns": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

            # ── 1. Shared strings table (optional) ───────────────────────────
            strings: list[str] = []
            if "xl/sharedStrings.xml" in z.namelist():
                ss_tree = ET.fromstring(z.read("xl/sharedStrings.xml"))
                for si in ss_tree.findall(".//ns:si", ns):
                    t_el = si.find(".//ns:t", ns)
                    strings.append(t_el.text if t_el is not None and t_el.text else "")

            # ── 2. Date-style index set from styles.xml ───────────────────────
            # Built-in Excel date numFmtIds (per ECMA-376 §18.8.30)
            _BUILTIN_DATE_FMT_IDS: set[int] = (
                set(range(14, 18)) | {22} | set(range(27, 37)) | set(range(45, 48)) | set(range(50, 59))
            )
            date_style_indices: set[int] = set()
            if "xl/styles.xml" in z.namelist():
                st_tree = ET.fromstring(z.read("xl/styles.xml"))
                date_fmt_ids = set(_BUILTIN_DATE_FMT_IDS)
                # Collect custom numFmts whose formatCode contains date tokens
                num_fmts_el = st_tree.find(".//ns:numFmts", ns)
                if num_fmts_el is not None:
                    for fmt_el in num_fmts_el.findall("ns:numFmt", ns):
                        fid = int(fmt_el.get("numFmtId", "0"))
                        code = fmt_el.get("formatCode", "").lower()
                        # Heuristic: contains y/d/h and no "general"
                        if any(ch in code for ch in ("y", "d", "h")) and "general" not in code:
                            date_fmt_ids.add(fid)
                # Map xf (cell style) index → numFmtId
                cell_xfs_el = st_tree.find(".//ns:cellXfs", ns)
                if cell_xfs_el is not None:
                    for xf_idx, xf_el in enumerate(cell_xfs_el.findall("ns:xf", ns)):
                        if int(xf_el.get("numFmtId", "0")) in date_fmt_ids:
                            date_style_indices.add(xf_idx)

            # ── 3. Parse sheet1 rows into {col_index: value} dicts ───────────
            sheet_tree = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
            sparse_rows: list[dict[int, str]] = []

            for row_el in sheet_tree.findall(".//ns:row", ns):
                row_dict: dict[int, str] = {}
                for c_el in row_el.findall("./ns:c", ns):
                    # Determine 0-based column index from the cell reference (e.g. "AB3" → 27)
                    ref = c_el.get("r", "")
                    col_letters = "".join(ch for ch in ref if ch.isalpha())
                    col_idx = _col_letter_to_index(col_letters) if col_letters else len(row_dict)

                    t_attr = c_el.get("t")           # cell type
                    s_attr = c_el.get("s")           # style index
                    v_el   = c_el.find("./ns:v", ns)

                    if t_attr == "inlineStr":
                        # FIX 1: inline string — value lives in <is><t>, not <v>
                        is_el = c_el.find("./ns:is/ns:t", ns)
                        val = (is_el.text or "") if is_el is not None else ""
                    elif t_attr == "s":
                        # Shared string — <v> holds the index into the strings table
                        raw = v_el.text if v_el is not None else ""
                        if raw and raw.isdigit():
                            idx = int(raw)
                            val = strings[idx] if idx < len(strings) else raw
                        else:
                            val = raw or ""
                    elif t_attr == "b":
                        raw = v_el.text if v_el is not None else ""
                        val = "TRUE" if raw == "1" else ("FALSE" if raw == "0" else raw)
                    else:
                        # Numeric (t="n" or no t attribute)
                        raw = v_el.text if v_el is not None else ""
                        # FIX 3: convert date serials to ISO strings
                        style_idx = int(s_attr) if s_attr and s_attr.isdigit() else -1
                        if raw and style_idx in date_style_indices:
                            val = _excel_serial_to_iso(raw)
                        else:
                            val = raw or ""

                    row_dict[col_idx] = val

                if row_dict:
                    sparse_rows.append(row_dict)

            if not sparse_rows:
                return []

            # FIX 2: reconstruct column order from all seen col indices
            all_col_indices = sorted({idx for row in sparse_rows for idx in row})

            # First sparse row = header row
            header_row = sparse_rows[0]
            headers = [str(header_row.get(idx, "")).strip() for idx in all_col_indices]

            dict_rows: list[dict] = []
            for sparse in sparse_rows[1:]:
                row_dict = {}
                for col_idx, header in zip(all_col_indices, headers):
                    if header:  # skip columns with no header name
                        raw_val = sparse.get(col_idx, "")
                        row_dict[header] = raw_val.strip() if isinstance(raw_val, str) else (raw_val or "")
                if any(row_dict.values()):
                    dict_rows.append(row_dict)

            return dict_rows

    except Exception as e:
        log.warning(f"Excel parsing fallback: {e}")
        return []


def build_schema_manifest(rows: list[dict]) -> dict:
    """Agent 1 output: pure schema descriptor with zero raw PHI values.

    Produces a dict keyed by column name, each entry describing:
      - inferred_type: 'date' | 'boolean' | 'integer' | 'decimal' | 'string'
      - is_primary_key: True if column has high uniqueness entropy
      - nullable: True if any row has a blank/None value

    This is the ONLY payload passed to Agent 2 (LLM).  Raw record values
    never enter the prompt, preventing the LLM from confusing data values
    (e.g. Excel serial dates like 45899) for field/column names.
    """
    if not rows:
        return {}

    import re as _re

    # Patterns for type inference
    _DATE_RE = _re.compile(
        r"^\d{4}-\d{2}-\d{2}$"                     # ISO 8601
        r"|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$"        # DD/MM/YYYY or MM-DD-YY
        r"|^\d{1,2}-[A-Za-z]{3}-\d{2,4}$"           # 15-Jun-1985
        r"|^\d{4}\d{2}\d{2}$"                        # YYYYMMDD compact
    )
    _BOOL_RE = _re.compile(r"^(true|false|yes|no|y|n|1|0|t|f)$", _re.I)
    _INT_RE  = _re.compile(r"^-?\d+$")
    _DEC_RE  = _re.compile(r"^-?\d+\.\d+$")

    columns = list(rows[0].keys())
    manifest: dict = {}

    for col in columns:
        values = [str(r.get(col, "")).strip() for r in rows]
        non_empty = [v for v in values if v not in ("", "None", "null", "NULL")]
        nullable = len(non_empty) < len(values)

        # Type inference by majority vote over non-empty values
        type_votes: dict[str, int] = {"date": 0, "boolean": 0, "integer": 0, "decimal": 0, "string": 0}
        for v in non_empty[:50]:  # sample up to 50 rows for inference
            if _DATE_RE.match(v):
                type_votes["date"] += 1
            elif _BOOL_RE.match(v):
                type_votes["boolean"] += 1
            elif _INT_RE.match(v):
                type_votes["integer"] += 1
            elif _DEC_RE.match(v):
                type_votes["decimal"] += 1
            else:
                type_votes["string"] += 1

        inferred_type = max(type_votes, key=lambda k: type_votes[k]) if non_empty else "string"

        # Primary key detection: uniqueness ratio > 95% and not all same value
        unique_ratio = len(set(non_empty)) / len(non_empty) if non_empty else 0
        is_pk_candidate = unique_ratio > 0.95 and inferred_type in ("string", "integer")
        # Boost PK likelihood for well-known ID column name patterns
        pk_name_hints = ("id", "memid", "member_id", "entityid", "ssn", "mrn", "patientid", "externalid", "enterpriseid")
        is_pk = is_pk_candidate and any(hint in col.lower() for hint in pk_name_hints)

        # Collect distinct values for enum columns (<=10 distinct non-empty values)
        distinct_values: list[str] | None = None
        if inferred_type in ("string", "boolean") and len(set(non_empty)) <= 10:
            distinct_values = sorted(set(non_empty))

        entry: dict = {
            "inferred_type": inferred_type,
            "nullable": nullable,
            "is_primary_key": is_pk,
        }
        if distinct_values is not None:
            entry["distinct_values"] = distinct_values

        manifest[col] = entry

    return manifest


def parse_uploaded_file(content: str | bytes, filename: str) -> list[dict]:
    """Parses an uploaded CSV, TSV, JSON, or Excel (.xlsx) file into a list of row dictionaries."""
    lower_name = filename.lower()

    # 1. Native Excel (.xlsx) parsing
    if lower_name.endswith(".xlsx"):
        raw_bytes = content if isinstance(content, bytes) else content.encode("latin-1")
        return _parse_xlsx_bytes(raw_bytes)

    if isinstance(content, bytes):
        text = content.decode("utf-8-sig", errors="replace")
    else:
        text = content

    text = text.strip()
    if not text:
        return []

    # 1. JSON parsing
    if lower_name.endswith(".json") or text.startswith("[") or text.startswith("{"):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return [r for r in parsed if isinstance(r, dict)]
            if isinstance(parsed, dict):
                return [parsed]
        except Exception:
            # Fallback for newline-delimited JSON
            rows = []
            for line in text.splitlines():
                line = line.strip()
                if line:
                    try:
                        obj = json.loads(line)
                        if isinstance(obj, dict):
                            rows.append(obj)
                    except Exception:
                        pass
            if rows:
                return rows

    # 2. CSV / TSV parsing
    delimiter = "\t" if ("\t" in text.splitlines()[0] or lower_name.endswith(".tsv")) else ","
    if delimiter == "," and ";" in text.splitlines()[0] and "," not in text.splitlines()[0]:
        delimiter = ";"

    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    rows = []
    for r in reader:
        # Strip whitespace from keys and values
        clean_row = {}
        for k, v in r.items():
            if k is not None:
                clean_k = k.strip()
                clean_v = v.strip() if isinstance(v, str) else v
                clean_row[clean_k] = clean_v
        if clean_row:
            rows.append(clean_row)

    return rows


def _process_single_record(
    i: int,
    row: dict,
    mapping: MappingConfig,
    medplum: MedplumClient | None,
    dataset_name: str,
    dry_run: bool,
    system: str,
) -> RecordResult:
    """Transforms, validates, and optionally persists a single record."""
    source_id = str(row.get("memid") or row.get("member_id") or row.get("id") or row.get("entityid") or f"row-{i+1}")

    try:
        resource, mapping_errs = apply_mapping(mapping, row)
    except Exception as e:
        return RecordResult(
            source_id=source_id,
            status="failed",
            errors=[f"Mapping execution failed: {e}"],
            source_record=row,
            target_record={},
            mapping_details={
                "delivery_action": "quarantined",
                "error_category": "transform_execution",
                "source_system": dataset_name,
                "source_id": source_id,
                "target_system": "Medplum (FHIR R4)",
                "target_resource": mapping.target_resource,
            },
        )

    if mapping_errs:
        recon_err = generate_dynamic_reconciliation(row, resource, source_name=dataset_name, target_name="Medplum", mapping=mapping)
        return RecordResult(
            source_id=source_id,
            status="invalid",
            errors=mapping_errs,
            source_record=row,
            target_record=resource,
            reconciliation_table=recon_err,
            patient_summary=extract_clinical_summary(resource),
            mapping_details={
                "delivery_action": "quarantined",
                "error_category": "transform_syntax",
                "source_system": dataset_name,
                "source_id": source_id,
                "target_system": "Medplum (FHIR R4)",
                "target_resource": mapping.target_resource,
            },
        )

    # Validate against official FHIR R4 schema
    val_errors = validate_fhir(resource)
    if val_errors:
        recon_err = generate_dynamic_reconciliation(row, resource, source_name=dataset_name, target_name="Medplum", mapping=mapping)
        return RecordResult(
            source_id=source_id,
            status="invalid",
            errors=val_errors,
            source_record=row,
            target_record=resource,
            reconciliation_table=recon_err,
            patient_summary=extract_clinical_summary(resource),
            mapping_details={
                "delivery_action": "quarantined",
                "error_category": "schema_validation",
                "source_system": dataset_name,
                "source_id": source_id,
                "target_system": "Medplum (FHIR R4)",
                "target_resource": mapping.target_resource,
            },
        )

    summary = extract_clinical_summary(resource)

    # Ensure identifier exists for idempotent conditional upsert
    identifiers = resource.setdefault("identifier", [])
    has_source_id = any(isinstance(id_obj, dict) and id_obj.get("system") == system for id_obj in identifiers)
    if not has_source_id:
        identifiers.append({"system": system, "value": source_id})

    # Strip client-side transient id or meta
    resource.pop("id", None)
    resource.pop("meta", None)

    details = {
        "source_system": dataset_name,
        "source_id": source_id,
        "target_system": "Medplum (FHIR R4)",
        "target_resource": mapping.target_resource,
        "idempotent_identifier": f"{system}|{source_id}",
        "conditional_query": f"?identifier={system}|{source_id}",
        "mapping_name": mapping.name,
    }

    recon_pre = generate_dynamic_reconciliation(row, resource, source_name=dataset_name, target_name="Medplum", mapping=mapping)

    if dry_run or medplum is None:
        details["delivery_action"] = "validated"
        return RecordResult(
            source_id=source_id,
            status="dry_run",
            patient_summary=summary,
            mapping_details=details,
            reconciliation_table=recon_pre,
            source_record=row,
            target_record=resource,
        )

    try:
        out = medplum.upsert(resource, system, source_id)
        is_created = out.get("_is_created", False)
        details["delivery_action"] = "created" if is_created else "updated"
        recon_post = generate_dynamic_reconciliation(row, out, source_name=dataset_name, target_name="Medplum", mapping=mapping)
        log.info("Uploaded record delivered", extra={"ctx": {"id": out.get("id"), "action": details["delivery_action"]}})
        return RecordResult(
            source_id=source_id,
            status="delivered",
            target_id=out.get("id"),
            patient_summary=summary,
            mapping_details=details,
            reconciliation_table=recon_post,
            source_record=row,
            target_record=out,
        )
    except Exception as e:
        details["delivery_action"] = "failed"
        details["error_category"] = "network_api"
        return RecordResult(
            source_id=source_id,
            status="failed",
            errors=[str(e)],
            patient_summary=summary,
            mapping_details=details,
            reconciliation_table=recon_pre,
            source_record=row,
            target_record=resource,
        )


def _record_upload_telemetry(
    counts: dict[str, int],
    total: int,
    dry_run: bool,
    medplum: MedplumClient | None,
    t_start: float,
    source: str,
) -> None:
    if total <= 0:
        return
    elapsed = max(0.001, time.perf_counter() - t_start)
    telemetry.record_run(
        total=total,
        valid=counts.get("delivered", 0) + counts.get("dry_run", 0),
        invalid=counts.get("invalid", 0) + counts.get("failed", 0),
        delivered=counts.get("delivered", 0),
        dry_run=dry_run or medplum is None,
        duration_sec=elapsed,
        source=source,
    )


def ingest_uploaded_records(
    medplum: MedplumClient | None,
    rows: list[dict],
    mapping: MappingConfig,
    dataset_name: str = "upload",
    dry_run: bool = True,
    pacing_delay_ms: float = 12.0,
) -> dict:
    """Transforms and ingests rows into FHIR resources via an approved mapping,
    delivering directly to Medplum with dynamic reconciliation tracking and adaptive pacing."""
    t_start = time.perf_counter()
    system = f"urn:source:{dataset_name.lower().replace(' ', '-')}"
    results: list[RecordResult] = []
    should_pace = (not dry_run) and (medplum is not None) and (len(rows) > 200) and (pacing_delay_ms > 0)

    for i, row in enumerate(rows):
        res = _process_single_record(i, row, mapping, medplum, dataset_name, dry_run, system)
        results.append(res)
        if should_pace and i < len(rows) - 1:
            time.sleep(pacing_delay_ms / 1000.0)

    counts: dict[str, int] = {}
    created_count = 0
    updated_count = 0
    for r in results:
        counts[r.status] = counts.get(r.status, 0) + 1
        act = (r.mapping_details or {}).get("delivery_action")
        if act == "created":
            created_count += 1
        elif act == "updated":
            updated_count += 1
    counts["created"] = created_count
    counts["updated"] = updated_count

    _record_upload_telemetry(counts, len(results), dry_run, medplum, t_start, f"upload:{dataset_name}")

    return {
        "summary": {"total": len(results), "counts": counts},
        "results": [asdict(r) for r in results],
    }


def stream_uploaded_records(
    medplum: MedplumClient | None,
    rows: list[dict],
    mapping: MappingConfig,
    dataset_name: str = "upload",
    dry_run: bool = True,
    pacing_delay_ms: float = 12.0,
):
    """Yields progress events row-by-row via Server-Sent Events (SSE) with adaptive micro-pacing for large batches."""
    t_start = time.perf_counter()
    system = f"urn:source:{dataset_name.lower().replace(' ', '-')}"
    counts = {"delivered": 0, "dry_run": 0, "invalid": 0, "failed": 0, "created": 0, "updated": 0}
    should_pace = (not dry_run) and (medplum is not None) and (len(rows) > 200) and (pacing_delay_ms > 0)
    processed = 0

    try:
        for i, row in enumerate(rows):
            res = _process_single_record(i, row, mapping, medplum, dataset_name, dry_run, system)
            processed += 1
            counts[res.status] = counts.get(res.status, 0) + 1
            act = (res.mapping_details or {}).get("delivery_action")
            if act == "created":
                counts["created"] = counts.get("created", 0) + 1
            elif act == "updated":
                counts["updated"] = counts.get("updated", 0) + 1

            yield {
                "type": "record",
                "index": i + 1,
                "total": len(rows),
                "result": asdict(res),
                "current_counts": dict(counts),
            }

            if should_pace and i < len(rows) - 1:
                time.sleep(pacing_delay_ms / 1000.0)

        yield {
            "type": "complete",
            "summary": {
                "total": len(rows),
                "counts": dict(counts),
            },
        }
    finally:
        _record_upload_telemetry(counts, processed, dry_run, medplum, t_start, f"stream:{dataset_name}")

