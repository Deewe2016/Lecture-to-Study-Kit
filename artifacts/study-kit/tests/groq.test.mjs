import test from "node:test";
import assert from "node:assert/strict";
import { createAIRequest } from "../src/lib/ai-request.ts";
import { compactHistory, retryDelay } from "../server/groq.js";
import material from "../api/generate-material.js";

const limited = (seconds) =>
  new Response("busy", {
    status: 429,
    headers: { "retry-after": String(seconds) },
  });
const url = "/api/generate-material";
const init = { method: "POST", body: "{}" };
test("history keeps latest question and complete recent turns", () => {
  const messages = [
    "x".repeat(16000),
    "old reply",
    "next",
    "reply",
    "question",
  ].map((content, i) => ({ role: i % 2 ? "assistant" : "user", content }));
  assert.deepEqual(compactHistory(messages), messages.slice(2));
  assert.equal(retryDelay("1.25"), 1250);
  assert.equal(retryDelay(new Date(5000).toUTCString(), 1000), 4000);
});
test("shared queue serializes, coalesces identical requests and isolates users", async (t) => {
  let active = 0,
    calls = 0,
    owner = "A";
  const send = createAIRequest(() => owner, assert.fail);
  t.mock.method(globalThis, "fetch", async () => {
    assert.equal(++active, 1);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return Response.json({ id: ++calls });
  });
  const results = await Promise.all([
    send(url, init),
    send(url, init),
    send(url, { ...init, body: "other" }),
  ]);
  assert.deepEqual(await Promise.all(results.map((r) => r.json())), [
    { id: 1 },
    { id: 1 },
    { id: 2 },
  ]);
  assert.equal((await (await send(url, init)).json()).id, 1);
  owner = "B";
  assert.equal((await (await send(url, init)).json()).id, 3);
  assert.equal(
    (await (await send(url, { ...init, cache: "reload" })).json()).id,
    4,
  );
});
test("retry once after server delay, never cache failures or retry long waits", async (t) => {
  const delays = [];
  const send = createAIRequest(
    () => "user",
    async (s) => delays.push(s),
  );
  const responses = [
    limited(3),
    limited(8),
    limited(90),
    limited(5),
    Response.json({ ok: true }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  assert.equal((await send(url, init)).status, 429);
  assert.equal((await send(url, init)).status, 429);
  assert.equal((await send(url, init)).status, 200);
  assert.deepEqual(delays, [3, 5]);
});
test("text fallback preserves schema, skips cooling models and leaves image requests intact", async (t) => {
  const { groqFetch } = await import("../server/groq.js?fallback");
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    bodies.push(JSON.parse(options.body));
    return bodies.length === 1 ? limited(30) : Response.json({});
  });
  const payload = {
    model: "openai/gpt-oss-20b",
    messages: [{ content: "hello" }],
    response_format: { type: "json_schema" },
  };
  for (let i = 0; i < 2; i++)
    await groqFetch(url, { body: JSON.stringify(payload) });
  assert.deepEqual(bodies, [
    payload,
    ...Array(2).fill({ ...payload, model: "openai/gpt-oss-120b" }),
  ]);
  await assert.rejects(
    groqFetch(url, {
      body: JSON.stringify({ ...payload, messages: [{ content: [] }] }),
    }),
    /busy/,
  );
  assert.equal(bodies.length, 3);
});
test("material endpoint stops its generation loop and forwards Retry-After", async (t) => {
  const previous = process.env;
  process.env = {
    ...previous,
    GROQ_API_KEY: "mock",
    GROQ_MODEL: "openai/gpt-oss-20b",
  };
  t.after(() => {
    process.env = previous;
  });
  const calls = t.mock.method(globalThis, "fetch", async () => limited(20));
  const res = {
    setHeader(k, v) {
      this[k] = v;
    },
    status(n) {
      this.code = n;
      return this;
    },
    json(v) {
      this.data = v;
    },
  };
  await material(
    { method: "POST", body: { instruction: "Explain gravity" } },
    res,
  );
  assert.equal(res.code, 429);
  assert.equal(res["Retry-After"], "20");
  assert.equal(calls.mock.callCount(), 2);
});
test("function instance limits concurrent calls and releases slots on failure", async (t) => {
  const { groqFetch } = await import("../server/groq.js?queue");
  let active = 0,
    peak = 0,
    calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    const first = ++calls === 1;
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 10));
    active--;
    if (first) throw Error("network");
    return Response.json({});
  });
  const results = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      groqFetch(url, {
        body: JSON.stringify({ model: "custom", messages: [] }),
      }),
    ),
  );
  assert.equal(peak, 2);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 5);
});
