import {GoalCoach} from "@/components/workspace-ai"
import {
  track,
  weekdays,
  taskItem,
  blankTask,
  type ReviewItem,
} from "@/lib/goal-tracking";
import { GoalBar, ReviewList, ReviewPicker } from "@/components/goal-review";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { authenticatedFetch, getStoredUser } from "@/lib/auth";
import { loadKits } from "@/lib/kit-store";

const URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
type GoalType = "habit" | "score" | "set" | "task";
type GoalLink = {
  metric?: import("@/lib/goal-tracking").Metric;
  weekdays?: number[];
  kind: "review" | "routine" | "file" | "set" | "grade" | "manual";
  items?: ReviewItem[];
  session_id?: string | null;
  item_id?: string | null;
  file_id?: string | null;
  match_key?: string | null;
};
type Goal = {
  id: string;
  user_id: string;
  title: string;
  type: GoalType;
  target_value: number;
  due_date: string | null;
  status: "active" | "paused" | "done" | "archived";
  link: GoalLink | null;
  confirmed_value: number | null;
  value_edited: boolean;
  completed_at: string | null;
  created_at: string;
};
type Activity = {
  id: string;
  kind: string;
  ref_id: string;
  day: string;
  count: number;
};
type Checkin = {
  id: string;
  user_id: string;
  goal_id: string;
  day: string;
  created_at: string;
};
type Session = {
  id: string;
  file_name: string | null;
  title?: string;
  type?: string;
  result: any;
  created_at: string;
};

type SetOption = {
  id: string;
  title: string;
  total: number;
  kind: "kit" | "creation";
  sessionId?: string;
  matchKey: string;
};
const headers = () => ({ apikey: KEY, "Content-Type": "application/json" });
const dayKey = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
const mondayDate = (date = new Date()) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
};
const dateLabel = (s: string) =>
  new Date(s + "T12:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

const readJson = async (r: Response) => {
  const raw = await r.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = { message: raw };
  }
  return { raw, body };
};

export default function GoalsPage({ goalId }: { goalId?: string } = {}) {
  useEffect(() => {
    if (goalId) window.scrollTo(0, 0);
  }, [goalId]);
  const user = getStoredUser();
  const [goals, setGoals] = useState<Goal[]>([]),
    [activity, setActivity] = useState<Activity[]>([]),
    [checkins, setCheckins] = useState<Checkin[]>([]),
    [sessions, setSessions] = useState<Session[]>([]),
    [sets, setSets] = useState<SetOption[]>([]);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [errorDetail, setErrorDetail] = useState("");
  const [formOpen, setFormOpen] = useState(false),
    [step, setStep] = useState<1 | 2>(1),
    [editing, setEditing] = useState<Goal | null>(null);
  const [title, setTitle] = useState(""),
    [type, setType] = useState<GoalType>("habit"),
    [target, setTarget] = useState("4"),
    [due, setDue] = useState("");
  const [unit, setUnit] = useState("%");
  const [lower, setLower] = useState(false);
  const measured = type === "score" && unit !== "%";
  const [items, setItems] = useState<ReviewItem[]>([]);
  const legacyDeck =
    type === "set" &&
    editing?.type === "set" &&
    editing.link?.kind !== "review";
  const review = type === "set" && !legacyDeck;

  const [copied, setCopied] = useState("");
  const [gradeEditor, setGradeEditor] = useState("");
  const [manualValues, setManualValues] = useState<Record<string, string>>({});

  const [schedule, setSchedule] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [archived, setArchived] = useState(false);

  const load = async () => {
    if (!user?.id) {
      setLoading(false);
      setError("Sign in to use Goals.");
      return;
    }
    setLoading(true);
    setError("");
    setErrorDetail("");
    try {
      const requests = await Promise.all([
        authenticatedFetch(
          URL +
            "/rest/v1/goals?select=*&user_id=eq." +
            encodeURIComponent(user.id) +
            "&order=created_at.desc",
          { headers: { apikey: KEY } },
        ),
        authenticatedFetch(
          URL +
            "/rest/v1/study_activity?select=id,kind,ref_id,day,count&user_id=eq." +
            encodeURIComponent(user.id),
          { headers: { apikey: KEY } },
        ),
        authenticatedFetch(
          URL +
            "/rest/v1/goal_checkins?select=id,user_id,goal_id,day,created_at&user_id=eq." +
            encodeURIComponent(user.id),
          { headers: { apikey: KEY } },
        ),
        authenticatedFetch(
          URL +
            "/rest/v1/assistant_sessions?select=id,file_name,title,type,result,created_at&user_id=eq." +
            encodeURIComponent(user.id) +
            "&order=created_at.desc",
          { headers: { apikey: KEY } },
        ),
      ]);
      const results = await Promise.all(requests.map(readJson));
      const failed = requests.findIndex((x) => !x.ok);
      if (failed >= 0) {
        const f = results[failed].body || {};
        throw Object.assign(
          new Error(f.message || f.details || "Could not load goals."),
          {
            status: requests[failed].status,
            body: results[failed].raw,
            supabaseError: f,
          },
        );
      }
      setGoals(Array.isArray(results[0].body) ? results[0].body : []);
      setActivity(Array.isArray(results[1].body) ? results[1].body : []);
      setCheckins(Array.isArray(results[2].body) ? results[2].body : []);
      setSessions(Array.isArray(results[3].body) ? results[3].body : []);

      const kitRows: any[] = await loadKits().catch(() => []);
      const kitOptions: SetOption[] = (Array.isArray(kitRows) ? kitRows : [])
        .filter(
          (k) => k?.id && Array.isArray(k.flashcards) && k.flashcards.length,
        )
        .map((k) => ({
          id: String(k.id),
          title: String(k.title || k.name || "Flashcard set"),
          total: k.flashcards.length,
          kind: "kit",
          matchKey: String(k.id),
        }));
      const creationOptions: SetOption[] = [];
      for (const s of (Array.isArray(results[3].body)
        ? results[3].body
        : []) as Session[]) {
        const creations = Array.isArray(s.result?.creations)
          ? s.result.creations
          : [];
        for (const c of creations) {
          const data = c?.data || c?.content || c;
          const cards = Array.isArray(data?.flashcards)
            ? data.flashcards
            : Array.isArray(c?.flashcards)
              ? c.flashcards
              : [];
          if (cards.length) {
            const kitId = String(
              data?.kitId ||
                data?.studyKitId ||
                data?.kit_id ||
                data?.id ||
                c.id ||
                c.creationId ||
                s.id,
            );
            creationOptions.push({
              id: kitId,
              title: String(
                c.title || data?.title || s.title || "Flashcard set",
              ),
              total: cards.length,
              kind: "creation",
              sessionId: s.id,
              matchKey: kitId,
            });
          }
        }
      }
      const all = [...kitOptions, ...creationOptions];
      setSets(all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i));
    } catch (e) {
      const f = e as any;
      console.error("[Flexus] Goals load failed", {
        status: f.status ?? null,
        responseBody: f.body ?? null,
        supabaseError: f.supabaseError ?? null,
        validationReason: f.message || "Unable to load Goals.",
      });
      setError("Could not load Goals.");
      setErrorDetail(
        String(f.message || "Check the Supabase table and policies.").slice(
          0,
          200,
        ),
      );
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [user?.id]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user?.id]);

  const currentWeek = mondayDate(),
    today = dayKey(new Date());
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(currentWeek);
    d.setDate(d.getDate() + i);
    return dayKey(d);
  });
  const activityDaySet = useMemo(() => {
    const days = new Set(activity.map((a) => a.day));
    for (const session of sessions) {
      if (
        session.type === "grade" &&
        session.result?.gradeResult?.score !== null &&
        session.result?.gradeResult?.score !== undefined &&
        Number.isFinite(Number(session.result.gradeResult.score))
      )
        days.add(dayKey(new Date(session.created_at)));
      if (
        session.type === "create" &&
        (session.result?.createdKitId ||
          session.result?.generatedType ||
          session.result?.generatedInteractiveHtml ||
          (Array.isArray(session.result?.creations) &&
            session.result.creations.length))
      )
        days.add(dayKey(new Date(session.created_at)));
    }
    return days;
  }, [activity, sessions]);
  const toggleCheckin = async (goal: Goal, day: string) => {
    if (
      goal.status !== "active" ||
      day > today ||
      (!goal.link?.weekdays && activityDaySet.has(day))
    )
      return;
    const existing = checkins.find(
      (c) => c.goal_id === goal.id && c.day === day,
    );
    const snapshot = checkins;
    setError("");
    setErrorDetail("");
    if (existing)
      setCheckins((prev) => prev.filter((c) => c.id !== existing.id));
    else
      setCheckins((prev) => [
        ...prev,
        {
          id: "optimistic:" + goal.id + ":" + day,
          user_id: user!.id,
          goal_id: goal.id,
          day,
          created_at: new Date().toISOString(),
        },
      ]);
    try {
      const response = await authenticatedFetch(
        URL +
          "/rest/v1/goal_checkins" +
          (existing
            ? "?goal_id=eq." +
              encodeURIComponent(goal.id) +
              "&day=eq." +
              encodeURIComponent(day) +
              "&user_id=eq." +
              encodeURIComponent(user!.id)
            : ""),
        {
          method: existing ? "DELETE" : "POST",
          headers: { ...headers(), Prefer: "return=representation" },
          ...(existing
            ? {}
            : {
                body: JSON.stringify({
                  user_id: user!.id,
                  goal_id: goal.id,
                  day,
                }),
              }),
        },
      );
      if (!response.ok) {
        const raw = await response.text();
        let detail: any = { message: raw };
        try {
          detail = JSON.parse(raw);
        } catch {}
        throw Object.assign(
          new Error(
            detail.message || detail.details || "Could not save check-in.",
          ),
          { status: response.status, raw, detail },
        );
      }
      if (!existing) {
        const rows = await response.json().catch(() => []);
        setCheckins((prev) => [
          ...prev.filter((c) => c.id !== "optimistic:" + goal.id + ":" + day),
          ...(Array.isArray(rows) && rows.length ? rows : []),
        ]);
      }
    } catch (err) {
      const e = err as any;
      console.error("[Flexus] Habit check-in failed", {
        status: e.status ?? null,
        responseBody: e.raw ?? null,
        supabaseError: e.detail ?? null,
      });
      setCheckins(snapshot);
      setError("Could not save that check-in.");
      setErrorDetail(String(e.message || "Please try again.").slice(0, 180));
    }
  };
  const setFor = (goal: Goal) => sets.find((s) => s.id === goal.link?.item_id);
  const deletedLink = (goal: Goal) =>
    Boolean(goal.link?.kind === "set" && !setFor(goal));

  const summary = (g: Goal) =>
    track(
      g,
      weekDays,
      today,
      activityDaySet,
      checkins,
      sessions,
      activity,
      deletedLink(g),
    );
  const progress = (g: Goal) => summary(g).p;
  const createNew = () => {
    setError("");
    setErrorDetail("");
    setEditing(null);
    setStep(1);
    setTitle("");
    setType("habit");
    setTarget("4");
    setDue("");
    setItems([]);

    setFormOpen(true);
  };
  const chooseType = (v: GoalType) => {
    setUnit("%");
    setLower(false);
    setType(v);
    setTitle("");
    setSchedule([]);
    setError("");
    setStep(2);
    setTarget(
      v === "habit" ? "4" : v === "score" ? "90" : v === "set" ? "20" : "1",
    );
    setDue("");
    setItems(v === "set" ? [blankTask()] : []);
  };
  const openEdit = (g: Goal) => {
    setSchedule(g.link?.weekdays || []);
    setError("");
    setErrorDetail("");
    setEditing(g);
    requestAnimationFrame(() =>
      document
        .getElementById("goal-editor")
        ?.scrollIntoView({ block: "start" }),
    );
    setStep(2);
    setTitle(g.type === "score" ? g.link?.match_key || g.title : g.title);
    setType(g.type === "task" ? "set" : g.type);
    setUnit(g.link?.metric?.unit || "%");
    setLower(!!g.link?.metric?.lower);
    setTarget(String(g.link?.metric?.target ?? g.target_value));
    setDue(g.due_date || "");
    setItems(
      g.type === "task"
        ? [blankTask(g.title)]
        : (g.link?.items || []).map(taskItem),
    );

    setFormOpen(true);
  };

  const selectedSet = editing ? setFor(editing) : undefined;
  const makeLink = (): GoalLink | null => {
    if (type === "habit") return { kind: "routine", weekdays: schedule };
    if (type === "score")
      return {
        kind: "manual",
        match_key: title.trim(),
        metric: measured ? { unit, lower, target: Number(target) } : undefined,
      };
    if (legacyDeck) return editing?.link ?? null;
    if (review && items.length && items.every((x) => x.name.trim()))
      return {
        kind: "review",
        items: items.map((x) => ({ ...x, name: x.name.trim() })),
      };
    return null;
  };

  const repeat =
    schedule.length === 7
      ? "every day"
      : schedule.map((i) => weekdays[i]).join(", ");
  const preview =
    type === "habit"
      ? schedule.length
        ? "Check in " +
          repeat +
          " each week. Only your check-ins for this routine count."
        : "Pick the days you plan to do this routine."
      : type === "score"
        ? measured
          ? "Aim for " +
            target +
            " " +
            unit +
            (lower ? " or less." : " or more.")
          : "Aim for " +
            (target || "…") +
            "%. Enter your grade here when you get it back."
        : review
          ? items.length +
            (items.length === 1 ? " task" : " tasks") +
            (due ? " due " + dateLabel(due) : "") +
            ". Check each one off as you finish."
          : "Review " + target + " different flashcards. Repeats count once.";
  const saveGoal = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setErrorDetail("");
    if (!user?.id || !title.trim()) return;

    const n = review
      ? items.length
      : type === "habit"
        ? schedule.length
        : Number(target);
    if (
      measured
        ? !Number.isFinite(n) || n <= 0
        : !Number.isInteger(n) || n < 1 || (type === "score" && n > 100)
    ) {
      setError("Choose a valid target.");
      return;
    }

    const link = makeLink();
    if (type === "set" && !link) {
      setError("Name each task to continue.");
      return;
    }
    if (type === "set" && link?.kind === "set") {
      const selected = sets.find((item) => item.id === link.item_id);
      if (selected && n > selected.total) {
        setError("Your target is larger than this flashcard set.");
        setErrorDetail(
          "Choose a target of " + selected.total + " cards or fewer.",
        );
        return;
      }
    }
    const preserveEdited = Boolean(
      editing?.value_edited &&
      ((type === "score" && (editing.link?.metric?.unit || "%") === unit) ||
        legacyDeck),
    );

    const body = {
      user_id: user.id,
      title: title.trim(),
      type,
      // Percentage-only database column. Measurement goals store the actual threshold in link.metric.
      target_value: measured ? 100 : n,
      due_date: review && due ? due : null,
      status: editing?.status || "active",
      link,
      confirmed_value: preserveEdited ? (editing?.confirmed_value ?? 0) : 0,
      value_edited: preserveEdited,
    };

    setSaving(true);
    try {
      const response = await authenticatedFetch(
        URL +
          "/rest/v1/goals" +
          (editing ? "?id=eq." + encodeURIComponent(editing.id) : ""),
        {
          method: editing ? "PATCH" : "POST",
          headers: { ...headers(), Prefer: "return=representation" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const raw = await response.text();
        let data: any = { message: raw };
        try {
          data = JSON.parse(raw);
        } catch {}
        console.error("[Flexus] Goal save failed", {
          status: response.status,
          responseBody: raw,
          supabaseError: data,
          validationReason: data.message || "Supabase rejected the goal.",
        });
        setError("Could not save this goal.");
        setErrorDetail(
          String(
            data.message || data.code || "Supabase rejected the request.",
          ).slice(0, 200),
        );
        return;
      }
      setGradeEditor("");
      setManualValues({});
      setArchived(false);
      setFormOpen(false);
      setEditing(null);
      await load();
    } catch (err) {
      console.error("[Flexus] Goal save failed", {
        status: null,
        responseBody: null,
        supabaseError: null,
        validationReason: String(err),
      });
      setError("Could not save this goal.");
      setErrorDetail(String(err).slice(0, 200));
    } finally {
      setSaving(false);
    }
  };

  const [pending, setPending] = useState<string[]>([]);
  async function mutate(g: Goal, patch?: Partial<Goal>) {
    if (pending.includes(g.id)) return;
    setPending((ids) => [...ids, g.id]);
    setError("");
    setErrorDetail("");
    const replace = (row: Goal) =>
      setGoals((all) => all.map((x) => (x.id === row.id ? row : x)));
    if (patch) replace({ ...g, ...patch });
    try {
      const r = await authenticatedFetch(
        URL + "/rest/v1/goals?id=eq." + encodeURIComponent(g.id),
        {
          method: patch ? "PATCH" : "DELETE",
          headers: headers(),
          body: JSON.stringify(patch),
        },
      );
      if (!r.ok) throw Error("Please try again.");
      if (patch?.value_edited && g.type === "score") setGradeEditor("");
      if (!patch) setGoals((all) => all.filter((x) => x.id !== g.id));
    } catch {
      replace(g);
      setError(
        "Could not save that change. Check your connection and try again.",
      );
    } finally {
      setPending((ids) => ids.filter((id) => id !== g.id));
    }
  }
  const update = mutate;
  const remove = (g: Goal) => {
    if (window.confirm("Delete this goal permanently?")) void mutate(g);
  };
  const switchManual = (g: Goal) =>
    void update(g, {
      link: { kind: "manual" },
      confirmed_value: progress(g),
      value_edited: true,
    });
  const planHref = (g: Goal) =>
    "/assistant?tab=create&prompt=" +
    encodeURIComponent(
      "Help me make a plan for this goal: " +
        g.title +
        ". Type: " +
        (g.link?.kind === "review"
          ? "Tasks: " + g.link.items?.map((x) => taskItem(x).name).join(", ")
          : g.type) +
        ". Target: " +
        g.target_value +
        ". Current progress: " +
        progress(g) +
        ". Due: " +
        (g.due_date || "none") +
        ".",
    );

  const stepOne = [
    {
      type: "habit" as const,
      name: "Habit",
      desc: "Pick weekdays and check off a repeating routine.",
      example: "Example: Practice Spanish on Mon, Wed and Fri.",
    },
    {
      type: "score" as const,
      name: "Score",
      desc: "Set a grade or practice target and enter your own result.",
      example: "Example: Get 85% on a math test.",
    },
    {
      type: "set" as const,
      name: "Tasks",
      desc: "Make a checklist. Each task can have a file or document.",
      example: "Example: Read chapter 3 and finish the worksheet.",
    },
  ];

  const selected = goals.find((g) => g.id === goalId);
  const visible = goalId
    ? selected && !formOpen
      ? [selected]
      : []
    : formOpen && step === 2 && (type === "score" || type === "set")
      ? []
      : goals.filter((g) =>
          archived ? g.status === "archived" : g.status !== "archived",
        );
  const input =
    "w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm";
  const action = "text-sm font-medium text-primary hover:underline";
  return (
    <div
      className={
        "mx-auto w-full px-5 py-8 sm:px-8 " +
        (goalId ? "max-w-3xl" : "max-w-6xl")
      }
    >
      {goalId ? (
        <header className="mb-5">
          <Link className={action} href="/goals">
            ← All goals
          </Link>
          <h1 className="mt-4 break-words text-3xl font-semibold">
            {selected?.title || "Goal details"}
          </h1>
        </header>
      ) : (
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[.18em] text-muted-foreground">
              Workspace
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">
              Goals
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Choose something to work toward, then see what counts and what to
              do next.
            </p>
          </div>
          <button
            disabled={!user?.id || formOpen}
            onClick={createNew}
            className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            New goal
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm"
        >
          {error}
          <p className="mt-1 text-xs text-muted-foreground">{errorDetail}</p>
          <button
            className="mt-2 underline"
            onClick={() => {
              setError("");
              setErrorDetail("");
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {formOpen && (
        <section
          id="goal-editor"
          className="scroll-mt-16 mb-6 rounded-xl border border-border bg-card p-5"
        >
          {step === 1 ? (
            <>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold">Choose a goal type</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Pick the one that matches what you want to do.
                  </p>
                </div>
                <button
                  onClick={() => setFormOpen(false)}
                  className="text-sm text-muted-foreground"
                >
                  Cancel
                </button>
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                {stepOne.map((item) => (
                  <button
                    key={item.type}
                    onClick={() => chooseType(item.type)}
                    className="rounded-xl border border-border bg-background p-5 text-left transition hover:border-primary hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="block text-lg font-semibold">
                      {item.name}
                    </span>
                    <span className="mt-2 block text-sm text-muted-foreground">
                      {item.desc}
                    </span>
                    <span className="mt-3 block text-sm font-medium">
                      {item.example}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <form onSubmit={saveGoal} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2 flex items-center justify-between">
                <div>
                  {!editing && (
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="text-xs text-primary"
                    >
                      Back
                    </button>
                  )}
                  <h2 className="mt-1 text-lg font-semibold">
                    {editing ? "Edit" : "New"}{" "}
                    {review
                      ? "task list"
                      : (legacyDeck ? "flashcard" : type) + " goal"}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="text-sm text-muted-foreground"
                >
                  Cancel
                </button>
              </div>
              <label className="grid gap-2 text-sm sm:col-span-2">
                {type === "habit"
                  ? "What will you do?"
                  : type === "task"
                    ? "What needs to get done?"
                    : type === "score"
                      ? "Assignment or practice name"
                      : review
                        ? "Task list name"
                        : "Goal name"}
                <input
                  className={input}
                  required
                  pattern=".*\S.*"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    {
                      habit: "Practice Spanish for 15 minutes",
                      score: "Algebra midterm",
                      task: "Submit my lab report",
                      set: "Biology exam prep",
                    }[type]
                  }
                />
              </label>
              {type === "habit" && (
                <fieldset className="sm:col-span-2">
                  <legend className="mb-2 text-sm">Repeat on</legend>
                  <div className="flex flex-wrap gap-2">
                    {weekdays.map((day, i) => (
                      <button
                        type="button"
                        key={day}
                        aria-pressed={schedule.includes(i)}
                        className="rounded-lg border px-3 py-2 text-sm aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                        onClick={() =>
                          setSchedule(
                            schedule.includes(i)
                              ? schedule.filter((x) => x !== i)
                              : [...schedule, i].sort(),
                          )
                        }
                      >
                        {day}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={action + " mt-3"}
                    onClick={() =>
                      setSchedule(
                        schedule.length === 7 ? [] : [0, 1, 2, 3, 4, 5, 6],
                      )
                    }
                  >
                    {schedule.length === 7 ? "Clear days" : "Every day"}
                  </button>
                  {editing && !editing.link?.weekdays && (
                    <p>
                      Saving switches this habit from automatic study credit to
                      scheduled check-ins.
                    </p>
                  )}
                </fieldset>
              )}
              {review && user && (
                <ReviewPicker
                  userId={user.id}
                  items={items}
                  onChange={setItems}
                />
              )}
              {type === "score" && (
                <>
                  <label className="grid gap-2 text-sm">
                    Unit
                    <select
                      className={input}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                    >
                      {[
                        "%",
                        "points",
                        "seconds",
                        "minutes",
                        "cm",
                        "m",
                        "grams",
                        "errors",
                      ].map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </label>
                  {measured && (
                    <label className="grid gap-2 text-sm">
                      Goal direction
                      <select
                        value={lower ? "lower" : "higher"}
                        className={input}
                        onChange={(e) => setLower(e.target.value === "lower")}
                      >
                        <option value="higher">At least</option>
                        <option value="lower">At most</option>
                      </select>
                    </label>
                  )}
                  {editing?.value_edited &&
                    (editing.link?.metric?.unit || "%") !== unit && (
                      <p className="text-sm">
                        Changing units will clear your previous result.
                      </p>
                    )}
                </>
              )}
              {(type === "score" || legacyDeck) && (
                <label className="grid gap-2 text-sm">
                  {type === "score"
                    ? measured
                      ? "Target (" + unit + ")"
                      : "Target score (%)"
                    : "Unique cards to review"}
                  <input
                    className={input}
                    type="number"
                    required
                    min={measured ? 0.001 : 1}
                    step={measured ? 0.001 : 1}
                    max={
                      measured
                        ? undefined
                        : type === "score"
                          ? 100
                          : selectedSet?.total
                    }
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  />
                </label>
              )}
              {review && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">List due date (optional)</span>
                  <input
                    type="date"
                    min={
                      editing?.due_date && editing.due_date < today
                        ? editing.due_date
                        : today
                    }
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                    className="rounded-lg border border-border bg-background px-3 py-2"
                  />
                  <span className="text-xs text-muted-foreground">
                    This date applies to the entire checklist.
                  </span>
                </label>
              )}
              <div className="sm:col-span-2 rounded-lg border border-border bg-background p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Goal preview
                </p>
                <p className="mt-1 text-sm [overflow-wrap:anywhere]">
                  {title.trim() ? title.trim() + ". " : ""}
                  {preview}
                </p>
              </div>
              <button
                disabled={
                  saving ||
                  !title.trim() ||
                  (type === "habit" && !schedule.length) ||
                  (type === "set" && !makeLink())
                }
                className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
              >
                {saving ? "Saving…" : editing ? "Save changes" : "Create goal"}
              </button>
            </form>
          )}
        </section>
      )}
      {!goalId && !formOpen && (
        <button
          className={action + " mb-4"}
          onClick={() => setArchived(!archived)}
        >
          {archived
            ? "Back to goals"
            : "Archived (" +
              goals.filter((g) => g.status === "archived").length +
              ")"}
        </button>
      )}
      {loading ? (
        <p>Loading goals…</p>
      ) : goalId && formOpen ? null : goalId && !selected && !error ? (
        <p>This goal is unavailable. It may have been deleted.</p>
      ) : !visible.length ? (
        <p className="text-muted-foreground">
          {error
            ? ""
            : archived
              ? "No archived goals."
              : formOpen
                ? ""
                : "Start with one small goal. Choose New goal to get started."}
        </p>
      ) : (
        <div className={goalId ? "grid gap-4" : "grid gap-4 lg:grid-cols-2"}>
          {visible.map((g) => {
            const archived = g.status === "archived";
            const {
              p,
              status,
              reason,
              scores,
              planned,
              checked,
              target,
              barValue,
              met,
            } = summary(g);
            const active = g.status === "active",
              done = g.status === "done";
            const manual = g.link?.kind === "manual";
            const metric = g.link?.metric;
            const list =
              g.link?.kind === "review"
                ? g.link.items?.map(taskItem)
                : undefined;

            const simplified = g.type === "score" || g.type === "set";
            const value =
              manualValues[g.id] ?? (g.value_edited ? String(p) : "");
            const changeStatus = (status: Goal["status"]) => {
              void update(g, {
                status,
                completed_at:
                  status === "done" ? new Date().toISOString() : null,
              });
            };
            return (
              <article
                onClick={(e) => {
                  if (
                    !goalId &&
                    !(e.target as Element).closest(
                      "a,button,label,input,select,details,summary,form",
                    ) &&
                    !window.getSelection()?.toString()
                  )
                    e.currentTarget
                      .querySelector<HTMLAnchorElement>("h2 a")
                      ?.click();
                }}
                style={{ cursor: goalId ? undefined : "pointer" }}
                aria-busy={pending.includes(g.id)}
                inert={pending.includes(g.id)}
                key={g.id}
                className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-5 text-sm [overflow-wrap:anywhere]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {g.type === "set" && !list
                      ? "Flashcard set"
                      : g.type === "task"
                        ? "Tasks"
                        : stepOne.find((x) => x.type === g.type)?.name}
                  </span>
                  {archived ? (
                    <button
                      className={action}
                      onClick={() => changeStatus("active")}
                    >
                      Restore
                    </button>
                  ) : (
                    <span
                      className={
                        simplified
                          ? "rounded-full bg-blue-500/10 px-3 py-1 text-xs font-medium text-blue-600 dark:text-blue-400"
                          : "rounded-full bg-secondary px-3 py-1"
                      }
                    >
                      {status}
                    </span>
                  )}
                </div>
                {!goalId && (
                  <h2 className="text-lg font-semibold">
                    <Link
                      href={"/goals/" + encodeURIComponent(g.id)}
                      className="flex items-center justify-between gap-2 hover:text-primary"
                    >
                      <span>{g.title}</span>
                      <span aria-hidden="true" className="text-primary">
                        →
                      </span>
                    </Link>
                  </h2>
                )}
                {goalId && !archived && <GoalCoach goal={g}/>}
                {!archived && (
                  <>
                    {g.type === "habit" && (
                      <>
                        <p>
                          {p} of {target}{" "}
                          {g.link?.weekdays
                            ? "scheduled check-ins"
                            : "study days"}{" "}
                          · {dateLabel(weekDays[0])} – {dateLabel(weekDays[6])}
                        </p>
                        <div className="grid grid-cols-7 gap-1">
                          {weekDays.map((d, i) => {
                            const automatic =
                                !g.link?.weekdays && activityDaySet.has(d),
                              on = checked.includes(d),
                              scheduled = planned.includes(d);
                            return (
                              <button
                                key={d}
                                aria-pressed={on}
                                aria-label={
                                  weekdays[i] +
                                  " " +
                                  dateLabel(d) +
                                  (automatic
                                    ? ", automatic"
                                    : !scheduled
                                      ? ", rest day"
                                      : "")
                                }
                                disabled={
                                  !active ||
                                  !scheduled ||
                                  automatic ||
                                  d > today
                                }
                                onClick={() => void toggleCheckin(g, d)}
                                className={
                                  "rounded-lg py-2 text-xs " +
                                  (on
                                    ? "bg-primary text-primary-foreground"
                                    : !scheduled
                                      ? "opacity-40"
                                      : d === today
                                        ? "border border-primary bg-primary/10"
                                        : "bg-secondary disabled:opacity-50")
                                }
                              >
                                {weekdays[i]}
                                <span className="block mt-1">
                                  {on
                                    ? "✓"
                                    : !scheduled
                                      ? "—"
                                      : Number(d.slice(-2))}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {g.link?.weekdays
                            ? "Tap a scheduled day to check in or undo. Dashes are rest days."
                            : "Grading, creating materials and reviewing cards count automatically. Tap a day to add a check-in."}
                        </p>
                      </>
                    )}
                    {g.type === "task" && (
                      <>
                        <p>
                          {g.due_date
                            ? "Due " + dateLabel(g.due_date)
                            : "No deadline"}
                        </p>
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={!active && !done}
                            checked={done}
                            onChange={() =>
                              changeStatus(done ? "active" : "done")
                            }
                          />
                          {done ? "Task completed" : "Mark task done"}
                        </label>
                      </>
                    )}
                    {g.type === "score" && (
                      <>
                        {g.link?.match_key && g.link.match_key !== g.title && (
                          <p>{g.link.match_key}</p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-base">
                            Target {metric ? (metric.lower ? "≤ " : "≥ ") : ""}
                            {target}
                            {metric ? " " + metric.unit : "%"}
                          </strong>
                          <span className="font-semibold text-blue-600 dark:text-blue-400">
                            {g.value_edited
                              ? metric
                                ? "Result " + p + " " + metric.unit
                                : "Your grade " + p + "%"
                              : metric
                                ? "No result yet"
                                : "No grade yet"}
                          </span>
                        </div>
                        {!g.value_edited && scores.length > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Previously matched grade:{" "}
                            {Math.max(...scores.map((s) => s.score))}%. Enter a
                            grade below to count it.
                          </p>
                        )}
                      </>
                    )}
                    {list && (
                      <>
                        <p>
                          {p} of {list.length} complete
                          {g.due_date ? " · Due " + dateLabel(g.due_date) : ""}
                        </p>
                        <button
                          className={action}
                          onClick={async () => {
                            const text = [
                              g.title +
                                (g.due_date ? " · Due " + g.due_date : ""),
                              ...list.map(
                                (x) =>
                                  (x.reviewed ? "[x] " : "[ ] ") +
                                  x.name +
                                  (x.assignee ? " — " + x.assignee : ""),
                              ),
                            ].join("\n");
                            try {
                              await navigator.clipboard.writeText(text);
                              setCopied(g.id);
                              setTimeout(() => setCopied(""), 2500);
                            } catch {
                              window.prompt("Copy your checklist", text);
                            }
                          }}
                        >
                          {copied === g.id ? "Copied" : "Copy checklist"}
                        </button>
                        <ReviewList
                          items={list}
                          active={active}
                          onChange={(items) =>
                            void update(g, { link: { kind: "review", items } })
                          }
                        />
                      </>
                    )}
                    {g.type === "set" && !list && (
                      <p>
                        {manual
                          ? "Manual entry"
                          : setFor(g)?.title || "Set unavailable"}{" "}
                        · {p} of {target} unique cards reviewed
                      </p>
                    )}
                    {(g.type === "score" || g.type === "set") && (
                      <GoalBar target={target} value={barValue} />
                    )}
                    {active &&
                      ((g.type === "score" &&
                        (!g.value_edited || gradeEditor === g.id)) ||
                        (manual && g.type === "set")) && (
                        <form
                          className="flex flex-wrap items-end gap-3 [&>label]:flex-1 [&>label]:min-w-28 [&_input]:mt-2 [&_input]:h-11"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void update(g, {
                              ...(g.type === "score"
                                ? {
                                    link: {
                                      kind: "manual" as const,
                                      metric,
                                      match_key: g.link?.match_key || g.title,
                                    },
                                  }
                                : {}),
                              confirmed_value: Number(value),
                              value_edited: true,
                            });
                          }}
                        >
                          <label>
                            {g.type === "score"
                              ? metric
                                ? "Result (" + metric.unit + ")"
                                : "Your grade (%)"
                              : "Cards reviewed"}
                            <input
                              required
                              type="number"
                              min={0}
                              max={
                                !metric && g.type === "score" ? 100 : undefined
                              }
                              step={
                                metric ? 0.001 : g.type === "score" ? 0.01 : 1
                              }
                              className={input}
                              value={value}
                              onChange={(e) =>
                                setManualValues({
                                  ...manualValues,
                                  [g.id]: e.target.value,
                                })
                              }
                            />
                          </label>
                          <button
                            disabled={
                              !value.trim() ||
                              (g.value_edited && Number(value) === p)
                            }
                            className="shrink-0 rounded-xl bg-blue-600 px-4 py-2.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            {g.type === "score"
                              ? g.value_edited
                                ? metric
                                  ? "Update result"
                                  : "Update grade"
                                : metric
                                  ? "Save result"
                                  : "Save grade"
                              : "Save progress"}
                          </button>
                        </form>
                      )}
                    {active && deletedLink(g) && (
                      <button
                        className={action}
                        onClick={() => switchManual(g)}
                      >
                        Switch to manual tracking
                      </button>
                    )}
                    <p className="text-muted-foreground">{reason}</p>
                    {simplified ? (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-2">
                        {done ? (
                          <button
                            className={action}
                            onClick={() => changeStatus("active")}
                          >
                            Reopen
                          </button>
                        ) : (
                          <>
                            {active && met && (
                              <button
                                className="rounded-full bg-blue-600 px-4 py-2 text-white hover:bg-blue-700"
                                onClick={() => changeStatus("done")}
                              >
                                Mark done
                              </button>
                            )}
                            {active && g.type === "score" && g.value_edited && (
                              <button
                                className={action}
                                onClick={() => {
                                  setManualValues({
                                    ...manualValues,
                                    [g.id]: String(p),
                                  });
                                  setGradeEditor(
                                    gradeEditor === g.id ? "" : g.id,
                                  );
                                }}
                              >
                                {gradeEditor === g.id
                                  ? "Cancel"
                                  : metric
                                    ? "Edit result"
                                    : "Edit grade"}
                              </button>
                            )}
                            {!(
                              active &&
                              g.type === "score" &&
                              g.value_edited
                            ) && (
                              <button
                                className={action}
                                onClick={() => openEdit(g)}
                              >
                                Edit goal
                              </button>
                            )}{" "}
                          </>
                        )}
                        <details className="ml-auto relative">
                          <summary className="cursor-pointer rounded-full px-2 py-3 text-muted-foreground">
                            More
                          </summary>
                          <div
                            className="absolute right-0 bottom-full z-10 grid w-40 rounded-2xl border border-border bg-card p-2 shadow-lg [&>*]:rounded-xl [&>*]:px-3 [&>*]:py-2 [&>*]:text-left [&>*:hover]:bg-blue-500/10"
                            onClick={(e) =>
                              e.currentTarget
                                .closest("details")
                                ?.removeAttribute("open")
                            }
                          >
                            {!done && (
                              <>
                                {active &&
                                  g.type === "score" &&
                                  g.value_edited && (
                                    <button onClick={() => openEdit(g)}>
                                      Edit goal
                                    </button>
                                  )}
                                <Link href={planHref(g)}>Make a plan</Link>
                                <button
                                  onClick={() =>
                                    changeStatus(active ? "paused" : "active")
                                  }
                                >
                                  {active ? "Pause" : "Resume"}
                                </button>
                              </>
                            )}
                            <button onClick={() => changeStatus("archived")}>
                              Archive
                            </button>
                          </div>
                        </details>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-4 border-t pt-3">
                        {done ? (
                          <button
                            className={action}
                            onClick={() => changeStatus("active")}
                          >
                            Reopen
                          </button>
                        ) : (
                          <>
                            <button
                              className={action}
                              onClick={() => openEdit(g)}
                            >
                              Edit goal
                            </button>
                            <Link className={action} href={planHref(g)}>
                              Make a plan
                            </Link>
                            <button
                              className={action}
                              onClick={() =>
                                changeStatus(active ? "paused" : "active")
                              }
                            >
                              {active ? "Pause" : "Resume"}
                            </button>
                          </>
                        )}
                        <button
                          className="text-muted-foreground"
                          onClick={() => changeStatus("archived")}
                        >
                          Archive
                        </button>
                      </div>
                    )}
                  </>
                )}
                {archived && (
                  <button
                    className="text-destructive"
                    onClick={() => void remove(g)}
                  >
                    Delete permanently
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
