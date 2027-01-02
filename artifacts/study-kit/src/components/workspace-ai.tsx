import { useState } from "react";
import { Sparkles } from "lucide-react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { aiFetch } from "@/lib/ai-fetch";
import { getStoredUser } from "@/lib/auth";
import { day } from "@/lib/practice";
import { goalPrompt, type StudyGoal } from "@/lib/workspace";
import { openDraft } from "@/lib/study-draft";

const chip =
  "rounded-full border border-primary/25 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/10 disabled:opacity-50";
type Props = {
  title: string;
  context: string;
  label: string;
  prompt: string;
  goalId?: string;
  beforeDraft?: () => Promise<boolean>;
  compact?: boolean;
};
export function StudyBox({
  title,
  context,
  label,
  prompt,
  goalId,
  beforeDraft,
  compact,
}: Props) {
  const user = getStoredUser();
  const today = day();
  const key = "flexus-coach-" + user?.id + "-" + goalId;
  const [last] = useState(() => {
    try {
      return goalId ? JSON.parse(localStorage.getItem(key) || "null") : null;
    } catch {
      return null;
    }
  });
  const [answer, setAnswer] = useState<string>(() =>
    last?.date === today && last.title === title ? last.answer : "",
  );
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(!compact);
  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setBusy(true);
    setError("");
    setExpanded(true);
    try {
      const res = await aiFetch("/api/ai-assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "workspace",
          question,
          context,
          date: today,
          previous:
            answer ||
            (last?.title === title
              ? "Prior practice, avoid repeating these items: " + last.answer
              : ""),
          profile: { grade: user?.grade, age: user?.age },
        }),
      });
      const data = await res.json();
      if (!res.ok || typeof data.answer !== "string" || !data.answer.trim())
        throw Error(data.error || "Please try again.");
      if (getStoredUser()?.id !== user?.id) return;
      setAnswer(data.answer);
      setInput("");
      if (goalId)
        try {
          localStorage.setItem(
            key,
            JSON.stringify({ title, date: today, answer: data.answer }),
          );
        } catch {
          setError("This response could not be saved in your browser.");
        }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function draft(page: "practice" | "assistant" | "calendar") {
    try {
      if (beforeDraft && !(await beforeDraft())) {
        setError(
          "Could not save your document. Please save it before leaving.",
        );
        return;
      }
      openDraft(page, {
        title: title.slice(0, 120),
        notes:
          page === "calendar" ? "goal" : (answer || context).slice(0, 12000),
      });
    } catch {
      setError("Could not open a draft. Check browser storage.");
    }
  }
  return (
    <div className="min-w-0 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-left text-sm font-normal text-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
          <Sparkles size={16} />
          Ask Flexus
        </span>
        <span className="min-w-0 flex-1 basis-36 truncate" title={title}>
          {title}
        </span>
        {compact && (
          <button
            type="button"
            className={chip}
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
          >
            {expanded
              ? "Close"
              : answer
                ? goalId
                  ? "View today’s material"
                  : "View reply"
                : "Ask a question"}
          </button>
        )}
        {!expanded && !answer && (
          <button type="button" className={chip} onClick={() => ask(prompt)}>
            {label}
          </button>
        )}
      </div>
      {expanded && (
        <>
          {answer && (
            <div
              className="mt-3 max-h-80 overflow-auto rounded-xl bg-background p-4 leading-6 [overflow-wrap:anywhere] [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6 [&_p]:mb-2 [&_h3]:font-bold"
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(
                  marked.parse(answer, { async: false }) as string,
                  {
                    ALLOWED_TAGS: [
                      "p",
                      "br",
                      "strong",
                      "em",
                      "ul",
                      "li",
                      "ol",
                      "code",
                      "h2",
                      "h3",
                      "h4",
                      "sub",
                      "sup",
                    ],
                    ALLOWED_ATTR: [],
                  },
                ),
              }}
            />
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              className={chip}
              onClick={() =>
                ask(
                  answer
                    ? prompt + " Give fresh examples and avoid repeats."
                    : prompt,
                )
              }
            >
              {answer ? "Try another version" : label}
            </button>
            {goalId && (
              <button
                type="button"
                className={chip}
                onClick={() => draft("calendar")}
              >
                Schedule practice
              </button>
            )}
            {answer && (
              <>
                <button
                  type="button"
                  className={chip}
                  onClick={() => draft("practice")}
                >
                  Quiz me
                </button>
                <button
                  type="button"
                  className={chip}
                  onClick={() => draft("assistant")}
                >
                  Make flashcards
                </button>
              </>
            )}
          </div>
          <div className="mt-3 flex gap-2">
            <input
              value={input}
              maxLength={1500}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void ask(input);
                }
              }}
              className="w-0 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 py-2"
              aria-label="Ask Flexus"
              placeholder={
                answer ? "Ask a follow-up…" : "What would you like to practice?"
              }
            />
            <button
              type="button"
              className="rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60"
              disabled={busy || !input.trim()}
              onClick={() => ask(input)}
            >
              {busy ? "Working…" : "Ask"}
            </button>
          </div>
          {goalId && (
            <p className="mt-2 text-xs text-muted-foreground">
              Today’s latest reply stays in this browser. Update your goal when
              you finish.
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}
export function GoalCoach({
  goal,
  compact,
}: {
  goal: StudyGoal;
  compact?: boolean;
}) {
  return (
    <StudyBox
      key={goal.id}
      {...goalPrompt(goal)}
      goalId={goal.id}
      compact={compact}
    />
  );
}
export function DailyCoach({ goals }: { goals: StudyGoal[] }) {
  const [id, setId] = useState("");
  const goal = goals.find((g) => g.id === id) || goals[0];
  if (!goal) return null;
  return (
    <div className="mb-3">
      {goals.length > 1 && (
        <select
          className="mb-2 w-full max-w-xs truncate rounded-xl border border-border bg-background px-3 py-2 text-sm"
          aria-label="Goal to practice"
          value={goal.id}
          onChange={(e) => setId(e.target.value)}
        >
          {goals.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
      )}
      <GoalCoach goal={goal} compact />
    </div>
  );
}
