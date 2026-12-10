import { createClient } from "@supabase/supabase-js";
import { Resvg } from "@resvg/resvg-js";
import { NextResponse } from "next/server";
export const runtime = "nodejs";
export const maxDuration = 30;
// This key is used only in this server route and is never included in browser code.
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 200)
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const { turnId } = JSON.parse(raw);
    if (typeof turnId !== "string" || !/^[-a-f0-9]{36}$/.test(turnId))
      return NextResponse.json({ error: "Invalid turn" }, { status: 400 });
    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const existing = await db
      .from("wall")
      .select("*")
      .eq("id", turnId)
      .maybeSingle();
    if (existing.data) return NextResponse.json(existing.data);
    const { data: turn, error } = await db
      .from("queue")
      .select("*")
      .eq("id", turnId)
      .single();
    if (error || turn.status !== "done" || turn.final_likes < turn.threshold)
      return NextResponse.json(
        { error: "This turn did not qualify for the Wall" },
        { status: 409 },
      );
    const { data: strokes, error: strokeError } = await db
      .from("strokes")
      .select("path,color")
      .eq("turn_id", turnId)
      .order("seq");
    if (strokeError) throw strokeError;
    const paths = (strokes || [])
      .map((s) => `<path fill="${s.color}" d="${s.path}"/>`)
      .join("");
    const png = new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="680" viewBox="0 0 1000 680"><rect width="1000" height="680" fill="white"/>${paths}</svg>`,
    )
      .render()
      .asPng();
    const { error: uploadError } = await db.storage
      .from("wall")
      .upload(`${turnId}.png`, png, {
        contentType: "image/png",
        upsert: false,
      });
    if (uploadError && !/already exists|duplicate/i.test(uploadError.message))
      throw uploadError;
    const {
      data: { publicUrl },
    } = db.storage.from("wall").getPublicUrl(`${turnId}.png`);
    const row = {
      id: turnId,
      nickname: turn.nickname,
      image_url: publicUrl,
      likes: turn.final_likes,
      created_at: turn.ended_at,
    };
    const result = await db
      .from("wall")
      .upsert(row, { onConflict: "id", ignoreDuplicates: true });
    if (result.error) throw result.error;
    // Qualifying strokes remain as a recoverable source; rejected drawings are deleted by Postgres.
    return NextResponse.json(row);
  } catch (e) {
    console.error(
      "Wall export failed",
      e instanceof Error ? e.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Could not save artwork. Please retry." },
      { status: 500 },
    );
  }
}
