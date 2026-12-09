import type { ActionHelp } from "../../model";

const P = ["pm"] as const;
const PT = ["pm", "today"] as const;

/** Projects: a task, several tasks, views, filters and the season. */
export const PROJECTS_ACTIONS: readonly ActionHelp[] = [
  // a task
  { id: "pm.open", label: "Open", in: P, text: "Opens the task's details at the right." },
  { id: "pm.done", label: ["Mark done", "Mark done...", /^Mark \d+ done$/], in: PT, text: "Marks it done. Your own task saves at once and can be undone; one that is someone else's opens a line that says who is told first.", topic: "pm-done" },
  { id: "pm.notdone", label: "Mark not done", in: P, text: "Puts a done task back in progress.", topic: "pm-done" },
  { id: "pm.status", label: "Status", in: PT, text: "Not started, in progress, needs review, blocked or done. A change that reaches someone else asks first. In Today it is saved at once with Undo; a task that is also someone else's is changed in Projects.", topic: "pm-done" },
  { id: "pm.priority", label: "Priority", in: P, text: "How much it matters now. Tables and boards can sort by it.", topic: "pm-done" },
  { id: "pm.type", label: "Type", in: P, text: "What kind of work it is. Tables can filter by it." },
  { id: "pm.owner", label: "Owner...", in: P, text: "Chooses who the task is on. Giving it to someone else says who is told before it is saved.", topic: "pm-done" },
  { id: "pm.due", label: ["Due...", "Due on..."], in: P, text: "Chooses the day it is due.", topic: "pm-timeline" },
  { id: "pm.move-dates", label: ["Move dates", /^One (day|week) (later|earlier)$/, "Two weeks later"], in: PT, text: "Moves the start and due days of the selected tasks together. Tasks with no dates stay. In Today it is saved at once with Undo.", topic: "pm-timeline" },
  { id: "pm.clear-due", label: "Clear the due date...", in: P, text: "Takes the due date off the selected tasks. A line asks first." },
  { id: "pm.waiting", label: ["Waiting on...", "Existing task..."], in: P, text: "Says this task cannot start before another one is done. Helios refuses a wait that would run in a circle.", topic: "pm-waiting" },
  { id: "pm.subtask", label: "New subtask...", in: P, text: "Opens a new task under this one, in the same subteam. Nothing is saved until you press Add task.", topic: "pm-new-task" },
  { id: "pm.ask", label: "Ask...", in: P, text: "Writes to the task's owner. It adds a comment on the task, and Helios posts it in the team Slack.", topic: "pm-done" },
  { id: "pm.show-in", label: [/^Show in [A-Z0-9][^]*$/, "Show in its subteam"], in: P, text: "Opens the task in its subteam." },
  { id: "pm.copy-names", label: ["Copy name", "Copy names"], in: P, text: "Copies the task names, one per line." },
  { id: "pm.delete", label: ["Delete...", /^Delete \d+\.\.\.$/], in: P, text: "Deletes the tasks. Only roles that may delete tasks can. It asks first.", topic: "roles" },
  { id: "pm.subsystem", label: ["Subsystem", "Subsystem...", "New subsystem"], in: P, text: "The part of the subteam's work the task belongs to. Roles that manage the subteam add new ones." },
  { id: "pm.move-subteam", label: ["Move to a subteam...", "Move to another subteam..."], in: P, text: "Gives the task to another subteam to lead." },
  { id: "pm.lead", label: /^Let .+ lead\.\.\.$/, in: P, text: "Makes this subteam the one that leads the task. It stays shared with the other." },
  { id: "pm.unshare", label: "Stop sharing", in: P, text: "Takes the task off this subteam. The leading subteam keeps it." },
  { id: "pm.readiness", label: ["None", /^MRL \d+$/], in: P, text: "Manufacturing readiness, from MRL 1 to 9. None clears it." },
  // the title menu and More
  { id: "pm.rename-season", label: "Rename this season...", in: P, text: "Gives the season another name. Only roles that may plan the season can.", topic: "roles" },
  { id: "pm.new-season", label: "New season...", in: P, text: "Starts a new season. Only roles that may plan the season can.", topic: "roles" },
  { id: "pm.all-subteams", label: "All subteams", in: P, text: "Shows the tasks of every subteam this season." },
  { id: "pm.mine", label: "Mine", in: P, text: "Shows only the tasks on you." },
  { id: "pm.late", label: "Late, everyone", in: P, text: "Shows every late task, of every subteam.", topic: "pm-timeline" },
  { id: "pm.select-all", label: "Select all", in: P, text: "Selects every task in the table, to change them together." },
  { id: "pm.chain", label: "Show the chain and the season", in: P, text: "Draws what waits on what, and the season's milestones, on the timeline.", topic: "pm-waiting" },
  { id: "pm.groups-close", label: "Close all groups", in: P, text: "Folds every group shut. Only how it looks here." },
  { id: "pm.groups-open", label: "Open all groups", in: P, text: "Opens every group. Only how it looks here." },
  { id: "pm.new-event", label: "New event...", in: P, text: "Adds an event on a day, such as a meeting. People who change tasks can.", topic: "pm-milestones" },
  { id: "pm.new-milestone", label: "New milestone...", in: P, text: "Adds a day the season works toward. Only roles that may plan the season can.", topic: "pm-milestones" },
  { id: "pm.deadlines", label: "Copy deadlines...", in: P, text: "Lists what is late and what is due in two weeks, as text to copy or save.", topic: "pm-milestones" },
  { id: "pm.csv", label: "Save as CSV...", in: P, text: "Saves the tasks this view lists, with the filter as it is, as a spreadsheet file you choose: name, status, priority, owner, subteam, dates and what each is part of." },
  { id: "pm.refresh", label: "Read everything again", in: P, text: "Asks the server for the season again. Nothing is sent." },
  { id: "pm.classic-cols", label: "Classic's columns", in: P, text: "Puts the table's columns back as they are in the classic look." },
  { id: "pm.reverse", label: "Reverse the order", in: P, text: "Turns the order around. Only how it looks here." },
  { id: "pm.group", label: ["Not grouped", /^By [a-z ]+$/], in: P, text: "How the list is grouped or ordered. Only how it looks here." },
  // a subteam in the sidebar
  { id: "pm.edit-subteam", label: "Edit subteam...", in: P, text: "Changes the subteam's name, code and colour." },
  { id: "pm.icon", label: "Change icon...", in: P, text: "Chooses the picture of the subteam, for everyone." },
  { id: "pm.hide-me", label: "Hide for me", in: P, text: "Hides the subteam in the list on this computer only.", topic: "pm-subteams" },
  { id: "pm.show-me", label: "Show for me", in: P, text: "Shows the subteam in the list again on this computer.", topic: "pm-subteams" },
  { id: "pm.hide-all", label: "Hide for everyone...", in: P, text: "Hides the subteam from everyone's list this season. Its tasks stay where they are. A line asks first.", topic: "pm-subteams" },
  { id: "pm.show-all", label: "Show for everyone...", in: P, text: "Shows the subteam in everyone's list this season again. A line asks first.", topic: "pm-subteams" },
  { id: "pm.remove-subteam", label: "Remove subteam...", in: P, text: "Removes the subteam. Only roles that manage subteams can. A sheet asks which subteam its tasks move to first." },
  { id: "pm.move-view", label: ["Move up", "Move down"], in: P, text: "Moves the view up or down in the list. Only how it looks here." },
  // filters
  { id: "pm.any-owner", label: ["Any owner", "No owner", "Everyone", "With no open task here"], in: P, text: "Filters the tasks by who they are on." },
  { id: "pm.any-due", label: ["Any due date", "Between two days..."], in: P, text: "Filters the tasks by when they are due." },
  { id: "pm.all-tasks", label: ["All tasks", "Open tasks only"], in: P, text: "Shows done tasks too, or only the open ones." },
  { id: "pm.longest", label: "Only the longest chain", in: P, text: "Shows only the tasks on the longest chain: the ones that decide when the work is done.", topic: "pm-waiting" },
  { id: "pm.led-by", label: [/^Every task .+ is on$/, /^Only tasks led by .+/], in: P, text: "Shows every task the subteam works on, or only those it leads." },
  { id: "pm.dim-hide", label: ["Dim others", "Hide others"], in: P, text: "What happens to the tasks the filter leaves out: dimmed, or hidden." },
  { id: "pm.critical", label: ["Highlight the critical path", "Dim what is not on the critical path"], in: P, text: "Picks out the longest chain of tasks, each waiting on the one before.", topic: "pm-waiting" },
  { id: "pm.deps", label: "Dependency lines", in: P, text: "Draws a line from each task to the ones waiting on it.", topic: "pm-waiting" },
  { id: "pm.milestone-pick", label: "Change a milestone", in: P, text: "Opens a milestone to change it.", topic: "pm-milestones" },
  // calendar
  { id: "pm.cal-new", label: ["New task due this day...", "New task starting this day..."], in: P, text: "Opens a new task with this day filled in. Nothing is saved until you press Add task.", topic: "pm-new-task" },
  { id: "pm.cal-layers", label: ["Events", "Google Calendar", "Milestones"], in: P, text: "What the calendar shows with the tasks. A tick means it is shown.", topic: "pm-milestones" },
  { id: "pm.cal-show", label: ["Start and due days", "Spans, start to due"], in: P, text: "Draws a task on its start and due days, or as one span between them." },
  // productivity
  { id: "pm.weeks", label: ["Weeks by subteam", "Weeks by person"], in: P, text: "How the weeks of work are stacked." },
  { id: "pm.activity-anyone", label: "Anyone", in: P, text: "Shows what everyone did, not one person." },
];
