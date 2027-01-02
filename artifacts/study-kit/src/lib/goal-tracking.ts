export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export type ReviewItem = {
  kind: "topic" | "document" | "file";
  name: string;
  id: string;
  detail?: string;
  attachment?: {
    kind: "document" | "file";
    id: string;
    name: string;
    detail?: string;
  };
  assignee?: string;
  reviewed: boolean;
};
// Older review lists stored the resource directly on the checklist row.
export function taskItem(item: ReviewItem): ReviewItem {
  if (item.kind === "topic") return item;
  const { kind, id, name, detail } = item;
  return {
    kind: "topic",
    id: kind + ":" + id,
    name: "Review " + name,
    reviewed: item.reviewed,
    attachment: { kind, id, name, detail },
  };
}
export function blankTask(name = ""): ReviewItem {
  return { kind: "topic", id: crypto.randomUUID(), name, reviewed: false };
}
export type Metric = { unit: string; lower: boolean; target: number };
export type TrackingLink = {
  metric?: Metric;
  items?: ReviewItem[];
  kind?: string;
  weekdays?: number[];
  match_key?: string | null;
  item_id?: string | null;
  file_id?: string | null;
};
type Tracked = {
  id: string;
  type: string;
  status: string;
  target_value: number;
  due_date: string | null;
  created_at: string;
  link: TrackingLink | null;
  value_edited: boolean;
  confirmed_value: number | null;
};
type Report = {
  type?: string;
  result: any;
  file_name: string | null;
  created_at: string;
};
export function reportScores(g: Tracked, sessions: Report[]) {
  const link = g.link;
  if (
    g.type !== "score" ||
    !link ||
    g.value_edited ||
    !["grade", "file"].includes(link.kind || "")
  )
    return [];
  return sessions
    .flatMap((s) => {
      const data = s.result;
      const raw = data?.gradeResult?.score;
      const at = Date.parse(data?.gradeCompletedAt || s.created_at);
      if (
        s.type !== "grade" ||
        !(at >= Date.parse(g.created_at)) ||
        raw == null ||
        !String(raw).trim() ||
        !Number.isFinite(+raw) ||
        +raw < 0 ||
        +raw > 100
      )
        return [];
      const matches =
        link.kind === "file"
          ? link.file_id &&
            String(data.sourceFileId || data.fileId || data.file_id || "") ===
              link.file_id
          : link.match_key &&
            norm(data.reportAssignmentName?.trim() || s.file_name || "") ===
              norm(link.match_key);
      return matches ? [{ score: +raw, at }] : [];
    })
    .sort((a, b) => a.at - b.at);
}
export function track(
  g: Tracked,
  week: string[],
  today: string,
  auto: Set<string>,
  checks: { goal_id: string; day: string }[],
  sessions: Report[],
  activity: { kind: string; ref_id: string; day: string }[],
  missing = false,
) {
  const schedule = g.link?.weekdays;
  const planned = week.filter((_, i) => !schedule || schedule.includes(i));
  const checked = planned.filter(
    (day) =>
      day <= today &&
      ((!schedule && auto.has(day)) ||
        checks.some((c) => c.goal_id === g.id && c.day === day)),
  );
  const scores = reportScores(g, sessions);
  const metric = g.link?.metric;
  const target = metric?.target ?? g.target_value;
  const start = new Date(g.created_at);
  const since = [
    start.getFullYear(),
    String(start.getMonth() + 1).padStart(2, "0"),
    String(start.getDate()).padStart(2, "0"),
  ].join("-");
  const p =
    g.type === "task"
      ? Number(g.status === "done")
      : g.type === "habit"
        ? checked.length
        : g.link?.kind === "review"
          ? (g.link.items || []).filter((x) => x.reviewed).length
          : g.value_edited
            ? Number(g.confirmed_value || 0)
            : g.type === "score"
              ? 0
              : g.link?.item_id
                ? new Set(
                    activity
                      .filter(
                        (a) =>
                          a.kind === "flashcards_reviewed" &&
                          a.ref_id?.startsWith(g.link!.item_id + ":") &&
                          a.day >= since &&
                          a.day <= today,
                      )
                      .map((a) => a.ref_id),
                  ).size
                : 0;
  const met =
    g.type === "score"
      ? !!g.value_edited && (metric?.lower ? p <= target : p >= target)
      : p >= target;
  const barValue = metric?.lower
    ? !g.value_edited
      ? 0
      : met
        ? target
        : (target * target) / p
    : p;
  const result = (status: string, reason: string) => ({
    p,
    met,
    barValue,
    target,
    status,
    reason,
    scores,
    checked,
    planned,
  });
  if (g.status === "done")
    return result("Done", "Completed. Reopen to continue tracking.");
  if (g.status === "paused")
    return result(
      "Paused",
      "Resume to make updates. Saved activity still counts.",
    );
  if (g.type === "task")
    return !g.due_date
      ? result("Set a date", "Edit this task to add a deadline.")
      : g.due_date < today
        ? result("Overdue", "Finish the task or edit its deadline.")
        : result(
            g.due_date === today ? "Due today" : "To do",
            "Check off this task when you finish.",
          );
  if (g.type === "habit") {
    const available = planned.filter((d) => d >= today && !checked.includes(d));
    if (p >= target)
      return result("Week complete", "Your next week starts Monday.");
    if (p + available.length < target)
      return result(
        "Behind",
        "Check off any missed entries if you studied. A new week starts Monday.",
      );
    const next = available[0];
    return result(
      next === today ? "Due today" : "Upcoming",
      next === today
        ? "Check in when you finish today."
        : "Next check-in: " + weekdays[week.indexOf(next)] + ".",
    );
  }
  if (metric) {
    if (!g.value_edited)
      return result(
        "Awaiting result",
        "Enter your measurement after practice.",
      );
    if (met) return result("Target reached", "Mark done to finish this goal.");
    const gap = Number(Math.abs(p - target).toFixed(3));
    return result(
      "In progress",
      gap +
        " " +
        metric.unit +
        (metric.lower ? " above the limit." : " below target."),
    );
  }
  if (g.type === "score" && !g.value_edited)
    return result(
      "Awaiting score",
      "Enter your grade when you receive it. Only the grade you save counts.",
    );
  if (g.link?.kind === "review") {
    if (p >= target)
      return result("All tasks complete", "Mark done to finish this list.");
    if (g.due_date && g.due_date < today)
      return result(
        "Overdue",
        "Finish the remaining tasks or change the due date.",
      );
    return result(
      g.due_date === today ? "Due today" : p ? "In progress" : "To do",
      "Check each task off as you finish it.",
    );
  }
  if (p >= target)
    return result("Target reached", "Mark done to finish this goal.");
  if (missing)
    return result(
      "Check set",
      "Switch to manual tracking to enter the number of cards reviewed.",
    );
  if (g.type === "score")
    return result(
      "In progress",
      Number((target - p).toFixed(2)) + " percentage points below target.",
    );
  return result("In progress", target - p + " more unique cards to review.");
}
