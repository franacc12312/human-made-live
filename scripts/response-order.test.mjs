import test from "node:test";
import assert from "node:assert/strict";
import { createResponseOrder } from "../lib/response-order.ts";

test("slow responses still update the queue while newer polls are in flight", () => {
  const order = createResponseOrder();
  const first = order.begin();
  const second = order.begin();
  assert.equal(order.accept(first), true);
  const third = order.begin();
  assert.equal(order.accept(second), true);
  const fourth = order.begin();
  assert.equal(order.accept(third), true);
  assert.equal(order.accept(fourth), true);
});
test("out-of-order responses cannot restore stale readiness", () => {
  const order = createResponseOrder();
  const waiting = order.begin();
  const ready = order.begin();
  assert.equal(order.accept(ready), true);
  assert.equal(order.accept(waiting), false);
});
test("confirmation acknowledgement invalidates older reads but allows the next poll", () => {
  const order = createResponseOrder();
  const beforeClick = order.begin();
  const duringClick = order.begin();
  order.invalidate();
  assert.equal(order.accept(beforeClick), false);
  assert.equal(order.accept(duringClick), false);
  assert.equal(order.accept(order.begin()), true);
});
