import type {
  Activity,
  Block,
  BuildRecord,
  CalendarEvent,
  Milestone,
  Page,
  Project,
  Subsystem,
  Subteam,
  TaskComment,
  TaskDependency,
  TaskLink,
  TaskRow,
  TeamRole,
  User,
  Vendor,
} from "@helios/pm-ui";
import type { BaselineOrg, ProjectData } from "./pmStore";
import type { SupabaseClient } from "@helios/auth";

// Live data layer. Every read hits the `pm` Postgres schema in Supabase,
// RLS-scoped to the signed-in member. The shapes returned here match exactly
// what the store + views consume, so nothing downstream changed when the old
// in-memory seed was replaced. The seed data now lives in the database — see
// infra/pdm-supabase/supabase/migrations + Helios-PM/scripts/seed.

// Loosely typed so any supabase-js PostgrestResponse / rpc response is accepted
// without fighting its inferred row types; we own the shape via the <T> arg.
function unwrap<T>(
  res: { data: unknown; error: { message: string } | null },
  what: string,
): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return (res.data ?? []) as T;
}

// Postgres numeric columns can serialize as strings in some setups; coerce so
// the views (which expect numbers) never see a stringified value.
const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);

export interface Workspace {
  projects: Project[];
  projectData: Record<string, ProjectData>;
  baselineOrg: BaselineOrg;
  // The signed-in user's PM team role per project (admin/lead/engineer/viewer).
  roles: Record<string, TeamRole>;
}

// The tasks read, with its three embeds. Shared by the full workspace pull and
// by fetchTaskRowsByIds (the incremental realtime path), so a task row assembled
// from a live event has exactly the same shape as one from a full pull.
const TASK_SELECT =
  "actual_days,blocked_reason,review_reason,auto_position_x,auto_position_y,manual_position_x,manual_position_y," +
  "id,project_id,subteam_id,subsystem_id,parent_task_id,title,description,type,status,priority,owner_id,start_date,due_date,estimate_days,mrl,on_critical_path,created_by," +
  // Pin the PRIMARY subteam embed to the direct tasks.subteam_id FK.
  // task_subteams adds a SECOND tasks->subteams path, so an unqualified
  // `subteams` embed is ambiguous ("more than one relationship found").
  "subteam:subteams!tasks_subteam_id_fkey(id,name,code,slug,color,icon)," +
  "subsystem:subsystems(id,subteam_id,parent_subsystem_id,name,code,color)," +
  "task_subteams(subteam_id,is_primary,subteam:subteams(id,name,code,slug,color,icon))," +
  // Owner ids only (auth.users can't be embedded cross-schema); the User
  // objects are resolved client-side from the directory, like owner.
  "task_owners(owner_id,is_primary)";

/**
 * The workspace as the server returned it: every read unwrapped, nothing
 * transformed. PmModule keeps the last one of these in a ref so a teammate's
 * realtime event can be applied to the cached rows and the workspace rebuilt
 * locally (buildWorkspace) instead of re-pulling all ~17 reads on every edit.
 *
 * It must stay JSON-round-trippable (it is plain rows) and must contain
 * everything buildWorkspace needs — nothing else derives from the client.
 */
export interface RawWorkspace {
  projectsRaw: Array<{ id: string; name: string; description: string | null; car_code: string }>;
  subteams: Subteam[];
  subsystems: Subsystem[];
  users: User[];
  tasksRaw: Array<Record<string, unknown>>;
  /** UNTOUCHED dependency rows; the dep_type/lag_days coercion lives in buildWorkspace. */
  depsRaw: Array<Record<string, unknown>>;
  milestones: Milestone[];
  pages: Page[];
  blocks: Block[];
  vendors: Vendor[];
  comments: TaskComment[];
  links: TaskLink[];
  build: BuildRecord[];
  events: CalendarEvent[];
  activity: Activity[];
  rolesRaw: Array<{ project_id: string; team_role: TeamRole }>;
  hiddenSubteamsRaw: Array<{ project_id: string; subteam_id: string }>;
}

// Fetch the entire workspace (all projects + the shared org) in one shot and
// assemble the per-project working sets the store hydrates from.
export async function loadWorkspace(client: SupabaseClient): Promise<Workspace> {
  return buildWorkspace(await fetchWorkspaceRaw(client));
}

/**
 * Re-read a handful of task rows (with the same embeds as the full pull) after
 * a realtime event on tasks / task_subteams / task_owners. Ids the server does
 * not return are gone for this user — deleted, or moved out of RLS reach.
 */
export async function fetchTaskRowsByIds(
  client: SupabaseClient,
  ids: string[],
): Promise<Array<Record<string, unknown>>> {
  if (ids.length === 0) return [];
  const res = await client.schema("pm").from("tasks").select(TASK_SELECT).in("id", ids);
  return unwrap<Array<Record<string, unknown>>>(res, "tasks by id");
}

/**
 * Every row of a read. The server answers at most 1000 rows and drops the rest
 * without an error, so a read that can grow is asked for page by page. `build`
 * makes a fresh query with a total order each time. One request below 1000 rows.
 */
const PAGE = 1000;
async function every(
  build: () => { range: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> },
): Promise<{ data: unknown[] | null; error: { message: string } | null }> {
  const out: unknown[] = [];
  for (;;) {
    const res = await build().range(out.length, out.length + PAGE - 1);
    if (res.error) return { data: null, error: res.error };
    const rows = res.data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return { data: out, error: null };
  }
}

/** Every workspace read, unwrapped but not transformed. */
export async function fetchWorkspaceRaw(client: SupabaseClient): Promise<RawWorkspace> {
  const sb = client.schema("pm");
  const [
    projectsR,
    subteamsR,
    subsystemsR,
    dirR,
    tasksR,
    depsR,
    milestonesR,
    pagesR,
    blocksR,
    vendorsR,
    commentsR,
    linksR,
    buildR,
    eventsR,
    activityR,
    rolesR,
  ] = await Promise.all([
    sb.from("projects").select("id,name,description,car_code").order("car_code"),
    sb.from("subteams").select("id,name,code,slug,color,icon").order("sort_order"),
    sb
      .from("subsystems")
      .select("id,subteam_id,parent_subsystem_id,name,code,color")
      .order("display_order"),
    sb.rpc("list_directory"),
    every(() => sb.from("tasks").select(TASK_SELECT).order("created_at").order("id")),
    every(() => sb.from("task_dependencies").select("predecessor_id,successor_id,dep_type,lag_days").order("predecessor_id").order("successor_id")),
    sb
      .from("milestones")
      .select("id,project_id,name,target_date,type,description")
      .order("target_date"),
    sb
      .from("pages")
      .select("id,project_id,subteam_id,title,icon,type,parent_page_id,order_key"),
    every(() => sb.from("blocks").select("id,page_id,parent_block_id,order_key,type,props").order("created_at").order("id")),
    sb
      .from("vendors")
      .select(
        "id,project_id,name,category,contact_name,email,phone,website,location,processes,machining,lead_time_days,status,notes",
      ),
    every(() => sb.from("task_comments").select("id,task_id,author_id,body,kind,created_at,parent_comment_id,resolved_at").order("created_at").order("id")),
    every(() => sb.from("task_links").select("id,task_id,url,label,created_at,created_by").order("created_at").order("id")),
    every(() => sb.from("build_records").select("task_id,part_file,drawing_file,drawing_review").order("task_id")),
    every(() =>
      sb
        .from("calendar_events")
        .select("id,project_id,title,date,all_subteams,subteam_ids,type_tags,description,recurrence,recurrence_end")
        .order("created_at")
        .order("id"),
    ),
    sb
      .from("activity")
      .select(
        "id,project_id,actor_id,action,target_type,target_id,target_name,subteam_ids,payload,created_at",
      )
      .order("created_at", { ascending: false })
      .limit(250),
    sb.rpc("my_team_roles"),
  ]);

  // Per-project DISPLAY hides for the sidebar nav list (server-wide default).
  // World-readable; absence of a row = the subteam is shown. This does NOT
  // affect task data, membership, or permissions — only what the sidebar lists.
  //
  // FAIL-SOFT (intentionally OUTSIDE the strict Promise.all above): if the
  // migration that creates pm.project_hidden_subteams has not been applied yet,
  // this read errors with "relation does not exist". We must NOT let that throw
  // out of loadWorkspace — that would take down the ENTIRE PM workspace over a
  // display-only filter. So we await it on its own, default to [] on any error,
  // and treat the absence as "nothing hidden". Every other read stays strict.
  const hiddenSubteamsR = await sb
    .from("project_hidden_subteams")
    .select("project_id,subteam_id")
    .then(
      (res) => res,
      () => ({ data: [] as Array<{ project_id: string; subteam_id: string }>, error: null }),
    );

  const projectsRaw = unwrap<
    Array<{ id: string; name: string; description: string | null; car_code: string }>
  >(projectsR, "projects");
  const subteams = unwrap<Subteam[]>(subteamsR, "subteams");
  const subsystems = unwrap<Subsystem[]>(subsystemsR, "subsystems");
  const users = unwrap<User[]>(dirR, "list_directory");
  const tasksRaw = unwrap<Array<Record<string, unknown>>>(tasksR, "tasks");
  const depsRaw = unwrap<Array<Record<string, unknown>>>(depsR, "dependencies");
  const milestones = unwrap<Milestone[]>(milestonesR, "milestones");
  const pages = unwrap<Page[]>(pagesR, "pages");
  const blocks = unwrap<Block[]>(blocksR, "blocks");
  const vendors = unwrap<Vendor[]>(vendorsR, "vendors");
  const comments = unwrap<TaskComment[]>(commentsR, "task_comments");
  const links = unwrap<TaskLink[]>(linksR, "task_links");
  const build = unwrap<BuildRecord[]>(buildR, "build_records");
  const events = unwrap<CalendarEvent[]>(eventsR, "calendar_events");
  const rolesRaw = unwrap<Array<{ project_id: string; team_role: TeamRole }>>(
    rolesR,
    "my_team_roles",
  );
  const activity = unwrap<Activity[]>(activityR, "activity");
  // Do NOT route through unwrap (which throws on res.error): a PostgREST error
  // here (e.g. the table not yet migrated) must degrade to "nothing hidden".
  const hiddenSubteamsRaw = (hiddenSubteamsR.error
    ? []
    : hiddenSubteamsR.data ?? []) as Array<{
    project_id: string;
    subteam_id: string;
  }>;

  return {
    projectsRaw,
    subteams,
    subsystems,
    users,
    tasksRaw,
    depsRaw,
    milestones,
    pages,
    blocks,
    vendors,
    comments,
    links,
    build,
    events,
    activity,
    rolesRaw,
    hiddenSubteamsRaw,
  };
}

/**
 * The pure transform: raw rows in, the store's per-project working sets out.
 * Verbatim the second half of the old loadWorkspace (see data-build.test.ts,
 * which pins it against output captured before the split).
 */
export function buildWorkspace(raw: RawWorkspace): Workspace {
  const {
    projectsRaw,
    subteams,
    subsystems,
    users,
    tasksRaw,
    depsRaw,
    milestones,
    pages,
    blocks,
    vendors,
    comments,
    links,
    build,
    events,
    activity,
    rolesRaw,
    hiddenSubteamsRaw,
  } = raw;

  const deps = depsRaw.map(
    (d) =>
      ({
        predecessor_id: d.predecessor_id as string,
        successor_id: d.successor_id as string,
        dep_type: d.dep_type as TaskDependency["dep_type"],
        lag_days: num(d.lag_days) ?? 0,
      }) satisfies TaskDependency,
  );
  const roles: Record<string, TeamRole> = {};
  for (const r of rolesRaw) roles[r.project_id] = r.team_role;

  const userById = new Map(users.map((u) => [u.id, u]));

  // Stitch the joined subteam/subsystem (PostgREST embeds) + the owner (resolved
  // from the directory, since auth.users can't be embedded cross-schema).
  const tasks: TaskRow[] = tasksRaw.map((t) => {
    const ownerId = (t.owner_id as string | null) ?? null;
    const primary = t.subteam as Subteam;
    // The nested membership rows (task_subteams) carry an embedded subteam each;
    // order them primary-first so views can render the primary chip up front.
    const memberships = ((t.task_subteams as Array<Record<string, unknown>> | null) ?? [])
      .map((m) => ({
        is_primary: Boolean(m.is_primary),
        subteam: m.subteam as Subteam | null,
      }))
      .filter((m): m is { is_primary: boolean; subteam: Subteam } => m.subteam != null);
    memberships.sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
    // Fall back to the embedded primary subteam if a task has no membership rows
    // (should not happen post-backfill, but keep reads resilient).
    const subteams =
      memberships.length > 0 ? memberships.map((m) => m.subteam) : [primary];
    // Owner membership rows carry just ids; resolve each to a directory User and
    // order primary-first so the detail sheet renders the primary owner up front.
    const ownerRows = ((t.task_owners as Array<Record<string, unknown>> | null) ?? [])
      .map((o) => ({
        is_primary: Boolean(o.is_primary),
        user: userById.get(o.owner_id as string) ?? null,
      }))
      .filter((o): o is { is_primary: boolean; user: User } => o.user != null);
    ownerRows.sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
    const owners = ownerRows.map((o) => o.user);
    return {
      id: t.id as string,
      project_id: t.project_id as string,
      subteam_id: t.subteam_id as string,
      subsystem_id: (t.subsystem_id as string | null) ?? null,
      parent_task_id: (t.parent_task_id as string | null) ?? null,
      title: t.title as string,
      description: (t.description as string | null) ?? null,
      type: t.type as TaskRow["type"],
      status: t.status as TaskRow["status"],
      priority: t.priority as TaskRow["priority"],
      owner_id: ownerId,
      start_date: (t.start_date as string | null) ?? null,
      due_date: (t.due_date as string | null) ?? null,
      estimate_days: num(t.estimate_days),
      mrl: num(t.mrl),
      on_critical_path: Boolean(t.on_critical_path),
      // Older cache entries lack these fields. Leave absent values out of
      // serialized workspaces and normalize them to null only at the RPC.
      actual_days: num(t.actual_days) ?? undefined,
      blocked_reason: (t.blocked_reason as string | null) ?? undefined,
      review_reason: (t.review_reason as string | null) ?? undefined,
      auto_position_x: num(t.auto_position_x) ?? undefined,
      auto_position_y: num(t.auto_position_y) ?? undefined,
      manual_position_x: num(t.manual_position_x) ?? undefined,
      manual_position_y: num(t.manual_position_y) ?? undefined,
      created_by: (t.created_by as string | null) ?? null,
      subteam: primary,
      subteams,
      subsystem: (t.subsystem as Subsystem | null) ?? null,
      owner: ownerId ? userById.get(ownerId) ?? null : null,
      owners,
    };
  });

  const taskProject = new Map(tasks.map((t) => [t.id, t.project_id]));
  const pageProject = new Map(pages.map((p) => [p.id, p.project_id]));

  const projects: Project[] = projectsRaw.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description ?? null,
  }));

  const baselineOrg: BaselineOrg = { subteams, subsystems, users };

  // Server-hidden subteam ids grouped per project (display-only).
  const hiddenByProject = new Map<string, string[]>();
  for (const h of hiddenSubteamsRaw) {
    const arr = hiddenByProject.get(h.project_id) ?? [];
    arr.push(h.subteam_id);
    hiddenByProject.set(h.project_id, arr);
  }

  const projectData: Record<string, ProjectData> = {};
  for (const p of projectsRaw) {
    const pid = p.id;
    projectData[pid] = {
      tasks: tasks.filter((t) => t.project_id === pid),
      subteams: subteams.map((x) => ({ ...x })),
      subsystems: subsystems.map((x) => ({ ...x })),
      users: users.map((x) => ({ ...x })),
      dependencies: deps.filter((d) => taskProject.get(d.predecessor_id) === pid),
      milestones: milestones.filter((m) => m.project_id === pid),
      pages: pages.filter((pg) => pg.project_id === pid),
      blocks: blocks.filter((b) => pageProject.get(b.page_id) === pid),
      activity: activity.filter((a) => a.project_id === pid),
      vendors: vendors.filter((v) => v.project_id === pid),
      comments: comments.filter((c) => taskProject.get(c.task_id) === pid),
      links: links.filter((l) => taskProject.get(l.task_id) === pid),
      buildRecords: build.filter((br) => taskProject.get(br.task_id) === pid),
      events: events.filter((e) => e.project_id === pid),
      hiddenSubteams: hiddenByProject.get(pid) ?? [],
    };
  }

  return { projects, projectData, baselineOrg, roles };
}
