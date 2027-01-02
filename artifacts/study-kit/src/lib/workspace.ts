export type StudyGoal = {
  id: string;
  title: string;
  type: string;
  status: string;
  completed_at: string | null;
  due_date: string | null;
  target_value: number;
  link?: {
    weekdays?: number[];
    items?: { name: string; reviewed: boolean }[];
    metric?: { target: number; unit: string; lower: boolean };
  } | null;
};
export function goalPrompt(g: StudyGoal) {
  const count = g.title.match(
    /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:new\s+)?(?:[\w-]+\s+){0,3}?(?:words?|vocab(?:ulary)?|terms?)\b/i,
  )?.[1];
  const vocab =
    g.type === "habit" &&
    /\b(?:words?|vocab(?:ulary)?|terms?)\b/i.test(g.title);
  const tasks = g.link?.items?.filter((x) => !x.reviewed).map((x) => x.name);
  const metric = g.link?.metric;
  return {
    title: g.title,
    context: [
      g.type + " goal: " + g.title,
      g.due_date && "Due " + g.due_date,
      g.type === "score" &&
        "Target " +
          (metric
            ? (metric.lower ? "at most " : "at least ") +
              metric.target +
              " " +
              metric.unit
            : g.target_value + "%"),
      tasks?.length && "Remaining tasks: " + tasks.join(", "),
    ]
      .filter(Boolean)
      .join("\n"),
    label: vocab
      ? "Generate " + (count ? count + " " : "") + "words"
      : g.type === "score"
        ? "Make a practice plan"
        : g.type === "habit"
          ? "Start today’s practice"
          : "Help me get started",
    prompt: vocab
      ? "Give me " +
        (count ? "exactly " + count : "a short set of") +
        " vocabulary words for this goal. Include a short definition and example sentence for each."
      : g.type === "score"
        ? "Make a short study plan to reach my target and give me one practice question."
        : g.type === "habit"
          ? "Create today's practice for this habit. Match the amount and topic in my goal."
          : "Break down the next unfinished task and give me a useful first step.",
  };
}
export function suggestedGoals<T extends StudyGoal>(
  goals: T[],
  today: string,
  weekday: number,
  checks: { day: string; goal_id: string }[],
) {
  return goals
    .filter(
      (g) =>
        g.status === "active" &&
        !g.completed_at &&
        (g.type !== "habit" ||
          ((!g.link?.weekdays || g.link.weekdays.includes(weekday)) &&
            !checks.some((c) => c.goal_id === g.id && c.day === today))),
    )
    .sort(
      (a, b) =>
        Number(b.type === "habit") - Number(a.type === "habit") ||
        (a.due_date || "9999").localeCompare(b.due_date || "9999"),
    );
}
export type Entry = {
  id: string;
  table: "documents" | "files" | "whiteboards";
  name: string;
  folder_id: string | null;
  tag: string;
  excerpt?: string;
};
export function planIndexes(values: unknown, length: number) {
  return Array.isArray(values)
    ? [
        ...new Set(
          values.filter(
            (v): v is number => Number.isInteger(v) && v >= 0 && v < length,
          ),
        ),
      ]
    : [];
}
export function directMatches(request: string, entries: Entry[]) {
  const vocab = /\b(?:vocab(?:ulary)?|word lists?|spelling words?)\b/i;
  const words =
    request
      .toLowerCase()
      .match(/[a-z0-9]+/g)
      ?.filter(
        (w) =>
          w.length > 2 &&
          !"put all file files related about into one folder called move the organize please documents document named and with stuff from for everything under new whiteboards that are have them together group"
            .split(" ")
            .includes(w),
      ) || [];
  return entries.flatMap((e, i) => {
    const text = [e.name, e.tag, e.excerpt].join(" ").toLowerCase();
    return (
      vocab.test(request)
        ? vocab.test(text.replace(/_/g, " "))
        : words.some((w) => text.includes(w))
    )
      ? [i]
      : [];
  });
}

// Only offer navigation. Never interpret assistant output as a command.
export function workspaceIntent(
  text: string,
): "files" | "calendar" | undefined {
  if (/\b(delete|erase|remove|share|send|rename)\b/i.test(text)) return;
  if (
    /\b(organize|organise|move|group|put|sort|collect|gather)\b/i.test(text) &&
    /\b(folder|files?|documents?|whiteboards?)\b/i.test(text)
  )
    return "files";
  if (
    /\b(schedule|plan|add|create|block|book)\b/i.test(text) &&
    /\b(calendar|events?|study sessions?|study time|reminder|appointment|study blocks?)\b/i.test(
      text,
    )
  )
    return "calendar";
  return undefined;
}
