const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const PROTECTED_UNIQUE_FIELDS = new Set([
  "memid",
  "id",
  "patient_id",
  "mrn",
  "ssn",
  "identifier",
]);

export function isProtectedUniqueField(colName) {
  if (!colName) return false;
  return PROTECTED_UNIQUE_FIELDS.has(String(colName).trim().toLowerCase());
}

function expandTwoDigitYear(yy) {
  const num = parseInt(yy, 10);
  if (Number.isNaN(num)) return null;
  return num >= 30 ? 1900 + num : 2000 + num;
}

function formatIsoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1800 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Infer DMY vs MDY preference when the user manually fixed an ambiguous numeric date
 * (e.g. 05/06/1985 -> 1985-06-05 implies DMY; 1985-05-06 implies MDY).
 */
export function inferDateOrderPreference(rawVal, fixedIsoVal) {
  if (!rawVal || !fixedIsoVal) return null;
  const iso = String(fixedIsoVal).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const raw = String(rawVal).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (!iso || !raw) return null;
  const fixedMonth = parseInt(iso[2], 10);
  const fixedDay = parseInt(iso[3], 10);
  const p1 = parseInt(raw[1], 10);
  const p2 = parseInt(raw[2], 10);
  if (p1 === fixedDay && p2 === fixedMonth && p1 !== p2) return "DMY";
  if (p1 === fixedMonth && p2 === fixedDay && p1 !== p2) return "MDY";
  return null;
}

/**
 * Deterministic multi-format date parser -> FHIR R4 YYYY-MM-DD.
 * Handles ISO, YYYY-DD-MM, YY-DD-MM, DD-MMM-YYYY, DD-MMM-YY, MMM DD YYYY, MM/DD/YYYY, DD/MM/YYYY, etc.
 */
export function normalizeDateToFhir(rawVal, preferredOrder = null) {
  if (rawVal === null || rawVal === undefined) return null;
  const s = String(rawVal)
    .trim()
    .replace(/^(dob|date|birthdate|birth_date)\s*[:=-]\s*/i, "")
    .trim();
  if (!s) return null;

  // 1. YYYY-MM-DD or YYYY-DD-MM (with -, /, or .)
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = parseInt(m[1], 10);
    const p1 = parseInt(m[2], 10);
    const p2 = parseInt(m[3], 10);
    if (p1 > 12 && p2 <= 12) return formatIsoDate(y, p2, p1);
    if (p1 <= 12 && p2 <= 31) return formatIsoDate(y, p1, p2);
    return null;
  }

  // 2. YY-MM-DD or YY-DD-MM (e.g. 85-15-06 or 85-06-15)
  m = s.match(/^(\d{2})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const first = parseInt(m[1], 10);
    const second = parseInt(m[2], 10);
    const third = parseInt(m[3], 10);
    // Disambiguate YY-DD-MM vs DD-MM-YY: if first > 31, it must be YY-first
    if (first > 31) {
      const y = expandTwoDigitYear(first);
      if (second > 12 && third <= 12) return formatIsoDate(y, third, second);
      if (second <= 12 && third <= 31) return formatIsoDate(y, second, third);
    }
  }

  // 3. DD-MMM-YYYY or DD-MMM-YY (e.g. 15-Jun-1985, 15 Jun 85)
  m = s.match(/^(\d{1,2})[-\s/.]+([A-Za-z]+)[-\s/.,]+(\d{2,4})$/);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = MONTH_MAP[m[2].toLowerCase()];
    const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : parseInt(m[3], 10);
    if (month && year) return formatIsoDate(year, month, day);
  }

  // 4. MMM DD, YYYY or MMM-DD-YY (e.g. Jun 15, 1985)
  m = s.match(/^([A-Za-z]+)[-\s/.]+(\d{1,2})[-\s/.,]+(\d{2,4})$/);
  if (m) {
    const month = MONTH_MAP[m[1].toLowerCase()];
    const day = parseInt(m[2], 10);
    const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : parseInt(m[3], 10);
    if (month && year) return formatIsoDate(year, month, day);
  }

  // 5. YYYY-MMM-DD (e.g. 1985-Jun-15)
  m = s.match(/^(\d{4})[-\s/.]+([A-Za-z]+)[-\s/.]+(\d{1,2})$/);
  if (m) {
    const year = parseInt(m[1], 10);
    const month = MONTH_MAP[m[2].toLowerCase()];
    const day = parseInt(m[3], 10);
    if (month) return formatIsoDate(year, month, day);
  }

  // 6. P1/P2/YYYY or P1-P2-YY (e.g. 15/06/1985, 06/15/1985, 15-06-85)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : parseInt(m[3], 10);
    if (p1 > 12 && p2 <= 12) return formatIsoDate(year, p2, p1);
    if (p2 > 12 && p1 <= 12) return formatIsoDate(year, p1, p2);
    if (p1 <= 12 && p2 <= 12) {
      if (preferredOrder === "DMY") return formatIsoDate(year, p2, p1);
      // Default MDY when ambiguous, or DMY if explicit
      return formatIsoDate(year, p1, p2);
    }
  }

  return null;
}

export function normalizeDateTimeToFhir(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  const s = String(rawVal).trim();
  if (!s) return null;

  // Already valid UTC or offset
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    return s;
  }

  // Naive YYYY-MM-DDTHH:MM:SS or YYYY-MM-DD HH:MM:SS
  const dtMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})$/);
  if (dtMatch) {
    if (dtMatch[2] === "00:00:00") return dtMatch[1];
    return `${dtMatch[1]}T${dtMatch[2]}Z`;
  }

  // Fall back to date-only normalization
  return normalizeDateToFhir(s);
}

export function normalizeBooleanToFhir(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  const upper = String(rawVal).trim().toUpperCase();
  if (upper === "Y" || upper === "YES" || upper === "1" || upper === "TRUE" || upper === "T") {
    return "true";
  }
  if (upper === "N" || upper === "NO" || upper === "0" || upper === "FALSE" || upper === "F") {
    return "false";
  }
  return null;
}

export function normalizeGenderToFhir(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  const lower = String(rawVal).trim().toLowerCase();
  if (lower === "m" || lower === "male") return "male";
  if (lower === "f" || lower === "female") return "female";
  if (lower === "o" || lower === "other") return "other";
  if (lower === "u" || lower === "unk" || lower === "unknown") return "unknown";
  return null;
}

/**
 * Join multi-line validation error arrays (e.g. Pydantic's 4-line error blocks)
 * into a single searchable string so field names and messages aren't lost.
 */
export function joinErrorContext(rawErr) {
  if (!rawErr) return "";
  if (Array.isArray(rawErr)) {
    return rawErr.filter(Boolean).map(String).join(" | ");
  }
  return String(rawErr);
}

/**
 * Resolve the most likely source column name across priority passes so generic
 * substrings like "date" (e.g. "lastupdate") never shadow specific columns
 * like "dob" or "deathdate" that appear later in the object key order.
 */
export function resolveSourceColumn(
  rowData = {},
  badVal = "",
  exactNames = [],
  includesTokens = []
) {
  const keys = Object.keys(rowData || {});
  if (keys.length === 0) return null;

  const trimmedBad = badVal !== null && badVal !== undefined ? String(badVal).trim() : "";
  const exactSet = new Set(exactNames.map((n) => n.toLowerCase()));
  const tokenList = includesTokens.map((t) => t.toLowerCase());
  const matchesNameHint = (k) => {
    const lk = k.toLowerCase();
    return exactSet.has(lk) || tokenList.some((tok) => lk.includes(tok));
  };

  // Pass 1: exact value match on a column whose name matches our hints
  if (trimmedBad) {
    const hintedValMatch = keys.find(
      (k) => matchesNameHint(k) && String(rowData[k] ?? "").trim() === trimmedBad
    );
    if (hintedValMatch) return hintedValMatch;
  }

  // Pass 2: exact column name match in priority order
  for (const name of exactNames) {
    const targetLower = name.toLowerCase();
    const match = keys.find((k) => k.toLowerCase() === targetLower);
    if (match) return match;
  }

  // Pass 3: substring token match in priority order (e.g. "birth" before "date")
  for (const tok of tokenList) {
    const match = keys.find((k) => k.toLowerCase().includes(tok));
    if (match) return match;
  }

  // Pass 4: fallback to any column containing the exact bad value
  if (trimmedBad) {
    const anyValMatch = keys.find((k) => String(rowData[k] ?? "").trim() === trimmedBad);
    if (anyValMatch) return anyValMatch;
  }

  return null;
}

/**
 * Compute a column-level issue signature so all records failing on the same
 * (category, col) group together regardless of differing raw invalid values.
 */
export function getIssueSignature(rawErr, rowData = {}) {
  const str = joinErrorContext(rawErr);

  // 1. Missing required source field
  if (str.includes("missing required source field") || str.includes("missing required field")) {
    const match = str.match(/'([^']+)'/);
    const col = match ? match[1] : "memid";
    return {
      category: "missing_field",
      col,
      field: col,
      badValue: "",
      signatureKey: `missing_field::${col.toLowerCase()}`,
    };
  }

  // 2. Dictionary mapping lookup error ('col' -> 'target' (map): no mapping for value 'X')
  if (str.includes("no mapping for value")) {
    const matchVal = str.match(/no mapping for value '([^']*)'/);
    const badVal = matchVal ? matchVal[1] : "";
    const colMatch = str.match(/'([^']+)'\s*->/);
    const col = colMatch ? colMatch[1] : "issubscriber";
    const targetMatch = str.match(/->\s*'([^']+)'/);
    const targetPath = targetMatch ? targetMatch[1] : "";
    const targetField = targetPath.split(".").pop() || "";
    const lowerCol = col.toLowerCase();

    if (targetField === "gender" || lowerCol === "sex" || lowerCol === "gender") {
      return {
        category: "enum_code",
        col,
        field: "gender",
        badValue: badVal,
        signatureKey: `enum_code::${lowerCol}`,
      };
    }

    if (targetField === "active" || lowerCol === "status" || lowerCol === "active") {
      return {
        category: "status_map",
        col,
        field: "active",
        badValue: badVal,
        signatureKey: `status_map::${lowerCol}`,
      };
    }

    return {
      category: "boolean_map",
      col,
      field: col,
      badValue: badVal,
      signatureKey: `boolean_map::${lowerCol}`,
    };
  }

  // 3. Date format error (birthDate or Date regex)
  if (str.includes("birthDate") || (str.includes("Date value") && str.includes("regex"))) {
    const valMatch = str.match(/input_value='([^']+)'/);
    const badVal = valMatch ? valMatch[1] : "";
    const col =
      resolveSourceColumn(
        rowData,
        badVal,
        ["dob", "birthdate", "birth_date"],
        ["birth", "dob", "date"]
      ) || "dob";
    return {
      category: "date_format",
      col,
      field: "birthDate",
      badValue: badVal,
      signatureKey: `date_format::${col.toLowerCase()}`,
    };
  }

  // 4. DateTime missing timezone
  if (str.includes("deceasedDateTime") || str.includes("DateTime value")) {
    const valMatch = str.match(/input_value='([^']+)'/);
    const badVal = valMatch ? valMatch[1] : "";
    const col =
      resolveSourceColumn(
        rowData,
        badVal,
        ["deathdate", "death_date", "deceaseddatetime"],
        ["death", "deceased", "date"]
      ) || "deathdate";
    return {
      category: "datetime_tz",
      col,
      field: "deceasedDateTime",
      badValue: badVal,
      signatureKey: `datetime_tz::${col.toLowerCase()}`,
    };
  }

  // 5. Enum / required code check (e.g. Patient.gender: 'M' not in ['female', 'male', 'other', 'unknown'])
  if (str.includes("not in [")) {
    const fieldMatch = str.match(/^([^:]+):/);
    const fhirPath = fieldMatch ? fieldMatch[1].trim() : "gender";
    const fhirField = fhirPath.split(".").pop();
    const valMatch = str.match(/:\s*'([^']*)'\s+not in/);
    const badVal = valMatch ? valMatch[1] : "";
    const exactCandidates =
      fhirField === "gender" ? ["gender", "sex"] : [fhirField.toLowerCase()];
    const col =
      resolveSourceColumn(rowData, badVal, exactCandidates, exactCandidates) ||
      fhirField;
    return {
      category: "enum_code",
      col,
      field: fhirField,
      badValue: badVal,
      signatureKey: `enum_code::${col.toLowerCase()}`,
    };
  }

  // 6. Choice type collision
  if (str.includes("Any of one field value is expected from this list")) {
    return {
      category: "choice_collision",
      col: "multiplebirth",
      field: "multipleBirth",
      badValue: "",
      signatureKey: "choice_collision::multiplebirth",
    };
  }

  // 7. General fallback — strip record-specific input_value so same column/rule error groups together
  const normalizedMsg = str
    .replace(/https:\/\/errors\.pydantic\.dev[^\s]*/g, "")
    .replace(/input_value='[^']*'/g, "input_value=*")
    .trim();
  const matchedCol = Object.keys(rowData).find((k) =>
    normalizedMsg.toLowerCase().includes(k.toLowerCase())
  );
  return {
    category: "general",
    col: matchedCol || null,
    field: matchedCol || "general",
    badValue: "",
    signatureKey: `general::${matchedCol ? matchedCol.toLowerCase() : normalizedMsg.slice(0, 80)}`,
  };
}

/**
 * Find indices of all other invalid records in report.results that share the same
 * (category, col) signatureKey.
 */
export function findMatchingInvalidIndices(results = [], sourceErrors = [], sourceRowData = {}, excludeIndex = -1) {
  if (!sourceErrors || sourceErrors.length === 0) return [];
  const targetSig = getIssueSignature(sourceErrors, sourceRowData);
  const matches = [];
  results.forEach((res, idx) => {
    if (idx === excludeIndex || res?.status !== "invalid") return;
    const errs = res.errors || [];
    const rowData = res.source_record || {};
    const joinedMatch = getIssueSignature(errs, rowData).signatureKey === targetSig.signatureKey;
    const lineMatch = errs.some((e) => getIssueSignature(e, rowData).signatureKey === targetSig.signatureKey);
    if (joinedMatch || lineMatch) {
      matches.push(idx);
    }
  });
  return matches;
}

/**
 * Apply deterministic column-level remediation to a single sibling row.
 * Returns { updatedRow, changed }.
 */
export function applyBulkRemediationToRow(
  rowData,
  targetSig,
  editedCol,
  editedValue,
  preferredDateOrder = null
) {
  const col = editedCol || targetSig?.col;
  if (!col || !rowData) return { updatedRow: rowData, changed: false };

  const currentVal = rowData[col];
  let nextVal = null;

  switch (targetSig?.category) {
    case "date_format":
      nextVal = normalizeDateToFhir(currentVal, preferredDateOrder);
      break;
    case "datetime_tz":
      nextVal = normalizeDateTimeToFhir(currentVal);
      break;
    case "boolean_map":
      nextVal = normalizeBooleanToFhir(currentVal);
      if (nextVal === null && editedValue !== undefined && editedValue !== "") {
        nextVal = editedValue;
      }
      break;
    case "status_map": {
      const upperStatus = String(currentVal ?? "").trim().toUpperCase();
      if (["A", "ACTIVE", "1", "Y", "YES", "TRUE", "T"].includes(upperStatus)) {
        nextVal = "true";
      } else if (["I", "INACTIVE", "IN-ACTIVE", "0", "N", "NO", "FALSE", "F", "TERM"].includes(upperStatus)) {
        nextVal = "false";
      } else if (editedValue !== undefined && editedValue !== "" && !isProtectedUniqueField(col)) {
        nextVal = editedValue;
      }
      break;
    }
    case "enum_code":
      if (targetSig.field === "gender") {
        nextVal = normalizeGenderToFhir(currentVal);
      }
      if (nextVal === null && editedValue !== undefined && !isProtectedUniqueField(col)) {
        nextVal = editedValue;
      }
      break;
    default: {
      // Never blindly overwrite date columns or unmatched general errors across distinct records
      const lowerCol = col.toLowerCase();
      const isDateLikeCol = lowerCol === "dob" || lowerCol.includes("date");
      if (isDateLikeCol) {
        nextVal = normalizeDateToFhir(currentVal, preferredDateOrder);
      } else if (targetSig?.col && !isProtectedUniqueField(col) && editedValue !== undefined) {
        nextVal = editedValue;
      }
      break;
    }
  }

  if (nextVal === null || nextVal === undefined || nextVal === currentVal) {
    return { updatedRow: rowData, changed: false };
  }

  return {
    updatedRow: { ...rowData, [col]: nextVal },
    changed: true,
  };
}
