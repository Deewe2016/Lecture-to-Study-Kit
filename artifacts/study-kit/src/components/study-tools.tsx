import { useState } from "react";
import { Link } from "wouter";
import { Tag, ArrowRight, Clock3 } from "lucide-react";
import { usePractice } from "@/lib/use-practice";
import { day, daysUntil } from "@/lib/practice";

export function TopicTag({ item }: { item: string }) {
  const { data, save } = usePractice();
  const value = data.tags[item] || "";
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (
      save((d) => ({ ...d, tags: { ...d.tags, [item]: draft?.trim() || "" } }))
    )
      setDraft(null);
  }
  if (draft === null)
    return (
      <button
        type="button"
        className="mt-2 flex max-w-full items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary"
        title="Edit topic · saved in this browser"
        onClick={() => setDraft(value)}
      >
        <Tag size={13} />
        <span className="truncate">{value || "Add topic"}</span>
      </button>
    );
  return (
    <div className="mt-2 space-y-2 text-xs">
      <input
        autoFocus
        aria-label="Topic tag"
        list={"topics-" + item}
        className="w-full rounded-xl border border-border bg-background p-2"
        maxLength={64}
        value={draft}
        placeholder="Topic or term"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
          if (e.key === "Escape") setDraft(null);
        }}
      />
      <datalist id={"topics-" + item}>
        {Array.from(new Set(Object.values(data.tags).filter(Boolean))).map(
          (t) => (
            <option key={t}>{t}</option>
          ),
        )}
      </datalist>
      <p className="text-muted-foreground">Saved in this browser</p>
      <div className="flex gap-3">
        <button type="button" className="text-primary" onClick={commit}>
          {draft.trim() ? "Save topic" : "Clear topic"}
        </button>
        <button type="button" onClick={() => setDraft(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
type Event = { id?: string; date: string; title: string; start_at?: string };
export function PracticeStrip({ events }: { events: Event[] }) {
  const { data, save } = usePractice();
  const upcoming = events
    .filter((e) => e.date >= day())
    .sort((a, b) => a.date.localeCompare(b.date));
  const next =
    upcoming.find((e) => e.id && e.id === data.countdown) || upcoming[0];
  const days = next ? daysUntil(next.date) : 0;
  const due = data.mistakes
    .filter((m) => m.due <= day())
    .sort((a, b) => a.due.localeCompare(b.due));
  const recent = data.attempts[0];
  const label = due.length
    ? due.length +
      " question" +
      (due.length === 1 ? "" : "s") +
      " ready for review"
    : recent
      ? "Practice " + recent.topic + " again"
      : "Try a short practice test";
  return (
    <div className="mb-4 grid gap-4 rounded-2xl border border-primary/25 bg-primary/[0.06] p-5 md:grid-cols-[1.4fr_1fr]">
      <div className="min-w-0">
        <p className="mb-2 text-xs font-medium text-primary">
          Suggested practice
        </p>
        <h2 className="break-words text-xl font-semibold">{label}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {due.length
            ? "Start with " +
              due[0].topic +
              ". Recall the answer before checking it."
            : recent
              ? "Last result · " + recent.correct + " / " + recent.total
              : "Choose a topic, set a timer and retry the questions you miss."}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
          <Link
            href={
              due.length
                ? "/practice?view=mistakes"
                : recent
                  ? "/practice?topic=" + encodeURIComponent(recent.topic)
                  : "/practice"
            }
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground"
          >
            {due.length ? "Review mistakes" : "Start practice"}
            <ArrowRight size={15} />
          </Link>
          <Link href="/practice?view=trials" className="text-primary">
            Log a trial
          </Link>
        </div>
      </div>
      <div className="min-w-0 border-t border-primary/20 pt-4 md:border-l md:border-t-0 md:pl-5 md:pt-0">
        <p className="flex items-center gap-2 text-xs font-medium text-primary">
          <Clock3 size={15} />
          Countdown
        </p>
        {next ? (
          <>
            <p className="mt-2 text-xl font-semibold">
              {days === 0
                ? "Today"
                : days === 1
                  ? "Tomorrow"
                  : days + " days left"}
            </p>
            <Link
              href={"/calendar?date=" + next.date}
              className="block truncate text-sm hover:underline"
            >
              {next.title} ·{" "}
              {new Date(next.date + "T12:00:00").toLocaleDateString()}
            </Link>
            <select
              aria-label="Countdown date"
              className="mt-3 w-full truncate rounded-xl border border-border bg-card p-2 text-xs"
              value={next.id === data.countdown ? data.countdown || "" : ""}
              onChange={(e) =>
                save((d) => ({ ...d, countdown: e.target.value }))
              }
            >
              <option value="">Next calendar entry</option>
              {upcoming
                .filter((e) => e.id)
                .map((e) => (
                  <option value={e.id} key={e.id}>
                    {e.title} · {e.date}
                  </option>
                ))}
            </select>
          </>
        ) : (
          <>
            <p className="my-3 text-sm text-muted-foreground">
              Add an exam, practice session or competition to start a countdown.
            </p>
            <Link href="/calendar" className="text-sm text-primary">
              Open calendar →
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
