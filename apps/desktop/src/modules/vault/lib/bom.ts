// Pure BOM (Bill of Materials) builder for SolidWorks assemblies.
// No React, no Supabase — graph in, BOM out — fully unit-testable.
// See __tests__/bom.test.ts.

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Input graph. One entry per file (id → metadata) + one entry per version's
 *  child refs. Built by useVaultBom from live Supabase data. */
export interface BomGraph {
  /** Map of fileId → { name, massGrams } for every file in the vault. */
  files: Map<string, { name: string; massGrams: number | null }>;
  /** Map of fileId → list of direct children.
   *  childFileId is null when the ref is unresolved (file deleted or not in vault). */
  refs: Map<string, { childFileId: string | null; childPathHint: string }[]>;
}

/** One node in the indented BOM tree. */
export interface BomNode {
  /** null for unresolved (broken) references. */
  fileId: string | null;
  name: string;
  /** For unresolved refs only: the full child path hint that this node was
   *  grouped by in buildBomTree. Distinct broken refs that share a basename
   *  (e.g. two different folders each missing a `Bracket.SLDPRT`) carry
   *  distinct hints, so flattenBom can keep them as separate rows instead of
   *  merging them by basename. Undefined for resolved (fileId !== null) nodes. */
  pathHint?: string;
  /** How many times this exact file appears under this parent. */
  quantity: number;
  massGrams: number | null;
  children: BomNode[];
}

/** One row in the flattened (parts-list) BOM. */
export interface FlatBomRow {
  fileId: string | null;
  name: string;
  /** Total quantity across the entire assembly (qty × parent multiplicity). */
  totalQty: number;
  massGrams: number | null;
  /** totalQty × massGrams, or null when massGrams is null. */
  extMassGrams: number | null;
  /** A sub-assembly: its parts are listed too, so it carries no mass of its own here. */
  isAssembly?: boolean;
}

/** Summary totals for a BOM. */
export interface BomTotals {
  /** Sum of (qty × unit mass) for all parts with known mass, in grams. */
  totalMass: number;
  /** Count of distinct part identities (fileId or path hint). */
  distinctParts: number;
  /** Sum of all quantities (total instances across the assembly). */
  totalInstances: number;
  /** Count of distinct parts whose mass is unknown/null. */
  missingMassCount: number;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Extract the last path segment as a file name from a path hint. */
function basenameFromHint(hint: string): string {
  const cleaned = hint.replace(/`$/, ""); // strip accidental trailing backtick
  const i = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  return i >= 0 ? cleaned.slice(i + 1) : cleaned;
}

/** CSV-quote a single cell value if it contains commas, quotes, or newlines.
 *
 * Formula injection guard: any value beginning with = + - @ (characters that
 * spreadsheet apps treat as formula initiators) is prefixed with a single quote
 * so the cell is interpreted as literal text rather than a formula.
 */
function csvCell(s: string): string {
  // Neutralize formula-injection triggers before any quoting.
  const needsNeutralize = /^[=+\-@\t\r]/.test(s);
  const neutralized = needsNeutralize ? `'${s}` : s;
  if (/[",\n\r]/.test(neutralized)) return `"${neutralized.replace(/"/g, '""')}"`;
  return neutralized;
}

// ---------------------------------------------------------------------------
// buildBomTree
// ---------------------------------------------------------------------------

/**
 * Recursively build a BOM tree from rootFileId.
 *
 * Cycle guard: tracks the ancestor chain (by fileId) for this recursion path.
 * When a child fileId is already in the ancestor set, the recursion stops and
 * no children are emitted for that node (it appears as a leaf).
 *
 * Duplicate children under the same parent are collapsed into a single BomNode
 * with quantity = number of occurrences.
 */
export function buildBomTree(
  rootFileId: string,
  graph: BomGraph,
): BomNode[] {
  return _buildChildren(rootFileId, graph, new Set([rootFileId]));
}

function _buildChildren(
  parentFileId: string,
  graph: BomGraph,
  ancestors: Set<string>,
): BomNode[] {
  const childRefs = graph.refs.get(parentFileId) ?? [];

  // Group child refs by childFileId (resolved) or childPathHint (unresolved).
  // Key: `id:<fileId>` for resolved refs, `hint:<pathHint>` for unresolved.
  const grouped = new Map<string, { childFileId: string | null; childPathHint: string; count: number }>();

  for (const ref of childRefs) {
    const key = ref.childFileId != null
      ? `id:${ref.childFileId}`
      : `hint:${ref.childPathHint}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(key, {
        childFileId: ref.childFileId,
        childPathHint: ref.childPathHint,
        count: 1,
      });
    }
  }

  const nodes: BomNode[] = [];

  for (const { childFileId, childPathHint, count } of grouped.values()) {
    if (childFileId === null) {
      // Unresolved reference — leaf node with name from path hint. Carry the
      // full hint so flattenBom can group by the SAME key buildBomTree used
      // (two distinct broken refs sharing a basename must stay distinct rows).
      nodes.push({
        fileId: null,
        name: basenameFromHint(childPathHint),
        pathHint: childPathHint,
        quantity: count,
        massGrams: null,
        children: [],
      });
      continue;
    }

    const fileMeta = graph.files.get(childFileId);
    const name = fileMeta?.name ?? basenameFromHint(childPathHint);
    const massGrams = fileMeta?.massGrams ?? null;

    // Cycle guard: if this file is already an ancestor in the current path,
    // skip (drop) it entirely to prevent infinite recursion.
    if (ancestors.has(childFileId)) {
      continue;
    }

    const children = _buildChildren(
      childFileId,
      graph,
      new Set([...ancestors, childFileId]),
    );

    nodes.push({
      fileId: childFileId,
      name,
      quantity: count,
      massGrams,
      children,
    });
  }

  return nodes;
}

// ---------------------------------------------------------------------------
// flattenBom
// ---------------------------------------------------------------------------

/**
 * Flatten the BOM tree into one row per distinct part (fileId, or path hint
 * for unresolved refs), rolling up total quantity across all parent paths.
 *
 * The walk is depth-first; parent multiplicity is propagated down so that
 * a sub-assembly used 2× contributes 2× its children's quantities.
 */
export function flattenBom(tree: BomNode[]): FlatBomRow[] {
  // Key: same as in buildBomTree — `id:<fileId>` for resolved refs and
  // `hint:<pathHint>` for unresolved ones. Keying unresolved rows by the full
  // path hint (not the basename) keeps two distinct broken refs that happen to
  // share a basename as separate rows, matching the tree grouping.
  const accum = new Map<string, { name: string; fileId: string | null; totalQty: number; massGrams: number | null; isAssembly: boolean }>();

  function walk(nodes: BomNode[], parentMultiplier: number): void {
    for (const node of nodes) {
      const qty = node.quantity * parentMultiplier;
      const key = node.fileId != null
        ? `id:${node.fileId}`
        : `hint:${node.pathHint ?? node.name}`;
      const isAssembly = node.children.length > 0;

      // Assembly nodes are included in the flat list (for display/qty) but their
      // own massGrams is suppressed. SolidWorks stores a computed rollup mass on
      // assembly versions; counting it here alongside the children's masses would
      // double-count every gram already contributed by the leaf parts below.
      const effectiveMass = isAssembly ? null : node.massGrams;

      const existing = accum.get(key);
      if (existing) {
        existing.totalQty += qty;
      } else {
        accum.set(key, {
          name: node.name,
          fileId: node.fileId,
          totalQty: qty,
          massGrams: effectiveMass,
          isAssembly,
        });
      }

      // Recurse into sub-assemblies; pass the multiplied qty downward.
      if (isAssembly) {
        walk(node.children, qty);
      }
    }
  }

  walk(tree, 1);

  return Array.from(accum.values()).map((r) => ({
    fileId: r.fileId,
    name: r.name,
    totalQty: r.totalQty,
    massGrams: r.massGrams,
    extMassGrams: r.massGrams != null ? r.totalQty * r.massGrams : null,
    ...(r.isAssembly ? { isAssembly: true } : {}),
  }));
}

// ---------------------------------------------------------------------------
// bomTotals
// ---------------------------------------------------------------------------

/** Mass of one of an assembly, from what it contains. */
export interface AssemblyMass {
  grams: number;
  /** Parts inside (counted once each) with no mass: then grams is a lower bound. */
  missing: number;
  /** grams is the assembly's own Mass property, used because its parts are incomplete. */
  own?: boolean;
}

/**
 * The mass of one of every assembly in the tree, rolled up from its parts
 * (quantities included). Where some parts have no mass and the assembly has a
 * Mass property of its own (SOLIDWORKS computed it at the last save) at least
 * as large as the parts that have one, that is used instead. Pure.
 */
export function assemblyMasses(tree: readonly BomNode[]): Map<string, AssemblyMass> {
  const out = new Map<string, AssemblyMass>();
  /** Returns the grams of one, and the parts inside with no mass. */
  const visit = (n: BomNode): { grams: number; missing: Set<string> } => {
    let grams = 0;
    const missing = new Set<string>();
    for (const c of n.children) {
      if (c.children.length) {
        const sub = visit(c);
        grams += sub.grams * c.quantity;
        for (const k of sub.missing) missing.add(k);
      } else if (c.massGrams == null) missing.add(c.fileId ?? c.pathHint ?? c.name);
      else grams += c.massGrams * c.quantity;
    }
    // Its own (SOLIDWORKS) mass only when it is no less than the parts known: lower is stale.
    if (missing.size && n.massGrams != null && n.massGrams > 0 && n.massGrams >= grams) {
      if (n.fileId) out.set(n.fileId, { grams: n.massGrams, missing: 0, own: true });
      return { grams: n.massGrams, missing: new Set() };
    }
    if (n.fileId) out.set(n.fileId, { grams, missing: missing.size });
    return { grams, missing };
  };
  for (const n of tree) if (n.children.length) visit(n);
  return out;
}

/** Extra columns for bomToCsv. */
export interface BomCsvExtras {
  /** Version number and revision of a file in the vault. */
  versionOf?: (fileId: string) => { version: number | null; revision: string | null } | null;
  /** From assemblyMasses: the mass written for a sub-assembly row. */
  assemblyMass?: ReadonlyMap<string, AssemblyMass>;
}

/**
 * Compute summary statistics from a flattened BOM.
 */
export function bomTotals(tree: BomNode[]): BomTotals {
  const flat = flattenBom(tree);
  let totalMass = 0;
  let missingMassCount = 0;
  let totalInstances = 0;

  for (const row of flat) {
    totalInstances += row.totalQty;
    if (row.isAssembly) continue; // its parts carry its mass
    if (row.massGrams == null) {
      missingMassCount += 1;
    } else {
      totalMass += row.totalQty * row.massGrams;
    }
  }

  return {
    totalMass,
    distinctParts: flat.length,
    totalInstances,
    missingMassCount,
  };
}

// ---------------------------------------------------------------------------
// bomToCsv
// ---------------------------------------------------------------------------

/**
 * Convert a flattened BOM to a CSV string.
 * Columns: Name, Qty, Unit Mass (g), Ext Mass (g)
 */
export function bomToCsv(rows: FlatBomRow[], more: BomCsvExtras = {}): string {
  const withVersion = !!more.versionOf;
  const withAsm = !!more.assemblyMass;
  const header = ["Name", "Qty", ...(withVersion ? ["Version", "Revision"] : []), "Unit Mass (g)", "Ext Mass (g)", ...(withAsm ? ["Sub-assembly Mass Each (g)"] : [])]
    .map(csvCell)
    .join(",");

  const dataLines = rows.map((r) => {
    const v = withVersion && r.fileId ? more.versionOf!(r.fileId) : null;
    // A sub-assembly's parts are rows too: its mass has a column of its own,
    // so Ext Mass still adds up to the whole. ">=" marks a lower bound.
    const asm = withAsm && r.isAssembly && r.fileId ? more.assemblyMass!.get(r.fileId) : undefined;
    const cells = [
      csvCell(r.name),
      String(r.totalQty),
      ...(withVersion ? [v?.version != null ? String(v.version) : "", csvCell(v?.revision ?? "")] : []),
      r.massGrams != null ? String(r.massGrams) : "",
      r.extMassGrams != null ? String(r.extMassGrams) : "",
      ...(withAsm ? [asm && (asm.grams > 0 || !asm.missing) ? csvCell(`${asm.missing ? ">=" : ""}${asm.grams}`) : ""] : []),
    ];
    return cells.join(",");
  });

  return [header, ...dataLines].join("\n");
}
