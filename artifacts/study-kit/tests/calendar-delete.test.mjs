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

import { simpleMatches } from "../src/lib/calendar-match.ts";
test("local calendar search handles natural titles, dates, weekdays and all events", () => {
  const today = new Date(2030, 0, 1, 10);
  const sample = [
    ...events,
    { id: "later", title: "Martial arts", start_at: "2030-10-01T10:00" },
  ];
  assert.deepEqual(simpleMatches(sample, "Please delete all my art classes"), [
    sample[0],
  ]);
  assert.deepEqual(simpleMatches(sample, "Delete all events in October"), [
    sample[2],
  ]);
  assert.deepEqual(
    simpleMatches(sample, "Clear my events today", today),
    events,
  );
  assert.deepEqual(simpleMatches(sample, "Remove every Tuesday event"), sample);
  assert.deepEqual(simpleMatches(sample, "delete everything"), sample);
  assert.equal(simpleMatches(sample, "delete everything except art"), null);
  assert.equal(simpleMatches(sample, "remove math after lunch"), null);
  assert.equal(simpleMatches(sample, "delete"), null);
});
