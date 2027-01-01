import { track, weekdays } from "@/lib/goal-tracking";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { authenticatedFetch, getStoredUser } from "@/lib/auth";
import { loadKits } from "@/lib/kit-store";

const URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
type GoalType = "habit" | "score" | "set" | "task";
type GoalLink = {
  weekdays?: number[];
  kind: "routine" | "file" | "set" | "grade" | "manual";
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
type FileItem = { id: string; name: string; created_at: string };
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
const norm = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, " ");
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

export default function GoalsPage() {
  const user = getStoredUser();
  const [goals, setGoals] = useState<Goal[]>([]),
    [activity, setActivity] = useState<Activity[]>([]),
    [checkins, setCheckins] = useState<Checkin[]>([]),
    [sessions, setSessions] = useState<Session[]>([]),
    [files, setFiles] = useState<FileItem[]>([]),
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
  const [linkMode, setLinkMode] = useState<"none" | "file" | "set" | "name">(
      "none",
    ),
    [linkValue, setLinkValue] = useState(""),
    [assignmentName, setAssignmentName] = useState("");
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
        authenticatedFetch(
          URL +
            "/rest/v1/files?select=id,name,created_at&owner_id=eq." +
            encodeURIComponent(user.id) +
            "&order=created_at.desc&limit=500",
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
      setFiles(Array.isArray(results[4].body) ? results[4].body : []);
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
    setLinkMode("none");
    setLinkValue("");
    setAssignmentName("");
    setFormOpen(true);
  };
  const chooseType = (v: GoalType) => {
    setType(v);
    setTitle("");
    setSchedule([]);
    setError("");
    setStep(2);
    setTarget(
      v === "habit" ? "4" : v === "score" ? "90" : v === "set" ? "20" : "1",
    );
    setDue("");
    setLinkMode("none");
    setLinkValue("");
    setAssignmentName("");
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
    setTitle(g.title);
    setType(g.type);
    setTarget(String(g.target_value));
    setDue(g.due_date || "");
    setLinkMode(
      g.link?.kind === "set"
        ? "set"
        : g.link?.kind === "file"
          ? "file"
          : g.link?.kind === "grade"
            ? "name"
            : "none",
    );
    setLinkValue(g.link?.item_id || g.link?.file_id || "");
    setAssignmentName(g.link?.match_key || "");
    setFormOpen(true);
  };

  const selectedSet = sets.find((item) => item.id === linkValue);
  const assignment =
    linkMode === "file"
      ? files.find((f) => f.id === linkValue)?.name
      : assignmentName.trim();
  const fileLabel = (f: FileItem) =>
    files.some((other) => other.id !== f.id && other.name === f.name)
      ? f.name +
        " · " +
        new Date(f.created_at).toLocaleString() +
        " · #" +
        f.id.slice(-6)
      : f.name;
  const makeLink = (): GoalLink | null => {
    if (type === "habit") return { kind: "routine", weekdays: schedule };
    if (type === "score" && assignment) {
      if (linkMode === "file")
        return { kind: "file", file_id: linkValue, match_key: assignment };
      return {
        kind: linkMode === "name" ? "grade" : "manual",
        match_key: assignment,
      };
    }
    if (type === "set" && linkMode === "set" && selectedSet)
      return {
        kind: "set",
        item_id: selectedSet.id,
        session_id: selectedSet.sessionId,
        match_key: selectedSet.matchKey,
      };
    if (
      type === "set" &&
      editing?.link?.kind === "manual" &&
      linkMode === "none"
    )
      return editing.link;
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
        ? assignment
          ? "Reach " +
            target +
            "% on " +
            assignment +
            ". " +
            (linkMode === "none"
              ? "Enter your result here when graded."
              : linkMode === "file"
                ? "Only new grades from this exact file count."
                : "Grades saved since goal creation with this name count. The best score wins.")
          : "Choose or name the assignment to track."
        : type === "set"
          ? selectedSet
            ? "Flip " +
              target +
              " different cards in " +
              selectedSet.title +
              ". Repeats count once."
            : "Choose a deck to track."
          : due
            ? "Finish by " + dateLabel(due) + " and check off the task."
            : "Choose a deadline.";
  const saveGoal = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setErrorDetail("");
    if (!user?.id || !title.trim()) return;

    const n = type === "habit" ? schedule.length : Number(target);
    if (!Number.isInteger(n) || n < 1 || (type === "score" && n > 100)) {
      setError("Choose a valid target.");
      return;
    }
    if (type === "score" && !assignment) {
      setError("Choose or name an assignment.");
      return;
    }
    if (type === "task" && !due) {
      setError("Could not save this goal.");
      setErrorDetail("Choose a due date for this task.");
      return;
    }
    const link = makeLink();
    if (type === "set" && !link) {
      setError("Choose a flashcard set to continue.");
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
    const sameLink = Boolean(
      link?.kind === editing?.link?.kind &&
      (link?.kind === "set"
        ? link.item_id === editing?.link?.item_id
        : link?.kind === "file"
          ? link.file_id === editing?.link?.file_id
          : link?.kind === "grade"
            ? norm(link.match_key || "") ===
              norm(editing?.link?.match_key || "")
            : link?.kind === "manual" &&
              (!editing?.link?.match_key ||
                norm(link.match_key || "") === norm(editing.link.match_key))),
    );
    const preserveEdited = Boolean(editing?.value_edited && sameLink);
    const body = {
      user_id: user.id,
      title: title.trim(),
      type,
      target_value: n,
      due_date: type === "task" ? due : null,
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
        g.type +
        ". Target: " +
        g.target_value +
        ". Current progress: " +
        progress(g) +
        ". Due: " +
        (g.due_date || "none") +
        ".",
    );

  const gradeOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    sessions
      .filter((s) => s.type === "grade")
      .forEach((s) => {
        const name = String(
          s.result?.reportAssignmentName || s.file_name || "",
        ).trim();
        if (name)
          map.set("name:" + norm(name), { id: "name:" + name, label: name });
      });
    return Array.from(map.values());
  }, [sessions]);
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
      desc: "Track one assignment automatically or enter your grade.",
      example: "Example: Get 85% on a math test.",
    },
    {
      type: "set" as const,
      name: "Flashcard set",
      desc: "Review a chosen number of cards in one flashcard set.",
      example: "Example: Review 20 vocabulary cards.",
    },
    {
      type: "task" as const,
      name: "Task",
      desc: "Finish one thing by a date you choose.",
      example: "Example: Finish my science notes by Friday.",
    },
  ];

  const visible = goals.filter((g) =>
    archived ? g.status === "archived" : g.status !== "archived",
  );
  const input =
    "w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm";
  const action = "text-sm font-medium text-primary hover:underline";
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[.18em] text-muted-foreground">
            Workspace
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Goals</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Choose something to work toward, then see what counts and what to do
            next.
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
              <div className="grid gap-3 sm:grid-cols-2">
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
                    {type === "set" ? "study set" : type} goal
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
                      score: "Improve my algebra grade",
                      task: "Submit my lab report",
                      set: "Review biology vocabulary",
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
              {type === "score" && (
                <>
                  <label className="grid gap-2 text-sm">
                    How to track grades
                    <select
                      className={input}
                      value={linkMode}
                      onChange={(e) => {
                        setLinkMode(e.target.value as typeof linkMode);
                        setAssignmentName("");
                        setLinkValue("");
                      }}
                    >
                      <option value="none">Enter scores myself</option>
                      <option value="name">Match a grade report by name</option>
                      <option value="file" disabled={!files.length}>
                        Match a saved file
                      </option>
                    </select>
                  </label>
                  {linkMode === "file" ? (
                    <label className="grid gap-2 text-sm">
                      Assignment file
                      <select
                        required
                        className={input}
                        value={linkValue}
                        onChange={(e) => setLinkValue(e.target.value)}
                      >
                        <option value="">Choose a file</option>
                        {files.map((f) => (
                          <option key={f.id} value={f.id}>
                            {fileLabel(f)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="grid gap-2 text-sm">
                      Assignment name
                      <input
                        required
                        className={input}
                        value={assignmentName}
                        list={linkMode === "name" ? "reports" : undefined}
                        onChange={(e) => setAssignmentName(e.target.value)}
                        placeholder="Algebra quiz 3"
                      />
                      <datalist id="reports">
                        {gradeOptions.map((o) => (
                          <option key={o.id} value={o.label} />
                        ))}
                      </datalist>
                    </label>
                  )}
                  {linkMode === "name" && (
                    <p className="text-sm text-muted-foreground sm:col-span-2">
                      Use the report assignment name, or the source filename if
                      the report has no assignment name. Reports sharing this
                      name count together, regardless of capitalization.
                    </p>
                  )}
                </>
              )}
              {type === "set" && (
                <label className="grid gap-2 text-sm">
                  Flashcard set
                  <select
                    className={input}
                    required={editing?.link?.kind !== "manual"}
                    value={linkValue}
                    onChange={(e) => {
                      setLinkValue(e.target.value);
                      setLinkMode(e.target.value ? "set" : "none");
                      setTarget(
                        String(
                          sets.find((s) => s.id === e.target.value)?.total || 1,
                        ),
                      );
                    }}
                  >
                    <option value="">
                      {editing?.link?.kind === "manual"
                        ? "Keep manual tracking"
                        : "Choose a set"}
                    </option>
                    {sets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({s.total} cards)
                      </option>
                    ))}
                  </select>
                  {!sets.length && (
                    <Link className={action} href="/assistant?tab=create">
                      Create flashcards first
                    </Link>
                  )}
                </label>
              )}
              {(type === "score" || type === "set") && (
                <label className="grid gap-2 text-sm">
                  {type === "score"
                    ? "Target score (%)"
                    : "Unique cards to review"}
                  <input
                    className={input}
                    type="number"
                    required
                    min={1}
                    max={type === "score" ? 100 : selectedSet?.total}
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  />
                </label>
              )}
              {type === "task" && (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">Due date</span>
                  <input
                    required
                    type="date"
                    min={today}
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                    className="rounded-lg border border-border bg-background px-3 py-2"
                  />
                  <span className="text-xs text-muted-foreground">
                    Choose the day you want to finish this task. You can check
                    it off when it is done.
                  </span>
                </label>
              )}
              <div className="sm:col-span-2 rounded-lg border border-border bg-background p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Goal preview
                </p>
                <p className="mt-1 text-sm">
                  {title.trim() ? title.trim() + ". " : ""}
                  {preview}
                </p>
              </div>
              <button
                disabled={
                  saving ||
                  !title.trim() ||
                  (type === "habit" && !schedule.length) ||
                  (type === "score" && !assignment) ||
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
      {!formOpen && (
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
        <div className="grid gap-4 lg:grid-cols-2">
          {visible.map((g) => {
            const { p, status, reason, scores, planned, checked } = summary(g);
            const active = g.status === "active",
              done = g.status === "done";
            const manual = g.link?.kind === "manual";
            const target = g.target_value;
            const linkedFile = g.link?.file_id
              ? files.find((f) => f.id === g.link?.file_id)
              : undefined;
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
                aria-busy={pending.includes(g.id)}
                inert={pending.includes(g.id)}
                key={g.id}
                className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-5 text-sm [overflow-wrap:anywhere]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {stepOne.find((x) => x.type === g.type)?.name}
                  </span>
                  {archived ? (
                    <button
                      className={action}
                      onClick={() => changeStatus("active")}
                    >
                      Restore
                    </button>
                  ) : (
                    <span className="rounded-full bg-secondary px-3 py-1">
                      {status}
                    </span>
                  )}
                </div>
                <h2 className="text-lg font-semibold">{g.title}</h2>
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
                        <p>
                          {manual
                            ? "Manual entry"
                            : g.link?.kind === "file"
                              ? "File"
                              : "Assignment"}{" "}
                          ·{" "}
                          {linkedFile
                            ? fileLabel(linkedFile)
                            : g.link?.match_key || "No assignment selected"}
                        </p>
                        <p>
                          {g.value_edited
                            ? "Entered score: " + p + "%"
                            : scores.length
                              ? "Best: " +
                                p +
                                "% · Latest: " +
                                scores.at(-1)?.score +
                                "%"
                              : "No score yet"}{" "}
                          · Target: {target}%
                        </p>
                        {!manual && g.link && (
                          <p className="text-xs text-muted-foreground">
                            Best grade since goal creation for this{" "}
                            {g.link.kind === "file"
                              ? "exact file"
                              : "assignment name"}
                            .
                          </p>
                        )}
                      </>
                    )}
                    {g.type === "set" && (
                      <p>
                        {manual
                          ? "Manual entry"
                          : setFor(g)?.title || "Set unavailable"}{" "}
                        · {p} of {target} unique cards reviewed
                      </p>
                    )}
                    {(g.type === "score" || g.type === "set") && (
                      <progress
                        aria-label="Target progress"
                        className="w-full accent-primary"
                        max={target}
                        value={Math.min(p, target)}
                      />
                    )}
                    {active &&
                      manual &&
                      (g.type === "score" || g.type === "set") && (
                        <form
                          className="flex items-end gap-3"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void update(g, {
                              confirmed_value: Number(value),
                              value_edited: true,
                            });
                          }}
                        >
                          <label>
                            {g.type === "score"
                              ? "Score received (%)"
                              : "Cards reviewed"}
                            <input
                              required
                              type="number"
                              min={0}
                              max={g.type === "score" ? 100 : undefined}
                              step={g.type === "score" ? 0.01 : 1}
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
                          <button className={action}>Save progress</button>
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
                          {active &&
                            g.type !== "habit" &&
                            g.type !== "task" &&
                            p >= target && (
                              <button
                                className={action}
                                onClick={() => changeStatus("done")}
                              >
                                Mark done
                              </button>
                            )}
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
