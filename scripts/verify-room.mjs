import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
const admin = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const clients = [];
const turnIds = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ok(p) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
async function turn(id) {
  return ok(admin.from("queue").select("*").eq("id", id).single());
}
try {
  for (let i = 0; i < 3; i++) {
    const c = createClient(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const d = await ok(c.auth.signInAnonymously());
    clients.push({ c, id: d.user.id });
  }
  const [{ c: a, id: aid }, { c: b, id: bid }, { c: c, id: cid }] = clients;
  for (const [i, v] of clients.entries()) {
    const row = await ok(
      v.c
        .from("queue")
        .insert({
          viewer_id: v.id,
          nickname: ["QA Maya", "QA Away", "QA Leo"][i],
        })
        .select()
        .single(),
    );
    turnIds.push(row.id);
  }
  await ok(a.rpc("advance_turn"));
  assert.equal((await turn(turnIds[0])).status, "ready_check");
  assert.ok(
    (await b.from("queue").update({ status: "drawing" }).eq("id", turnIds[1]))
      .error,
    "direct status changes blocked",
  );
  assert.ok(
    (await a.from("queue").insert({ viewer_id: bid, nickname: "Impersonator" }))
      .error,
    "identity spoof blocked",
  );
  await ok(a.rpc("advance_turn", { p_ready: turnIds[0] }));
  await sleep(5200);
  await Promise.all(clients.map((v) => ok(v.c.rpc("advance_turn"))));
  let t = await turn(turnIds[0]);
  assert.equal(t.status, "drawing");
  const stamp = t.turn_started_at;
  await Promise.all(clients.map((v) => ok(v.c.rpc("advance_turn"))));
  assert.equal(
    (await turn(turnIds[0])).turn_started_at,
    stamp,
    "handoff idempotent",
  );
  assert.ok(
    (
      await b.rpc("draw_batch", {
        p_turn: t.id,
        p_strokes: [
          {
            id: crypto.randomUUID(),
            path: "M 10 10 L 20 20 Z",
            color: "#E5484D",
          },
        ],
      })
    ).error,
    "spectator strokes blocked",
  );
  await ok(
    a.rpc("draw_batch", {
      p_turn: t.id,
      p_strokes: [
        {
          id: crypto.randomUUID(),
          path: "M 10 10 L 100 100 L 20 100 Z",
          color: "#E5484D",
        },
      ],
    }),
  );
  assert.equal(
    (await ok(c.from("strokes").select("*").eq("turn_id", t.id))).length,
    1,
    "late viewer sees ink",
  );
  assert.ok(
    (await a.from("likes").insert({ turn_id: t.id, viewer_id: aid })).error,
    "own like blocked",
  );
  await ok(b.from("likes").insert({ turn_id: t.id, viewer_id: bid }));
  assert.ok(
    (await b.from("likes").insert({ turn_id: t.id, viewer_id: bid })).error,
    "duplicate like blocked",
  );
  console.log(
    "PASS identity, ownership, duplicate likes, concurrent handoff, late join strokes",
  );
  await sleep(Math.max(0, Date.parse(stamp) + 10300 - Date.now()));
  await ok(c.rpc("advance_turn"));
  assert.equal((await turn(turnIds[1])).status, "ready_check");
  await sleep(5300);
  await Promise.all(clients.map((v) => ok(v.c.rpc("advance_turn"))));
  t = await turn(turnIds[0]);
  assert.equal(t.status, "done");
  assert.equal(t.final_likes, 1);
  assert.equal(Date.parse(t.ended_at) - Date.parse(stamp), 15000);
  assert.equal((await turn(turnIds[1])).status, "skipped");
  assert.equal((await turn(turnIds[2])).status, "ready_check");
  assert.equal(
    (await ok(admin.from("strokes").select("*").eq("turn_id", t.id))).length,
    0,
    "rejected ink deleted",
  );
  console.log(
    "PASS exact 15-second deadline, absent user skipped, rejected artwork removed",
  );
  await ok(c.rpc("advance_turn", { p_ready: turnIds[2] }));
  await sleep(5200);
  await ok(a.rpc("advance_turn"));
  assert.equal((await turn(turnIds[2])).status, "drawing");
  console.log("PASS next accepted artist receives blank canvas");
} finally {
  // Only clean up records and anonymous identities created by this verification run.
  if (turnIds.length) await admin.from("queue").delete().in("id", turnIds);
  for (const v of clients) await admin.auth.admin.deleteUser(v.id);
}
