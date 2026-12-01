import re

from app.mapping.engine import _sanitize_extensions, apply_mapping, sanitize_uri_segment
from app.mapping.models import MappingConfig
from app.upload_pipeline import ingest_uploaded_records

URI_RE = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:\S+$")


def test_sanitize_uri_segment_handles_spaces_and_special_chars():
    assert sanitize_uri_segment("Primary Metric / Code") == "Primary-Metric-Code"
    assert sanitize_uri_segment("Copay ($)") == "Copay"
    assert sanitize_uri_segment("   ") == "field"


def test_apply_mapping_sanitizes_extension_and_identifier_uris():
    cfg = MappingConfig(
        name="audit_csv",
        target_resource="Patient",
        status="approved",
        rules=[
            {"source": "Member ID", "target": "identifier[0].value"},
            {"source": "Primary Metric / Code", "target": "extension[0].valueString"},
            {"source": "Delivery Action", "target": "extension[1].valueString"},
            {"source": "Copay ($)", "target": "extension[2].valueDecimal"},
        ],
    )
    row = {
        "Member ID": "M-100",
        "Primary Metric / Code": "male",
        "Delivery Action": "created",
        "Copay ($)": "25.50",
    }

    res, errors = apply_mapping(cfg, row)
    assert errors == []

    for ident in res.get("identifier", []):
        assert URI_RE.match(ident["system"]), f"Invalid identifier system URI: {ident['system']}"

    exts = res.get("extension", [])
    assert len(exts) == 3
    assert exts[0]["url"] == "urn:source:extension:Primary-Metric-Code"
    assert exts[1]["url"] == "urn:source:extension:Delivery-Action"
    assert exts[2]["url"] == "urn:source:extension:Copay"
    for ext in exts:
        assert URI_RE.match(ext["url"]), f"Invalid extension URI: {ext['url']}"


def test_sanitize_extensions_repairs_preexisting_invalid_urls():
    node = {
        "resourceType": "Patient",
        "extension": [
            {"url": "urn:source:extension:Primary Metric / Code", "valueString": "male"},
            {"url": "bad url with spaces", "valueString": "ok"},
        ],
    }
    cleaned = _sanitize_extensions(node)
    for ext in cleaned["extension"]:
        assert URI_RE.match(ext["url"]), f"Invalid extension URI after sanitize: {ext['url']}"


def test_upload_pipeline_reconciliation_preserves_sanitized_extensions():
    cfg = MappingConfig(
        name="audit_upload",
        target_resource="Patient",
        status="approved",
        rules=[
            {"source": "Source ID", "target": "identifier[0].value"},
            {"source": "Primary Metric / Code", "target": "extension[2].valueString"},
        ],
    )
    out = ingest_uploaded_records(
        None,
        [{"Source ID": "row-3", "Primary Metric / Code": "male"}],
        cfg,
        dataset_name="Audit (2026) / v1",
        dry_run=True,
    )
    assert out["summary"]["counts"].get("dry_run") == 1
    rec = out["results"][0]
    assert URI_RE.match(rec["target_record"]["extension"][0]["url"])
    assert URI_RE.match(rec["mapping_details"]["idempotent_identifier"].split("|", 1)[0])
    recon_row = next(r for r in rec["reconciliation_table"] if r["field"] == "Primary Metric / Code")
    assert recon_row["status"] == "preserved"
    assert recon_row["target_display"] == "male"


def test_reconciliation_tracks_compacted_contact_and_extension_indices_dynamically():
    cfg = MappingConfig(
        name="compacted_arrays",
        target_resource="Patient",
        status="approved",
        rules=[
            {"source": "memid", "target": "identifier[0].value"},
            {"source": "guardian", "target": "contact[0].name.text"},
            {"source": "headofhouse", "target": "contact[1].name.text"},
            {"source": "deathdate", "target": "extension[5].valueString"},
            {"source": "marital", "target": "extension[6].valueString"},
        ],
    )
    row = {
        "memid": "MEM000000000012",
        "guardian": "",
        "headofhouse": "MEM000000000004",
        "deathdate": "",
        "marital": "W",
    }
    out = ingest_uploaded_records(None, [row], cfg, dataset_name="member_test", dry_run=True)
    recon = {r["field"]: r for r in out["results"][0]["reconciliation_table"]}

    assert recon["guardian"]["status"] == "empty"
    assert recon["guardian"]["target_display"] == "—"
    assert recon["headofhouse"]["status"] == "preserved"
    assert recon["headofhouse"]["target_display"] == "MEM000000000004"

    assert recon["deathdate"]["status"] == "empty"
    assert recon["deathdate"]["target_display"] == "—"
    assert recon["marital"]["status"] == "preserved"
    assert recon["marital"]["target_display"] == "W"


def test_apply_mapping_parses_full_month_name_dates():
    cfg = MappingConfig(
        name="full_month_dates",
        target_resource="Patient",
        status="approved",
        rules=[
            {"source": "memid", "target": "identifier[0].value"},
            {"source": "dob", "target": "birthDate", "transform": "date"},
        ],
    )
    res, errors = apply_mapping(cfg, {"memid": "M1", "dob": "08-April-1990"})
    assert errors == []
    assert res["birthDate"] == "1990-04-08"

    res2, errors2 = apply_mapping(cfg, {"memid": "M2", "dob": "DOB: 1992-02-28"})
    assert errors2 == []
    assert res2["birthDate"] == "1992-02-28"
