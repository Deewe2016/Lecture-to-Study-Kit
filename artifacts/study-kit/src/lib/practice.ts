export type Question = {
  prompt: string;
  options: string[];
  answer: number;
  explanation: string;
};
export type Mistake = {
  id: string;
  topic: string;
  prompt: string;
  answer: string;
  note: string;
  due: string;
  level: number;
};
export type Attempt = {
  id: string;
  topic: string;
  date: string;
  correct: number;
  total: number;
};
export type Trial = {
  id: string;
  topic: string;
  date: string;
  change: string;
  unit: string;
  value: number;
  notes: string;
  lower: boolean;
  target: number;
};
export type Practice = {
  mistakes: Mistake[];
  attempts: Attempt[];
  trials: Trial[];
  tags: Record<string, string>;
  countdown?: string;
};
export const empty = (): Practice => ({
  mistakes: [],
  attempts: [],
  trials: [],
  tags: {},
});
export function day(d = new Date(), offset = 0) {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + offset);
  return [
    copy.getFullYear(),
    String(copy.getMonth() + 1).padStart(2, "0"),
    String(copy.getDate()).padStart(2, "0"),
  ].join("-");
}
export const daysUntil = (date: string, now = new Date()) =>
  Math.round((Date.parse(date) - Date.parse(day(now))) / 86400000);
export const secondsLeft = (end: number, now = Date.now()) =>
  Math.max(0, Math.ceil((end - now) / 1000));
export function retry(m: Mistake, correct: boolean, now = new Date()) {
  const level = correct ? Math.min(m.level + 1, 4) : 0;
  return { ...m, level, due: day(now, [1, 3, 7, 14, 30][level]) };
}
export function validQuestion(q: Question) {
  return (
    typeof q?.prompt === "string" &&
    q.prompt.trim() &&
    Array.isArray(q.options) &&
    q.options.length === 4 &&
    q.options.every((x) => typeof x === "string" && x.trim()) &&
    new Set(q.options).size === 4 &&
    Number.isInteger(q.answer) &&
    q.answer >= 0 &&
    q.answer < 4 &&
    typeof q.explanation === "string"
  );
}
export function finish(
  topic: string,
  questions: Question[],
  answers: number[],
  now = new Date(),
) {
  const missed = questions.flatMap((q, i) =>
    answers[i] === q.answer
      ? []
      : [
          {
            id: crypto.randomUUID(),
            topic,
            prompt: q.prompt,
            answer: q.options[q.answer],
            note:
              (answers[i] == null
                ? "Skipped"
                : "Your answer · " + q.options[answers[i]]) +
              " — " +
              q.explanation,
            level: 0,
            due: day(now, 1),
          },
        ],
  );
  return {
    missed,
    attempt: {
      id: crypto.randomUUID(),
      topic,
      date: day(now),
      correct: questions.length - missed.length,
      total: questions.length,
    },
  };
}
export function trialSeries(trials: Trial[], sample: Trial) {
  return trials.filter(
    (t) =>
      t.topic === sample.topic &&
      t.unit === sample.unit &&
      t.lower === sample.lower,
  );
}
