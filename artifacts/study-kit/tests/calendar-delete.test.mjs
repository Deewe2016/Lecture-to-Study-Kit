import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/generate-events.js";

const events = ["Art Class", "Math"].map((title, i) => ({
  id: "event-" + i,
  title,
  start_at: "2030-01-01T10:00",
}));
async function run(body) {
  const res = {
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      this.data = payload;
    },
  };
  await handler({ method: "POST", body }, res);
  return res;
}
test("search and confirmation are separate from creation, even without a model", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("Unexpected model call"),
  );
  const search = {
    action: "find-to-delete",
    prompt: "Delete Art Class",
    events,
  };
  assert.deepEqual((await run(search)).data, { ids: ["event-0"] });
  assert.deepEqual((await run({ ...search, events: [] })).data, { ids: [] });
  assert.deepEqual(
    (await run({ ...search, prompt: "Remove all my events" })).data,
    { ids: ["event-0", "event-1"] },
  );
  assert.deepEqual(
    (await run({ action: "delete", eventIds: ["event-0", "event-0"] })).data,
    { toDelete: ["event-0"] },
  );
  assert.equal(
    (await run({ action: "delete", eventIds: ["bad,id"] })).code,
    400,
  );
});
test("AI search returns only known IDs, handles no matches and preserves creation", async (t) => {
  const previous = process.env;
  process.env = { ...previous, GROQ_API_KEY: "mock" };
  t.after(() => {
    process.env = previous;
  });
  const replies = [
    { indexes: [1, 1, -1, 2, "0"] },
    { indexes: [] },
    [
      {
        title: "Science",
        date: "2030-01-01",
        startTime: "09:00",
        endTime: "10:00",
      },
    ],
  ];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    assert.ok(!init.body.includes("event-0"));
    return Response.json({
      choices: [{ message: { content: JSON.stringify(replies.shift()) } }],
    });
  });
  const body = {
    action: "find-to-delete",
    prompt: "Remove my math classes on Tuesdays",
    events,
  };
  assert.deepEqual((await run(body)).data, { ids: ["event-1"] });
  assert.deepEqual((await run(body)).data, { ids: [] });
  assert.equal(
    (await run({ prompt: "Schedule science" })).data.events[0].title,
    "Science",
  );
});
