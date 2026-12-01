import json
import re
from datetime import datetime, timezone
from pathlib import Path

from .models import MappingConfig

MAPPINGS_DIR = Path("mappings")


def sanitize_mapping_filename(name: str) -> str:
    """Convert a contract name into a safe lowercase snake_case filename stem."""
    slug = re.sub(r"[^a-z0-9_]+", "_", name.strip().lower().replace("-", "_").replace(" ", "_"))
    return slug.strip("_") or "mapping"


def _unique_mapping_path(base_stem: str) -> tuple[str, str]:
    """Return a non-colliding (contract_name, filename) pair in MAPPINGS_DIR."""
    candidate_stem = base_stem
    counter = 2
    while (MAPPINGS_DIR / f"{candidate_stem}.json").exists():
        candidate_stem = f"{base_stem}_{counter}"
        counter += 1
    return candidate_stem, f"{candidate_stem}.json"


def list_mappings() -> list[dict]:
    """Lists all mapping templates saved in the mappings/ directory, newest first."""
    MAPPINGS_DIR.mkdir(exist_ok=True)
    mappings = []
    for f in MAPPINGS_DIR.glob("*.json"):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            cfg = MappingConfig.model_validate(data)
            updated_at = datetime.fromtimestamp(f.stat().st_mtime, tz=timezone.utc).isoformat()
            mappings.append({
                "filename": f.name,
                "name": cfg.name,
                "version": cfg.version,
                "target_resource": cfg.target_resource,
                "status": cfg.status,
                "rule_count": len(cfg.rules),
                "rules": [r.model_dump() for r in cfg.rules],
                "constants": cfg.constants,
                "metadata": cfg.metadata,
                "updated_at": updated_at,
            })
        except Exception:
            continue
    mappings.sort(key=lambda m: m.get("updated_at", ""), reverse=True)
    return mappings


def load_mapping(filename: str) -> MappingConfig | None:
    """Loads a specific mapping configuration from mappings/."""
    if not filename.endswith(".json"):
        filename += ".json"
    p = MAPPINGS_DIR / filename
    if not p.exists():
        return None
    data = json.loads(p.read_text(encoding="utf-8"))
    return MappingConfig.model_validate(data)


def save_mapping(cfg: MappingConfig, filename: str | None = None, create_new: bool = False) -> str:
    """Saves or updates a mapping configuration into mappings/.

    When ``create_new=True``, generates a non-colliding filename (appending ``_2``, ``_3``, …
    if needed) and updates ``cfg.name`` to match so existing contracts are never overwritten.
    """
    MAPPINGS_DIR.mkdir(exist_ok=True)
    if not filename:
        stem = sanitize_mapping_filename(cfg.name)
        if create_new:
            unique_name, filename = _unique_mapping_path(stem)
            cfg.name = unique_name
        else:
            filename = f"{stem}.json"
    else:
        if not filename.endswith(".json"):
            filename += ".json"
        if create_new and (MAPPINGS_DIR / filename).exists():
            stem = sanitize_mapping_filename(filename[:-5])
            unique_name, filename = _unique_mapping_path(stem)
            cfg.name = unique_name
    p = MAPPINGS_DIR / filename
    p.write_text(json.dumps(cfg.model_dump(), indent=2), encoding="utf-8")
    return filename

