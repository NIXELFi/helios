import type { Car } from "./store";

type Failed = { code?: string; message?: string } | null | undefined;
type Answer = { data: unknown; error: Failed };
/** Only what is asked here; the real client is wider. */
export interface CarClient {
  schema: (s: string) => { from: (t: string) => Query };
  from: (t: string) => Query;
}
interface Query {
  select: (cols: string) => Query & PromiseLike<Answer>;
  in: (col: string, vals: readonly string[]) => PromiseLike<Answer>;
  not: (col: string, op: string, v: null) => PromiseLike<Answer>;
  order: (col: string) => PromiseLike<Answer>;
}

const ANSWER_MS = 10_000;
function within<T>(p: PromiseLike<T>): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("The server did not answer.")), ANSWER_MS);
    Promise.resolve(p).then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e as Error); });
  });
}
async function rows<T>(q: PromiseLike<Answer>): Promise<T[]> {
  const { data, error } = await within(q);
  if (error) throw Object.assign(new Error(error.message ?? "failed"), { code: error.code });
  return (data as T[] | null) ?? [];
}

interface ProjectRow { id: string; name: string; car_code?: string | null; program?: "ic" | "ev" | null; status?: string | null }

/**
 * The team's cars, and the vault each is in. A car is a project (pm.projects);
 * its vault is the one holding the master assembly Admin, Cars points it at
 * (pm.project_cars). A server from before that table, or a file in a vault this
 * account cannot open, gives no vault: the car still switches the rest. Throws
 * only when the projects themselves could not be read.
 */
export async function readCars(client: CarClient): Promise<Car[]> {
  const pm = client.schema("pm");
  let list: ProjectRow[];
  try {
    list = await rows<ProjectRow>(pm.from("projects").select("id,name,car_code,program,status").order("name"));
  } catch {
    // An older server knows fewer columns.
    list = await rows<ProjectRow>(pm.from("projects").select("id,name").order("name"));
  }
  const kept = list.filter((p) => p.status !== "template");
  const vaultOf = new Map<string, string>();
  try {
    const links = await rows<{ project_id: string; file_id: string | null }>(pm.from("project_cars").select("project_id,file_id").not("file_id", "is", null));
    const ids = [...new Set(links.map((l) => l.file_id).filter((x): x is string => !!x))];
    const files = ids.length ? await rows<{ id: string; vault_id: string }>(client.from("files").select("id,vault_id").in("id", ids)) : [];
    const vaultOfFile = new Map(files.map((f) => [f.id, f.vault_id]));
    for (const l of links) {
      const v = l.file_id ? vaultOfFile.get(l.file_id) : undefined;
      if (v) vaultOf.set(l.project_id, v);
    }
  } catch {
    /* no link known: the vault stays where it is */
  }
  return kept.map((p) => ({
    id: p.id, name: p.name, code: p.car_code ?? null, program: p.program ?? null, archived: p.status === "archived", vaultId: vaultOf.get(p.id) ?? null,
  }));
}
