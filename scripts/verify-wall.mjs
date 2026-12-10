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
let turnId;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ok(p) {
  const r = await p;
  if (r.error) throw Error(r.error.message);
  return r.data;
}
try {
  const settings = await ok(
    admin.from("settings").select("wall_threshold").single(),
  );
  assert.equal(settings.wall_threshold, 10);
  for (let i = 0; i < 11; i++) {
    const c = createClient(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const session = await ok(c.auth.signInAnonymously());
    clients.push({ c, id: session.user.id });
  }
  const drawer = clients[0];
  const q = await ok(
    drawer.c
      .from("queue")
      .insert({ viewer_id: drawer.id, nickname: "QA Wall verification" })
      .select()
      .single(),
  );
  turnId = q.id;
  await ok(drawer.c.rpc("advance_turn"));
  await ok(drawer.c.rpc("advance_turn", { p_ready: turnId }));
  await sleep(5300);
  await ok(drawer.c.rpc("advance_turn"));
  await ok(
    drawer.c.rpc("draw_batch", {
      p_turn: turnId,
      p_strokes: [
        {
          id: crypto.randomUUID(),
          path: "M 100 100 L 400 100 L 250 350 Z",
          color: "#E5484D",
        },
      ],
    }),
  );
  for (const v of clients.slice(1))
    await ok(v.c.from("likes").insert({ turn_id: turnId, viewer_id: v.id }));
  console.log(
    "PASS 10 distinct spectator likes accepted at the default threshold",
  );
  const active = await ok(
    admin.from("queue").select("*").eq("id", turnId).single(),
  );
  await sleep(
    Math.max(0, Date.parse(active.turn_started_at) + 15200 - Date.now()),
  );
  await ok(drawer.c.rpc("advance_turn"));
  const url = process.env.TEST_APP_URL || "https://human-made-live.vercel.app";
  const results = await Promise.all(
    [1, 2, 3].map(() =>
      fetch(url + "/api/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnId }),
      }),
    ),
  );
  for (const r of results) assert.equal(r.status, 200, await r.text());
  const wall = await ok(admin.from("wall").select("*").eq("id", turnId));
  assert.equal(wall.length, 1);
  assert.equal(wall[0].likes, 10);
  const image = await fetch(wall[0].image_url);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  const bytes = new Uint8Array(await image.arrayBuffer());
  assert.equal(Buffer.from(bytes.slice(1, 4)).toString(), "PNG");
  console.log(
    "PASS production PNG export, public Storage URL, one Wall entry under concurrent finalization",
  );
} finally {
  if (turnId) {
    await admin.from("wall").delete().eq("id", turnId);
    await admin.storage.from("wall").remove([`${turnId}.png`]);
    await admin.from("queue").delete().eq("id", turnId);
  }
  for (const v of clients) await admin.auth.admin.deleteUser(v.id);
}
