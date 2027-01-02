import test from "node:test";
import assert from "node:assert/strict";
import { revisionRequest } from "../src/lib/revision.ts";
import assistant from "../api/ai-assistant.js";
test("edits include the active material and preserve counts unless requested", () => {
  const deck = {
    flashcards: [
      { front: "First", back: "A" },
      { front: "Second", back: "B" },
    ],
    kitId: "private",
  };
  const request = revisionRequest("flashcards", deck, "simplify these");
  assert.match(request.instruction, /exactly 2 flashcards/);
  assert.match(request.source, /Second/);
  assert.doesNotMatch(request.source, /private/);
  assert.match(
    revisionRequest("flashcards", deck, "add 3 more cards").instruction,
    /exactly 5 flashcards/,
  );
  assert.match(
    revisionRequest("quiz", { questions: [{}, {}] }, "remove 1 question")
      .instruction,
    /exactly 1 questions/,
  );
  assert.match(
    revisionRequest("plan", { reviewPlan: [{}, {}] }, "make it 4 days")
      .instruction,
    /exactly 4 days/,
  );
  assert.throws(() => revisionRequest("quiz", {}, "change"));
  assert.throws(() => revisionRequest("document", "x".repeat(45001), "change"));
});
test("recheck sends corrections, original assignment and rubric as separate evidence", async (t) => {
  const env = process.env;
  process.env = { ...env, GROQ_API_KEY: "mock" };
  t.after(() => {
    process.env = env;
  });
  let sent;
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    sent = JSON.parse(opts.body);
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              score: 75,
              categories: [],
              summary: "Rechecked",
            }),
          },
        },
      ],
    });
  });
  const res = {
    status(n) {
      this.code = n;
      return this;
    },
    json(v) {
      this.output = v;
    },
  };
  await assistant(
    {
      method: "POST",
      body: {
        action: "grade",
        rubric: { categories: [{ name: "Evidence" }] },
        content: "Original essay. ".repeat(12),
        clarifications: ["See paragraph 3"],
        previousFeedback: "No citation",
      },
    },
    res,
  );
  assert.equal(res.code, 200);
  for (const phrase of [
    "Original essay",
    "See paragraph 3",
    "No citation",
    "Evidence",
  ])
    assert.ok(sent.messages[1].content.includes(phrase));
  assert.equal(res.output.result.score, 75);
});
