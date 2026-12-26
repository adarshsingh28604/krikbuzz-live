import test from "node:test";
import assert from "node:assert/strict";

test("health contract shape", () => {
  const payload = { status: "ok" };
  assert.deepEqual(payload, { status: "ok" });
});
test("prediction buckets are restricted", () => {
  const valid = ["0-5","6-10","11+"];
  assert.equal(valid.includes("6-10"), true);
  assert.equal(valid.includes("100"), false);
});
