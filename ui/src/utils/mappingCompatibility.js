/**
 * Helpers for naming, comparing, and ranking saved FHIR mapping contracts
 * against an uploaded batch's column headers.
 */

export function slugifyContractName(raw = "") {
  return (
    String(raw)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "") || "mapping"
  );
}

/**
 * Generates a distinct contract name derived from the dataset/table tag and
 * target FHIR resource, appending _2, _3, ... if an existing contract already
 * uses that name or filename stem.
 */
export function generateUniqueContractName(
  datasetName = "",
  targetResource = "Patient",
  existingMappings = []
) {
  const dsSlug = slugifyContractName(datasetName || "dataset");
  const resSlug = slugifyContractName(targetResource || "Patient");
  const base = dsSlug.endsWith(`_${resSlug}`) || dsSlug === resSlug ? dsSlug : `${dsSlug}_${resSlug}`;

  const taken = new Set(
    (existingMappings || []).flatMap((m) => {
      const names = [];
      if (m?.name) names.push(slugifyContractName(m.name));
      if (m?.filename) names.push(slugifyContractName(String(m.filename).replace(/\.json$/i, "")));
      return names;
    })
  );

  if (!taken.has(base)) return base;
  let counter = 2;
  while (taken.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

export function getSavedContractKey(contract) {
  if (!contract) return "";
  return contract.filename || `${slugifyContractName(contract.name || "mapping")}.json`;
}

/**
 * Computes column overlap between a saved contract's rules and the active batch headers.
 */
export function computeContractCompatibility(contract, batchHeaders = []) {
  const headers = Array.isArray(batchHeaders) ? batchHeaders : [];
  const ruleSources = Array.from(
    new Set((contract?.rules || []).map((r) => r?.source).filter(Boolean))
  );
  const headerSet = new Set(headers);
  const sourceSet = new Set(ruleSources);

  const matchedColumns = headers.filter((h) => sourceSet.has(h));
  const newColumns = headers.filter((h) => !sourceSet.has(h));
  const missingSources = ruleSources.filter((s) => !headerSet.has(s));

  const matchedCount = matchedColumns.length;
  const totalBatchCols = headers.length;
  const matchPct = totalBatchCols > 0 ? Math.round((matchedCount / totalBatchCols) * 100) : 0;
  const isExactMatch = totalBatchCols > 0 && matchedCount === totalBatchCols && missingSources.length === 0;

  return {
    matchedColumns,
    newColumns,
    missingSources,
    matchedCount,
    totalBatchCols,
    matchPct,
    isExactMatch,
  };
}

/**
 * Ranks saved contracts for a given batch by target resource match, header overlap,
 * exact match status, and recency.
 */
export function rankSavedContracts(savedMappings = [], batchHeaders = [], targetResource = "") {
  const targetLower = String(targetResource || "").toLowerCase();
  return [...(savedMappings || [])]
    .map((contract) => ({
      ...contract,
      _key: getSavedContractKey(contract),
      compatibility: computeContractCompatibility(contract, batchHeaders),
    }))
    .sort((a, b) => {
      const aRes = String(a.target_resource || "").toLowerCase() === targetLower ? 1 : 0;
      const bRes = String(b.target_resource || "").toLowerCase() === targetLower ? 1 : 0;
      if (aRes !== bRes) return bRes - aRes;

      const aExact = a.compatibility.isExactMatch ? 1 : 0;
      const bExact = b.compatibility.isExactMatch ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;

      if (a.compatibility.matchedCount !== b.compatibility.matchedCount) {
        return b.compatibility.matchedCount - a.compatibility.matchedCount;
      }

      return String(b.updated_at || "").localeCompare(String(a.updated_at || ""));
    });
}
