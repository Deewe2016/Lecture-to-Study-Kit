import test from "node:test";
import assert from "node:assert/strict";
import { track, taskItem, blankTask } from "../src/lib/goal-tracking.ts";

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
test("Grades from prior links are informational and do not count toward a score", () => {
  assert.equal(result().p, 0);
  assert.equal(result().scores.at(-1).score, 0);
  assert.equal(result({ link: { kind: "grade", match_key: "test" } }).p, 0);
  assert.equal(result({ link: null }).status, "Awaiting score");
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

test("A task list counts completed items regardless of attachment", () => {
  const items = ["file", "document", "topic"].map((kind) => ({
    kind,
    id: "1",
    name: "Notes",
    reviewed: false,
  }));
  const patch = {
    type: "set",
    target_value: 3,
    link: { kind: "review", items },
  };
  assert.equal(result(patch).p, 0);
  items[1].reviewed = true;
  assert.equal(result(patch).p, 1);
  items.forEach((x) => (x.reviewed = true));
  assert.equal(result(patch).status, "All tasks complete");
  items[0].reviewed = false;
  assert.equal(result(patch).p, 2);
});
test("Existing reviews retain their links and completion when converted to tasks", () => {
  const old = { kind: "document", id: "doc", name: "Physics", reviewed: true };
  const task = taskItem(old);
  assert.equal(task.name, "Review Physics");
  assert.equal(task.attachment.id, "doc");
  assert.equal(task.reviewed, true);
  assert.deepEqual(taskItem(task), task);
});
test("Tasks sharing a document have separate checkmarks and a list deadline", () => {
  const attachment = { kind: "document", name: "Notes", id: "x" };
  const items = ["Read", "Summarize"].map((name) => ({
    ...blankTask(name),
    attachment,
  }));
  assert.notEqual(items[0].id, items[1].id);
  items[0].reviewed = true;
  const patch = {
    type: "set",
    target_value: 2,
    link: { kind: "review", items },
    due_date: week[2],
  };
  assert.equal(result(patch).p, 1);
  assert.equal(result(patch).status, "Overdue");
  assert.equal(result({ ...patch, due_date: week[3] }).status, "Due today");
  items[1].reviewed = true;
  assert.equal(result(patch).status, "All tasks complete");
});
