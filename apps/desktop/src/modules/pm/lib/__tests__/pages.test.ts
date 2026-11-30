import { describe, expect, it } from "vitest";
import * as data from "../data";

/** A server that answers at most 1000 rows, like the hosted one. */
function server(rows: Record<string, unknown[]>) {
  const asked: Record<string, number> = {};
  const from = (t: string) => {
    const q: any = { lo: 0, hi: 999 };
    for (const k of ["select", "order", "limit", "eq", "in"]) q[k] = () => q;
    q.range = (lo: number, hi: number) => { q.lo = lo; q.hi = hi; return q; };
    q.then = (ok: any, no: any) => { asked[t] = (asked[t] ?? 0) + 1; return Promise.resolve({ data: (rows[t] ?? []).slice(q.lo, Math.min(q.hi, q.lo + 999) + 1), error: null }).then(ok, no); };
    return q;
  };
  const sb = { from, rpc: async () => ({ data: [], error: null }) };
  return { client: { schema: () => sb, ...sb } as any, asked };
}

describe("workspace reads", () => {
  it("brings every comment past the first thousand, and asks once below it", async () => {
    const comments = Array.from({ length: 2300 }, (_, i) => ({ id: `c${i}`, task_id: "t", author_id: "a", body: "x", kind: "general", created_at: "2026-01-01" }));
    const s = server({ task_comments: comments });
    const raw: any = await data.fetchWorkspaceRaw(s.client);
    expect(raw.comments).toHaveLength(2300);
    expect(new Set(raw.comments.map((c: any) => c.id)).size).toBe(2300);
    expect(s.asked.task_comments).toBe(3);
    expect(s.asked.tasks).toBe(1);
  });
});
