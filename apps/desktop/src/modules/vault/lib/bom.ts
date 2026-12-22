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
  refs: Map<string, BomRef[]>;
  /** Assemblies holding parts that were made inside them and are no file of the vault. */
  virtualParts?: ReadonlyMap<string, number>;
}

/** One referenced file of an assembly. */
export interface BomRef {
  childFileId: string | null;
  childPathHint: string;
  /** How many of it. 0: only suppressed, or only in another configuration, so it is
   *  not in the BOM. Null: not counted when the version was recorded, so at least one.
   *  Absent: this entry is one piece. */
  quantity?: number | null;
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
  /** How many is not known: quantity is the least it can be. */
  atLeast?: true;
  /** Parts made inside it, which are no files, are missing from children. */
  virtualInside?: true;
  massGrams: number | null;
  children: BomNode[];
}

/** One row in the flattened (parts-list) BOM. */
export interface FlatBomRow {
  fileId: string | null;
  name: string;
  /** Total quantity across the entire assembly (qty × parent multiplicity). */
  totalQty: number;
  /** It, or something it stands in, was not counted: totalQty is the least it can be. */
  atLeast?: true;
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
  /** Something was not counted: totalInstances is a lower bound. */
  piecesAtLeast?: true;
  /** The same for totalMass, also when a sub-assembly has parts that are no files. */
  massAtLeast?: true;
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
 * with quantity = the sum of theirs.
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
  const grouped = new Map<string, { childFileId: string | null; childPathHint: string; count: number; unknown: boolean }>();

  for (const ref of childRefs) {
    const key = ref.childFileId != null
      ? `id:${ref.childFileId}`
      : `hint:${ref.childPathHint}`;
    const existing = grouped.get(key);
    const unknown = ref.quantity === null;
    const count = ref.quantity ?? 1;
    if (existing) {
      existing.count += count;
      existing.unknown ||= unknown;
    } else {
      grouped.set(key, {
        childFileId: ref.childFileId,
        childPathHint: ref.childPathHint,
        count,
        unknown,
      });
    }
  }

  const nodes: BomNode[] = [];

  for (const { childFileId, childPathHint, count, unknown } of grouped.values()) {
    if (count === 0) continue;
    const low = unknown ? { atLeast: true as const } : {};
    if (childFileId === null) {
      // Unresolved reference — leaf node with name from path hint. Carry the
      // full hint so flattenBom can group by the SAME key buildBomTree used
      // (two distinct broken refs sharing a basename must stay distinct rows).
      nodes.push({
        fileId: null,
        name: basenameFromHint(childPathHint),
        pathHint: childPathHint,
        quantity: count,
        ...low,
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
      ...low,
      ...(graph.virtualParts?.get(childFileId) ? { virtualInside: true as const } : {}),
      massGrams,
      children,
    });
  }

  return nodes;
}

/** The assembly itself as a node: for assemblyMasses, which needs to know what it holds itself. */
export function bomRoot(rootFileId: string, graph: BomGraph, children: BomNode[] = buildBomTree(rootFileId, graph)): BomNode {
  const f = graph.files?.get(rootFileId);
  return {
    fileId: rootFileId,
    name: f?.name ?? "",
    quantity: 1,
    ...(graph.virtualParts?.get(rootFileId) ? { virtualInside: true as const } : {}),
    massGrams: f?.massGrams ?? null,
    children,
  };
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
  const accum = new Map<string, { name: string; fileId: string | null; totalQty: number; atLeast: boolean; massGrams: number | null; isAssembly: boolean }>();

  function walk(nodes: BomNode[], parentMultiplier: number, parentLow: boolean): void {
    for (const node of nodes) {
      const qty = node.quantity * parentMultiplier;
      const atLeast = parentLow || !!node.atLeast;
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
        existing.atLeast ||= atLeast;
      } else {
        accum.set(key, {
          name: node.name,
          fileId: node.fileId,
          totalQty: qty,
          atLeast,
          massGrams: effectiveMass,
          isAssembly,
        });
      }

      // Recurse into sub-assemblies; pass the multiplied qty downward.
      if (isAssembly) {
        walk(node.children, qty, atLeast);
      }
    }
  }

  walk(tree, 1, false);

  return Array.from(accum.values()).map((r) => ({
    fileId: r.fileId,
    name: r.name,
    totalQty: r.totalQty,
    ...(r.atLeast ? { atLeast: true as const } : {}),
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
  /** How many of something inside is not known, or a part was made inside it: a lower bound too. */
  atLeast?: true;
  /** grams is the assembly's own Mass property, used because its parts are incomplete. */
  own?: boolean;
}

/**
 * The mass of one of every assembly in the tree, rolled up from its parts
 * (quantities included). Where some parts have no mass, or how many there are is not
 * known, and the assembly has a
 * Mass property of its own (SOLIDWORKS computed it at the last save) at least
 * as large as the parts that have one, that is used instead. Pure.
 */
export function assemblyMasses(tree: readonly BomNode[]): Map<string, AssemblyMass> {
  const out = new Map<string, AssemblyMass>();
  /** Returns the grams of one, and the parts inside with no mass. */
  const visit = (n: BomNode): { grams: number; missing: Set<string>; low: boolean } => {
    let grams = 0;
    let low = !!n.virtualInside;
    const missing = new Set<string>();
    for (const c of n.children) {
      low ||= !!c.atLeast;
      if (c.children.length) {
        const sub = visit(c);
        grams += sub.grams * c.quantity;
        low ||= sub.low;
        for (const k of sub.missing) missing.add(k);
      } else if (c.massGrams == null) missing.add(c.fileId ?? c.pathHint ?? c.name);
      else grams += c.massGrams * c.quantity;
    }
    // Its own (SOLIDWORKS) mass only when it is no less than the parts known: lower is stale.
    if ((missing.size || low) && n.massGrams != null && n.massGrams > 0 && n.massGrams >= grams) {
      if (n.fileId) out.set(n.fileId, { grams: n.massGrams, missing: 0, own: true });
      return { grams: n.massGrams, missing: new Set(), low: false };
    }
    if (n.fileId) out.set(n.fileId, { grams, missing: missing.size, ...(low ? { atLeast: true as const } : {}) });
    return { grams, missing, low };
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

const holdsVirtual = (nodes: readonly BomNode[]): boolean => nodes.some((n) => n.virtualInside || holdsVirtual(n.children));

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
    ...(flat.some((r) => r.atLeast) ? { piecesAtLeast: true as const, massAtLeast: true as const } : holdsVirtual(tree) ? { massAtLeast: true as const } : {}),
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
    const least = r.atLeast ? ">=" : "";
    const asm = withAsm && r.isAssembly && r.fileId ? more.assemblyMass!.get(r.fileId) : undefined;
    const cells = [
      csvCell(r.name),
      `${least}${r.totalQty}`,
      ...(withVersion ? [v?.version != null ? String(v.version) : "", csvCell(v?.revision ?? "")] : []),
      r.massGrams != null ? String(r.massGrams) : "",
      r.extMassGrams != null ? `${least}${r.extMassGrams}` : "",
      ...(withAsm ? [asm && (asm.grams > 0 || !asm.missing) ? csvCell(`${asm.missing || asm.atLeast ? ">=" : ""}${asm.grams}`) : ""] : []),
    ];
    return cells.join(",");
  });

  return [header, ...dataLines].join("\n");
}
