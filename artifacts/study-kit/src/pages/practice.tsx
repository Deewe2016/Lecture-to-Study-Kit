import { useState, useEffect, useRef } from "react";
import { Link } from "wouter";
import { Timer, RotateCcw, ChartNoAxesCombined } from "lucide-react";
import { getStoredUser } from "@/lib/auth";
import {
  day,
  finish,
  retry,
  secondsLeft,
  validQuestion,
  trialSeries,
  type Question,
  type Trial,
  type Mistake,
} from "@/lib/practice";
import { usePractice } from "@/lib/use-practice";

const card =
  "rounded-2xl border border-border bg-card p-5 space-y-4 min-w-0 [overflow-wrap:anywhere]";
const input =
  "block mt-1.5 w-full min-w-0 rounded-xl border border-border bg-background px-3 py-2.5 text-sm";
const button =
  "rounded-full bg-primary px-5 py-2.5 font-semibold text-primary-foreground disabled:opacity-50";
const quiet =
  "rounded-full border border-border px-4 py-2 hover:bg-secondary disabled:opacity-40";
const hint = "text-sm text-muted-foreground";
const title = "text-xl font-semibold tracking-tight";
const params = () => new URLSearchParams(window.location.search);
type Round = {
  topic: string;
  questions: Question[];
  answers: number[];
  end: number;
  index: number;
};
const tabs = [
  ["Practice test", Timer],
  ["Mistake log", RotateCcw],
  ["Trial log", ChartNoAxesCombined],
] as const;

export default function PracticePage() {
  const { data, save } = usePractice();
  const user = getStoredUser();
  const key = "flexus-round:" + user?.id;
  const [round, setRound] = useState<Round | null>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  });
  const [tab, setTab] = useState(
    round
      ? 0
      : params().get("view") === "mistakes"
        ? 1
        : params().get("view") === "trials"
          ? 2
          : 0,
  );
  const [topic, setTopic] = useState(params().get("topic") || "");
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState(5);
  const [minutes, setMinutes] = useState(5);
  const [mode, setMode] = useState("Mixed questions");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remaining, setRemaining] = useState(
    round ? secondsLeft(round.end) : 0,
  );
  const [result, setResult] = useState<Round | null>(null);
  const finished = useRef(false);
  const due = data.mistakes.filter((m) => m.due <= day()).length;
  function submit(r: Round) {
    if (finished.current) return;
    finished.current = true;
    const { missed, attempt } = finish(r.topic, r.questions, r.answers);
    save((current) => ({
      ...current,
      attempts: [attempt, ...current.attempts],
      mistakes: [
        ...missed,
        ...current.mistakes.filter(
          (m) =>
            !missed.some((x) => x.topic === m.topic && x.prompt === m.prompt),
        ),
      ],
    }));
    sessionStorage.removeItem(key);
    setResult(r);
    setRound(null);
  }
  useEffect(() => {
    if (!round) return;
    sessionStorage.setItem(key, JSON.stringify(round));
    if (!round.end) return;
    const tick = () => {
      const left = secondsLeft(round.end);
      setRemaining(left);
      if (!left) submit(round);
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [round]);
  async function start() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/generate-material", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          materialType: "quiz",
          instruction:
            "Create " +
            count +
            " questions on " +
            topic.trim() +
            ". " +
            (mode === "Identification"
              ? "Give observable clues and ask the learner to identify the concept or object. Do not name the answer in the clues."
              : "Mix recall with application.") +
            (notes.trim()
              ? " Use only the supplied notes. Explain each answer with evidence from the notes. Never invent citations."
              : ""),
          source: notes,
          profile: { age: user?.age, grade: user?.grade },
        }),
      });
      const payload = await res.json();
      if (
        !res.ok ||
        !Array.isArray(payload.questions) ||
        payload.questions.length !== count ||
        !payload.questions.every(validQuestion)
      )
        throw Error();
      finished.current = false;
      setRemaining(minutes * 60);
      setRound({
        topic: topic.trim(),
        questions: payload.questions,
        answers: [],
        end: minutes ? Date.now() + minutes * 60000 : 0,
        index: 0,
      });
    } catch {
      setError(
        "Could not generate a complete test. Try a more specific topic or fewer questions.",
      );
    } finally {
      setBusy(false);
    }
  }
  const score = result?.questions.filter(
    (q, i) => result.answers[i] === q.answer,
  ).length;
  const q = round?.questions[round.index];
  const topics = Array.from(
    new Set(
      [
        ...Object.values(data.tags),
        ...data.attempts.map((x) => x.topic),
        ...data.trials.map((x) => x.topic),
        ...data.mistakes.map((x) => x.topic),
      ].filter(Boolean),
    ),
  );
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-5 py-8 text-sm sm:px-8">
      <div>
        <p className="text-xs uppercase tracking-[.18em] text-muted-foreground">
          Workspace
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Practice</h1>
        <p className={hint + " mt-2"}>
          Tests, retries and trial history stay in this browser.{" "}
          <Link className="text-primary" href="/calendar">
            Schedule practice →
          </Link>
        </p>
      </div>
      <datalist id="practice-topics">
        {topics.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </datalist>
      <div className="flex flex-wrap gap-2">
        {tabs.map(([name, Icon], i) => (
          <button
            key={name}
            disabled={!!round || busy}
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
            className={
              "inline-flex items-center gap-2 " +
              (tab === i
                ? "rounded-full bg-primary/15 text-primary px-4 py-2 font-semibold"
                : quiet)
            }
          >
            <Icon size={16} />
            {name}
            {i === 1 && due ? " · " + due : ""}
          </button>
        ))}
      </div>
      {tab === 0 &&
        (round && q ? (
          <section className={card}>
            <div className="flex justify-between">
              <span>
                {round.topic} · {round.index + 1} of {round.questions.length}
              </span>
              <strong className="tabular-nums text-primary">
                {round.end
                  ? Math.floor(remaining / 60) +
                    ":" +
                    String(remaining % 60).padStart(2, "0")
                  : "Untimed"}
              </strong>
            </div>
            <h2 className={title}>{q.prompt}</h2>
            {q.options.map((option, i) => (
              <button
                key={i}
                className="block w-full rounded-xl border border-border p-4 text-left hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary/10"
                aria-pressed={round.answers[round.index] === i}
                onClick={() => {
                  if (round.end && Date.now() >= round.end)
                    return submit(round);
                  const answers = round.answers.slice();
                  answers[round.index] = i;
                  setRound({ ...round, answers });
                }}
              >
                {"ABCD"[i]} · {option}
              </button>
            ))}
            <div className="flex flex-wrap justify-between gap-2">
              <button
                className={quiet}
                disabled={!round.index}
                onClick={() => setRound({ ...round, index: round.index - 1 })}
              >
                Previous
              </button>
              {round.index + 1 === round.questions.length ? (
                <button
                  className={button}
                  onClick={() => {
                    if (
                      round.questions.every(
                        (_, i) => round.answers[i] != null,
                      ) ||
                      confirm("Submit with unanswered questions?")
                    )
                      submit(round);
                  }}
                >
                  Finish test
                </button>
              ) : (
                <button
                  className={button}
                  onClick={() => setRound({ ...round, index: round.index + 1 })}
                >
                  Next
                </button>
              )}
            </div>
          </section>
        ) : result ? (
          <section className={card}>
            <h2 className={title}>
              {result.topic} · {score} / {result.questions.length}
            </h2>
            <p className={hint}>
              {score === result.questions.length
                ? "All correct. Try a new topic or a shorter timer."
                : "Missed and skipped questions are scheduled for tomorrow. You can review them now."}
            </p>
            <div className="flex gap-2">
              <button className={button} onClick={() => setResult(null)}>
                New test
              </button>
              <button className={quiet} onClick={() => setTab(1)}>
                Review mistakes
              </button>
            </div>
            {result.questions.map((x, i) => (
              <div key={i} className="border-t border-border pt-3">
                <strong>
                  {i + 1}. {x.prompt}
                </strong>
                <p>
                  {result.answers[i] === x.answer
                    ? "Correct"
                    : "Your answer · " +
                      (x.options[result.answers[i]] ?? "Skipped")}
                </p>
                <p className="text-primary">Answer · {x.options[x.answer]}</p>
                <p>{x.explanation}</p>
              </div>
            ))}
          </section>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-[1.3fr_1fr]">
            <form
              className={card}
              onSubmit={(e) => {
                e.preventDefault();
                void start();
              }}
            >
              <h2 className={title}>Start a practice test</h2>
              <label className="block">
                Topic
                <input
                  required
                  maxLength={120}
                  list="practice-topics"
                  className={input}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Plate tectonics"
                />
              </label>
              <label className="block">
                Notes (optional)
                <textarea
                  className={input}
                  rows={4}
                  maxLength={12000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Paste a passage to practice from your own material."
                />
              </label>
              <label className="block">
                Question style
                <select
                  className={input}
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option>Mixed questions</option>
                  <option>Identification</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label>
                  Questions
                  <select
                    value={count}
                    onChange={(e) => setCount(+e.target.value)}
                    className={input}
                  >
                    {[3, 5, 10].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Time limit
                  <select
                    value={minutes}
                    onChange={(e) => setMinutes(+e.target.value)}
                    className={input}
                  >
                    {[0, 1, 5, 10, 20, 30, 50].map((n) => (
                      <option key={n} value={n}>
                        {n ? n + " min" : "Untimed"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className={hint}>
                Groq uses your topic and notes to generate questions. Check AI
                answers against your sources. Timed tests submit automatically.
              </p>
              {error && <p role="alert">{error}</p>}
              <button className={button} disabled={busy || !topic.trim()}>
                {busy ? "Preparing questions…" : "Generate and start"}
              </button>
            </form>
            <section className={card}>
              <h2 className={title}>Recent tests</h2>
              {!data.attempts.length && (
                <p className={hint}>
                  After a test, missed questions go to your mistake log for
                  spaced review.
                </p>
              )}
              {data.attempts.slice(0, 8).map((a) => (
                <button
                  className="flex w-full items-center justify-between gap-3 border-t border-border pt-3 text-left"
                  key={a.id}
                  onClick={() => setTopic(a.topic)}
                >
                  <span>
                    {a.topic}
                    <small className="block text-muted-foreground">
                      {a.date}
                    </small>
                  </span>
                  <strong className="shrink-0 text-primary">
                    {a.correct} / {a.total}
                  </strong>
                </button>
              ))}
            </section>
          </div>
        ))}
      {tab === 1 && <Mistakes />}
      {tab === 2 && <Trials />}
    </main>
  );
}

function Mistakes() {
  const { data, save } = usePractice();
  const [topic, setTopic] = useState("");
  const [open, setOpen] = useState("");
  const [shown, setShown] = useState(false);
  const [response, setResponse] = useState("");
  const [notice, setNotice] = useState("");
  const items = data.mistakes
    .filter((m) => !topic || m.topic === topic)
    .sort((a, b) => a.due.localeCompare(b.due));
  function mark(m: Mistake, correct: boolean) {
    const updated = retry(m, correct);
    if (
      save((d) => ({
        ...d,
        mistakes: d.mistakes.map((x) => (x.id === m.id ? updated : x)),
      }))
    ) {
      setOpen("");
      setNotice("Next review · " + updated.due);
    }
  }
  return (
    <section className={card}>
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className={title}>Mistake log</h2>
        <select
          className={quiet + " max-w-full"}
          aria-label="Filter mistakes by topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        >
          <option value="">All topics</option>
          {Array.from(new Set(data.mistakes.map((x) => x.topic))).map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      <p className={hint}>
        Try from memory first. Correct answers return in 3, 7, 14 and 30 days. A
        missed answer returns tomorrow.
      </p>
      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer text-primary">
          Add a mistake from another test
        </summary>
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fields = new FormData(form);
            const get = (key: string) => String(fields.get(key) || "").trim();
            const item = {
              id: crypto.randomUUID(),
              topic: get("topic"),
              prompt: get("question"),
              answer: get("answer"),
              note: get("why"),
              due: day(),
              level: 0,
            };
            if (!item.topic || !item.prompt || !item.answer) {
              setNotice("Enter a topic, question and answer.");
              return;
            }
            if (save((d) => ({ ...d, mistakes: [item, ...d.mistakes] }))) {
              form.reset();
              setTopic("");
              setNotice("Added to today’s review.");
            }
          }}
        >
          <label className="block">
            Topic
            <input
              className={input}
              name="topic"
              list="practice-topics"
              required
              maxLength={120}
            />
          </label>
          <label className="block">
            Question
            <textarea
              className={input}
              name="question"
              required
              maxLength={2000}
            />
          </label>
          <label className="block">
            Correct answer
            <textarea
              className={input}
              name="answer"
              required
              maxLength={2000}
            />
          </label>
          <label className="block">
            What tripped you up? (optional)
            <input className={input} name="why" maxLength={500} />
          </label>
          <button className={button}>Save mistake</button>
        </form>
      </details>
      {notice && <p role="status">{notice}</p>}
      {!items.length && (
        <p>
          No questions here yet. Miss a question during a practice test or add
          one above.
        </p>
      )}
      {items.map((m) => (
        <div key={m.id} className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap justify-between gap-2">
            <span className="font-semibold text-primary">{m.topic}</span>
            <span className={hint}>
              {m.due <= day() ? "Ready to review" : "Next · " + m.due}
            </span>
          </div>
          <p className="font-medium">{m.prompt}</p>
          {open === m.id ? (
            <>
              <textarea
                className={input}
                placeholder="Recall your answer…"
                aria-label="Your answer"
                value={response}
                onChange={(e) => setResponse(e.target.value)}
              />
              {shown ? (
                <div className="space-y-3 rounded-2xl bg-primary/10 p-4">
                  <strong>{m.answer}</strong>
                  <p>{m.note}</p>
                  <div className="flex flex-wrap gap-2">
                    <button className={button} onClick={() => mark(m, true)}>
                      Got it
                    </button>
                    <button className={quiet} onClick={() => mark(m, false)}>
                      Try tomorrow
                    </button>
                  </div>
                </div>
              ) : (
                <button className={button} onClick={() => setShown(true)}>
                  Show answer
                </button>
              )}
            </>
          ) : (
            <div className="flex justify-between">
              <button
                className={quiet}
                onClick={() => {
                  setNotice("");
                  setOpen(m.id);
                  setShown(false);
                  setResponse("");
                }}
              >
                Retry
              </button>
              <button
                className={hint}
                onClick={() => {
                  if (confirm("Remove this question from the log?")) {
                    save((d) => ({
                      ...d,
                      mistakes: d.mistakes.filter((x) => x.id !== m.id),
                    }));
                    setTopic("");
                  }
                }}
              >
                Remove
              </button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

function Trials() {
  const { data, save } = usePractice();
  const [id, setId] = useState("");
  const selected = data.trials.find((t) => t.id === id) || data.trials[0];
  const rows = selected ? trialSeries(data.trials, selected) : [];
  const best = selected
    ? (selected.lower ? Math.min : Math.max)(...rows.map((x) => x.value))
    : 0;
  const max = Math.max(1, ...rows.map((x) => x.value), selected?.target || 0);
  const [error, setError] = useState("");
  function record(form: HTMLFormElement) {
    const fields = new FormData(form);
    const get = (key: string) => String(fields.get(key) || "").trim();
    const t: Trial = {
      id: crypto.randomUUID(),
      topic: get("topic"),
      date: get("date"),
      unit: get("unit"),
      change: get("change"),
      value: +get("value"),
      lower: get("direction") === "lower",
      target: +get("target"),
      notes: get("notes"),
    };
    if (!t.topic || !t.unit || !t.change) {
      setError("Add a project, a unit and a description of the run.");
      return;
    }
    if (save((d) => ({ ...d, trials: [t, ...d.trials] }))) {
      setId(t.id);
      setError("");
      for (const key of ["change", "value", "notes"])
        (form.elements.namedItem(key) as HTMLInputElement).value = "";
    }
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 items-start">
      <form
        className={card}
        key={selected?.topic + "-" + selected?.unit + "-" + selected?.lower}
        onSubmit={(e) => {
          e.preventDefault();
          record(e.currentTarget);
        }}
      >
        <h2 className={title}>Record a trial</h2>
        <p className={hint}>
          Compare a prototype, lab measurement or timed drill. Keep the units
          consistent across attempts.
        </p>
        <label className="block">
          Project or skill
          <input
            className={input}
            list="practice-topics"
            name="topic"
            defaultValue={selected?.topic}
            required
            maxLength={100}
            placeholder="Glider flight"
          />
        </label>
        <label className="block">
          Run or change
          <input
            className={input}
            name="change"
            required
            maxLength={200}
            placeholder="Model B · adjusted wing angle"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Date
            <input
              className={input}
              type="date"
              name="date"
              required
              defaultValue={day()}
              max={day()}
            />
          </label>
          <label>
            Unit
            <input
              className={input}
              name="unit"
              required
              maxLength={24}
              placeholder="seconds"
              defaultValue={selected?.unit}
            />
          </label>
          <label>
            Result
            <input
              className={input}
              required
              name="value"
              type="number"
              min="0"
              step="any"
            />
          </label>
          <label>
            Target
            <input
              className={input}
              required
              name="target"
              type="number"
              min="0"
              step="any"
              defaultValue={selected?.target}
            />
          </label>
        </div>
        <label className="block">
          Aim for
          <select
            name="direction"
            className={input}
            defaultValue={selected?.lower ? "lower" : "higher"}
          >
            <option value="higher">Higher values</option>
            <option value="lower">Lower values</option>
          </select>
        </label>
        <label className="block">
          Observations (optional)
          <textarea
            className={input}
            name="notes"
            maxLength={1500}
            placeholder="Conditions, penalties, what to try next…"
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className={button}>Save trial</button>
      </form>
      <section className={card}>
        <h2 className={title}>Trial history</h2>
        {!selected ? (
          <p className={hint}>
            Save a run to compare results with the same project, unit and
            direction.
          </p>
        ) : (
          <>
            <select
              aria-label="Trial series"
              className={input}
              value={rows[0].id}
              onChange={(e) => setId(e.target.value)}
            >
              {data.trials
                .filter((t) => trialSeries(data.trials, t)[0] === t)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.topic} · {t.unit} · {t.lower ? "lower" : "higher"}
                  </option>
                ))}
            </select>
            <p className="text-lg">
              Best{" "}
              <strong className="text-primary">
                {best} {selected.unit}
              </strong>{" "}
              · Average{" "}
              {Number(
                (rows.reduce((s, x) => s + x.value, 0) / rows.length).toFixed(
                  2,
                ),
              )}
            </p>
            {rows.map((t) => (
              <details
                key={t.id}
                className="rounded-xl border border-border p-3"
              >
                <summary className="cursor-pointer">
                  <strong>{t.change}</strong> · {t.value} {t.unit}
                  <span className="block text-xs text-muted-foreground">
                    {t.date} · Target {t.lower ? "≤" : "≥"} {t.target} ·{" "}
                    {(t.lower ? t.value <= t.target : t.value >= t.target)
                      ? "Met"
                      : "Below goal"}
                  </span>
                  <span className="mt-2 block h-2 rounded-full bg-secondary">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: (t.value / max) * 100 + "%" }}
                    />
                  </span>
                </summary>
                <p className="my-3">{t.notes || "No observations recorded."}</p>
                <button
                  className={hint}
                  onClick={() => {
                    if (confirm("Remove this trial?"))
                      save((d) => ({
                        ...d,
                        trials: d.trials.filter((x) => x.id !== t.id),
                      }));
                  }}
                >
                  Remove trial
                </button>
              </details>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
