import test from "node:test";
import assert from "node:assert/strict";
import { track } from "../src/lib/goal-tracking.ts";

const week = Array.from({ length: 7 }, (_, i) => "2026-06-0" + (i + 1));
const goal = {
  id: "g",
  type: "score",
  status: "active",
  target_value: 90,
  created_at: "2026-06-01T12:00:00",
  link: { kind: "file", file_id: "a", match_key: "Test" },
};
const grade = (id, score, day) => ({
  type: "grade",
  created_at: "2025-01-01",
  result: {
    sourceFileId: id,
    reportAssignmentName: " TEST ",
    gradeCompletedAt: day,
    gradeResult: { score },
  },
});
const reports = [
  grade("a", 100, "2025-12-31"),
  grade("b", 99, week[2]),
  grade("a", 85, week[1]),
  grade("a", 0, week[2]),
];
const result = (patch = {}, checks = [], activity = []) =>
  track(
    { ...goal, ...patch },
    week,
    week[3],
    new Set(week),
    checks,
    reports,
    activity,
  );
test("File identity wins over a duplicate name and completion time wins over session creation", () => {
  assert.equal(result().p, 85);
  assert.equal(result().scores.at(-1).score, 0);
  assert.equal(result({ link: { kind: "grade", match_key: "test" } }).p, 99);
  assert.equal(result({ link: null }).status, "Choose assignment");
});
test("Manual entry distinguishes zero from a missing result", () => {
  const link = { kind: "manual", match_key: "Quiz" };
  assert.equal(result({ link }).status, "Awaiting score");
  assert.equal(
    result({ link, value_edited: true, confirmed_value: 0 }).status,
    "In progress",
  );
});
test("Scheduled habits only count their own planned check-ins this week", () => {
  const habit = {
    type: "habit",
    target_value: 2,
    link: { kind: "routine", weekdays: [0, 3] },
  };
  const checks = [week[0], week[0], week[1], "2026-05-25"].map((day) => ({
    goal_id: "g",
    day,
  }));
  checks.push({ goal_id: "other", day: week[3] });
  assert.equal(result(habit, checks).p, 1);
  assert.equal(result(habit, checks).status, "Due today");
  checks.push({ goal_id: "g", day: week[3] });
  assert.equal(result(habit, checks).status, "Week complete");
  assert.equal(result({ ...habit, link: null }).p, 4);
});
test("Reviews are unique per card in one deck", () => {
  const activity = ["a:1", "a:1", "b:2", "a:3"].map((ref_id) => ({
    ref_id,
    kind: "flashcards_reviewed",
    day: week[1],
  }));
  assert.equal(
    result({ type: "set", link: { kind: "set", item_id: "a" } }, [], activity)
      .p,
    2,
  );
});
test("Tasks are overdue only after their deadline", () => {
  const task = { type: "task", due_date: week[3] };
  assert.equal(result(task).status, "Due today");
  assert.equal(result({ ...task, due_date: week[2] }).status, "Overdue");
  assert.equal(result({ ...task, status: "done" }).status, "Done");
});
