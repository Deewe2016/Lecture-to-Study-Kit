type Row = {
  title: string;
  start_at: string;
  recurrence_rule?: { frequency: string; byWeekday?: number[] } | null;
};
const weekdays =
  "sunday monday tuesday wednesday thursday friday saturday".split(" ");
const months =
  "january february march april may june july august september october november december".split(
    " ",
  );
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/\bclasses\b/g, "class")
    .match(/[\p{L}\p{N}]+/gu) || [];

// Only shortcut simple searches. Leave exclusions, ranges and compound requests to AI.
export function simpleMatches<T extends Row>(
  events: T[],
  prompt: string,
  now = new Date(),
): T[] | null {
  const text = prompt
    .trim()
    .toLowerCase()
    .replace(/[.!?]$/, "");
  const query = text.replace(
    /^(?:please )?(?:delete|cancel|remove|clear|erase) /,
    "",
  );
  if (
    /^(?:everything|all|(?:all|every)(?: of)?(?: my| the)? (?:calendar )?events?)$/.test(
      query,
    )
  )
    return events;
  if (
    /\b(not|except|but|before|after|until|through|from|between|excluding|without|and|or|keep|skip|only|next|last|this)\b/.test(
      query,
    )
  )
    return null;
  const exact = events.filter((e) => e.title.trim().toLowerCase() === query);
  if (exact.length) return exact;
  const tokens = words(query).filter(
    (w) =>
      ![
        "all",
        "my",
        "the",
        "of",
        "every",
        "events",
        "event",
        "in",
        "on",
        "called",
        "named",
      ].includes(w),
  );
  const weekday = weekdays.findIndex(
    (w) => tokens.includes(w) || tokens.includes(w + "s"),
  );
  const month = months.findIndex((w) => tokens.includes(w));
  const relative = ["yesterday", "today", "tomorrow"].find((w) =>
    tokens.includes(w),
  );
  const date = new Date(now);
  if (relative)
    date.setDate(
      date.getDate() + ["yesterday", "today", "tomorrow"].indexOf(relative) - 1,
    );
  const terms = tokens.filter(
    (t) =>
      t !== relative &&
      t !== months[month] &&
      t !== weekdays[weekday] &&
      t !== weekdays[weekday] + "s",
  );
  if (!tokens.length) return null;
  const result = events.filter((e) => {
    const start = new Date(e.start_at);
    if (relative && start.toDateString() !== date.toDateString()) return false;
    if (month >= 0 && start.getMonth() !== month) return false;
    if (e.recurrence_rule && (relative || month >= 0)) return false;
    if (weekday >= 0) {
      const days = e.recurrence_rule?.byWeekday;
      if (days?.length ? !days.includes(weekday) : start.getDay() !== weekday)
        return false;
    }
    const title = words(e.title);
    return terms.every((t) => title.includes(t));
  });
  return result.length ? result : null;
}
