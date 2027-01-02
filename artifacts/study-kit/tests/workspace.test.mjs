import test from "node:test";
import assert from "node:assert/strict";
import {
  goalPrompt,
  suggestedGoals,
  directMatches,
  planIndexes,
  workspaceIntent,
} from "../src/lib/workspace.ts";
import handler from "../api/ai-assistant.js";

const habit = {
  id: "h",
  status: "active",
  title: "Memorize 5 new Spanish words a day",
  type: "habit",
  target_value: 3,
  link: { weekdays: [0, 2, 4] },
};
test("word count comes from the goal title, never the weekly check-in target", () => {
  assert.equal(goalPrompt(habit).label, "Generate 5 words");
  assert.match(goalPrompt(habit).prompt, /exactly 5/);
  assert.match(
    goalPrompt({ ...habit, title: "practice French vocabulary" }).prompt,
    /short set/,
  );
  assert.match(
    goalPrompt({
      ...habit,
      type: "score",
      link: { metric: { lower: true, target: 20, unit: "seconds" } },
    }).context,
    /at most 20 seconds/,
  );
  const tasks = goalPrompt({
    ...habit,
    title: "Homework",
    type: "task",
    link: {
      items: [
        { name: "Read", reviewed: true },
        { name: "Write", reviewed: false },
      ],
    },
  });
  assert.match(tasks.context, /Write/);
  assert.doesNotMatch(tasks.context, /Read/);
});
test("only recommend scheduled active habits still due today", () => {
  const goals = [
    { ...habit, type: "task", id: "task" },
    habit,
    { ...habit, id: "off", status: "paused" },
  ];
  assert.deepEqual(
    suggestedGoals(goals, "today", 2, []).map((g) => g.id),
    ["h", "task"],
  );
  assert.equal(suggestedGoals(goals, "today", 3, []).length, 1);
  assert.equal(
    suggestedGoals(goals, "today", 2, [{ goal_id: "h", day: "today" }]).length,
    1,
  );
});
test("file suggestions respect local indexes and recognize vocabulary by name or tag", () => {
  assert.deepEqual(planIndexes([0, 2, 2, -1, 500, "1", null, 1.5], 3), [0, 2]);
  assert.deepEqual(
    directMatches("Put vocab into one folder", [
      { name: "Vocab_notes" },
      { name: "lesson", tag: "Vocabulary" },
      { name: "Math" },
    ]),
    [0, 1],
  );
  assert.equal(
    workspaceIntent("Put my vocabulary files in one folder"),
    "files",
  );
  assert.equal(workspaceIntent("Schedule a study session"), "calendar");
  assert.equal(workspaceIntent("Delete my files"), undefined);
});
test("organizer only returns proposed indexes and makes no database calls", async (t) => {
  const old = process.env;
  process.env = { ...old, GROQ_API_KEY: "mock" };
  t.after(() => {
    process.env = old;
  });
  const calls = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.match(url, /^https:\/\/api.groq.com\//);
    assert.doesNotMatch(init.body, /secret-id/);
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              folder: "Vocabulary",
              indexes: [0, 0, 1, 999, -3],
              owner: "wrong",
            }),
          },
        },
      ],
    });
  });
  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(data) {
      this.data = data;
    },
  };
  await handler(
    {
      method: "POST",
      body: {
        action: "organize",
        request: "Vocabulary",
        items: [{ name: "Word list", id: "secret-id" }],
      },
    },
    res,
  );
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data, { folder: "Vocabulary", indexes: [0] });
});
