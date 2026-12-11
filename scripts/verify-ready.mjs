import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  options,
);
const users = [];
const ids = [];
async function ok(request) {
  const result = await request;
  if (result.error) throw Error(result.error.message);
  return result.data;
}
async function join(client, id) {
  const q = await ok(
    client
      .from("queue")
      .insert({ viewer_id: id, nickname: "QA ready check" })
      .select()
      .single(),
  );
  ids.push(q.id);
  await ok(client.rpc("advance_turn"));
  return q.id;
}
try {
  const active = await ok(
    admin
      .from("queue")
      .select("id")
      .in("status", ["waiting", "ready_check", "ready", "drawing"]),
  );
  assert.equal(
    active.length,
    0,
    "Run this verification only while the room is idle.",
  );
  for (let i = 0; i < 2; i++) {
    const client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      options,
    );
    const { user } = await ok(client.auth.signInAnonymously());
    users.push({ client, id: user.id });
  }
  const [a, b] = users;
  const first = await join(a.client, a.id);
  const wrongOwner = await ok(b.client.rpc("confirm_ready", { p_turn: first }));
  assert.equal(wrongOwner.outcome, "not_found");
  const calls = [
    a.client.rpc("confirm_ready", { p_turn: first }),
    a.client.rpc("confirm_ready", { p_turn: first }),
    b.client.rpc("advance_turn"),
  ];
  const [confirmed, retried] = await Promise.all(calls.map(ok));
  assert.equal(confirmed.outcome, "accepted");
  assert.equal(retried.outcome, "accepted");
  assert.equal(confirmed.turn.status, "ready");
  console.log(
    "PASS explicit acceptance, repeated clicks, concurrent handoff, owner verification",
  );
  await ok(
    admin
      .from("queue")
      .update({ ready_started_at: new Date(Date.now() - 6000).toISOString() })
      .eq("id", first),
  );
  const afterDeadline = await ok(
    a.client.rpc("confirm_ready", { p_turn: first }),
  );
  assert.equal(afterDeadline.outcome, "accepted");
  assert.equal(afterDeadline.turn.status, "drawing");
  await ok(admin.from("queue").delete().eq("id", first));
  console.log(
    "PASS a successful confirmation remains accepted when retried after the deadline",
  );
  const expired = await join(a.client, a.id);
  await ok(
    admin
      .from("queue")
      .update({ ready_started_at: new Date(Date.now() - 6000).toISOString() })
      .eq("id", expired),
  );
  const late = await ok(a.client.rpc("confirm_ready", { p_turn: expired }));
  assert.equal(late.outcome, "expired");
  assert.equal(late.turn.status, "skipped");
  assert.equal(
    (await ok(a.client.rpc("confirm_ready", { p_turn: expired }))).outcome,
    "expired",
  );
  console.log(
    "PASS expired checks return an explicit result and cannot be revived",
  );
  await ok(admin.from("queue").delete().eq("id", expired));
  const nearDeadline = await join(a.client, a.id);
  await ok(
    admin
      .from("queue")
      .update({ ready_started_at: new Date(Date.now() - 3500).toISOString() })
      .eq("id", nearDeadline),
  );
  assert.equal(
    (await ok(a.client.rpc("confirm_ready", { p_turn: nearDeadline }))).outcome,
    "accepted",
  );
  console.log(
    "PASS confirmation received before the five-second deadline is accepted",
  );
} finally {
  if (ids.length) await admin.from("queue").delete().in("id", ids);
  for (const u of users) await admin.auth.admin.deleteUser(u.id);
}
