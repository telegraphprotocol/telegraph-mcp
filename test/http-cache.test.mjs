import assert from "node:assert/strict";
import { test } from "node:test";
import { cached } from "../dist/http.js";

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("concurrent cold cache reads share one load", async () => {
  const gate = deferred();
  let calls = 0;
  const read = cached(() => { calls++; return gate.promise; });
  const requests = Array.from({ length: 8 }, () => read());
  gate.resolve("loaded");
  assert.deepEqual(await Promise.all(requests), Array(8).fill("loaded"));
  assert.equal(calls, 1);
  assert.equal(await read(), "loaded");
  assert.equal(calls, 1);
});

test("expired reads share a refresh and TTL begins when the refresh resolves", async t => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const gate = deferred();
  let calls = 0;
  const read = cached(async () => ++calls === 1 ? "old" : gate.promise, 10);
  assert.equal(await read(), "old");
  now = 110;
  assert.equal(await read(), "old");
  now = 111;
  const first = read();
  const second = read();
  now = 200;
  gate.resolve("new");
  assert.deepEqual(await Promise.all([first, second]), ["new", "new"]);
  assert.equal(calls, 2);
  now = 210;
  assert.equal(await read(), "new");
  assert.equal(calls, 2);
  now = 211;
  assert.equal(await read(), "new");
  assert.equal(calls, 3);
});

test("rejected load is shared and a later request retries", async () => {
  const gate = deferred();
  const error = new Error("unavailable");
  let calls = 0;
  const read = cached(async () => ++calls === 1 ? gate.promise : "recovered");
  const first = assert.rejects(read(), error);
  const second = assert.rejects(read(), error);
  gate.reject(error);
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(await read(), "recovered");
  assert.equal(calls, 2);
});

test("a synchronous loader exception does not poison the cache", async () => {
  let calls = 0;
  const read = cached(() => {
    if (++calls === 1) throw new Error("sync failure");
    return Promise.resolve("ok");
  });
  await assert.rejects(read(), /sync failure/);
  assert.equal(await read(), "ok");
  assert.equal(calls, 2);
});

test("a failed refresh does not extend the expired value's TTL", async t => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  const read = cached(async () => {
    if (++calls === 2) throw new Error("refresh failed");
    return calls;
  }, 10);
  assert.equal(await read(), 1);
  now = 11;
  await assert.rejects(read(), /refresh failed/);
  assert.equal(await read(), 3);
  assert.equal(calls, 3);
});

test("independent cache instances do not share pending loads", async () => {
  const a = deferred(), b = deferred();
  const readA = cached(() => a.promise);
  const readB = cached(() => b.promise);
  const first = readA(), second = readB();
  a.resolve("A");
  b.resolve("B");
  assert.deepEqual(await Promise.all([first, second]), ["A", "B"]);
});
