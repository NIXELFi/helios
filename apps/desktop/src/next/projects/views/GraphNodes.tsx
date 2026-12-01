import { Handle, Position, type Node, type NodeProps, type NodeTypes } from "@xyflow/react";
import { TASK_STATUSES } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import type { ClusterNodeData, LaneNodeData, TaskNodeData } from "@pm/views/GraphViewClient";
import { CLUSTER_W, NODE_HEIGHT, NODE_WIDTH } from "@pm/views/GraphViewClient";
import { STATUS_WORD, TYPE_WORD } from "@pm/lib/labels";
import { Face, cx } from "../../kit";
import { shortDay } from "../text";
import { toneStyle, tones } from "../parts/tint";
import { subteamColor } from "../../kit";
import { TeamGlyph } from "../parts/TeamGlyph";

/**
 * The new look's boxes for Classic's graph engine. Sizes are the engine's (it lays boxes out by them);
 * type, colour, radius and states are the new look's. Subteam and person colours stay.
 */
function TaskNode({ data }: NodeProps<Node<TaskNodeData, "task">>) {
  const { task, isCritical, inSelectedChain, dimmed, highlightCritical, relation, bgProperty, outlineProperty } = data;
  const selectTask = usePmStore((s) => s.selectTask);
  const critical = highlightCritical && isCritical;
  const ext = relation !== "owned";
  const m = tones(task, bgProperty, outlineProperty);
  return (
    <div
      className={cx("nx-pj-gnode", inSelectedChain && "nx-pj-gchain", critical && "nx-pj-gcritical", dimmed && "nx-pj-gdim", ext && "nx-pj-gext")}
      style={{ width: NODE_WIDTH, minHeight: NODE_HEIGHT, ...toneStyle(m), "--team": subteamColor(task.subteam.code, "solid") } as React.CSSProperties}
      data-id={task.id}
      data-t="graph-node"
    >
      <Handle type="target" position={Position.Left} className="nx-pj-handle" />
      <Handle type="source" position={Position.Right} className="nx-pj-handle" />
      <div className="nx-pj-gnhead">
        <i className="nx-pj-dot" data-st={task.status} data-tip={STATUS_WORD[task.status]} />
        <TeamGlyph code={task.subteam.code} size={13} />
        <span className="nx-s12 nx-cut">{task.subteam.code}</span>
        <span className="nx-pj-gntype nx-s11" data-type={task.type}>{TYPE_WORD[task.type]}</span>
      </div>
      <button type="button" className={cx("nx-pj-gntitle nx-b6", ext && "nx-q")} onClick={() => selectTask(task.id)} data-tip="Open the details">{task.title}</button>
      <div className="nx-pj-gnfoot nx-s12">
        {task.owner ? <Face name={task.owner.name} size={16} /> : null}
        <span className={cx("nx-cut", !task.owner && "nx-q")}>{task.owner?.name ?? "No owner"}</span>
        {task.due_date && <span className="nx-num nx-q nx-pj-right">{shortDay(task.due_date)}</span>}
      </div>
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<LaneNodeData, "lane">>) {
  return (
    <div className={cx("nx-pj-glane", data.dashed && "nx-pj-glanex")} style={{ width: data.width, height: data.height, "--team": data.color } as React.CSSProperties}>
      <div className="nx-pj-glanehead">
        <b className="nx-b6">{data.label}</b>
        {data.dashed && <span className="nx-q nx-s12">Other subteams</span>}
      </div>
    </div>
  );
}

function ClusterNode({ data }: NodeProps<Node<ClusterNodeData, "cluster">>) {
  const selectTask = usePmStore((s) => s.selectTask);
  const pct = data.total ? Math.round((data.done / data.total) * 100) : 0;
  return (
    <div className="nx-pj-gcluster" style={{ width: CLUSTER_W, height: data.height, "--team": data.color } as React.CSSProperties}>
      <Handle type="target" position={Position.Left} className="nx-pj-handle" />
      <Handle type="source" position={Position.Right} className="nx-pj-handle" />
      <div className="nx-pj-gchead">
        <b className="nx-b6 nx-cut">{data.name}</b>
        <span className="nx-num nx-pj-gpct">{pct}%</span>
      </div>
      <div className="nx-q nx-s12">{data.total} tasks, {data.open} open{data.overdue > 0 ? `, ${data.overdue} late` : ""}</div>
      <span className="nx-pj-segbar nx-pj-gseg" aria-hidden>{TASK_STATUSES.map((s) => (data.statusCounts[s] ?? 0) > 0 && <i key={s} data-st={s} style={{ width: `${((data.statusCounts[s] ?? 0) / data.total) * 100}%` }} />)}</span>
      <div className="nx-q nx-s12">{data.expanded ? "Press to fold" : "Press to open"}</div>
      {data.expanded && (
        <ul className="nowheel nx-pj-gclist nx-scroll" style={{ maxHeight: data.height - 116 }}>
          {data.tasks.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={(e) => { e.stopPropagation(); selectTask(t.id); }}>
                <i className="nx-pj-dot" data-st={t.status} aria-hidden />
                <span className="nx-cut">{t.title}</span>
                <span className="nx-q nx-s11">{t.owner}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const NEW_LOOK_NODES: NodeTypes = { task: TaskNode, lane: LaneNode, cluster: ClusterNode };
