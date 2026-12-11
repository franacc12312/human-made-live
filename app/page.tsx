"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { getStroke } from "perfect-freehand";
import {
  Hand,
  Heart,
  Share2,
  Eraser,
  Trash2,
  PenLine,
  Check,
  X,
  Volume2,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import confetti from "canvas-confetti";
import {
  supabase,
  COLORS,
  COLOR_NAMES,
  WALL_THRESHOLD,
  type Turn,
  type Stroke,
  type Artwork,
} from "@/lib/room";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createResponseOrder } from "@/lib/response-order";
const W = 1000,
  H = 680;
function outline(points: number[][], size: number) {
  const p = getStroke(points, {
    size,
    thinning: 0.5,
    smoothing: 0.6,
    streamline: 0.5,
    simulatePressure: true,
  });
  return p.length
    ? "M " +
        p.map((x) => x.map((n) => n.toFixed(1)).join(" ")).join(" L ") +
        " Z"
    : "";
}
export default function Home() {
  const [uid, setUid] = useState(""),
    [name, setName] = useState(""),
    [draft, setDraft] = useState(""),
    [queue, setQueue] = useState<Turn[]>([]),
    [turn, setTurn] = useState<Turn | null>(null),
    [strokes, setStrokes] = useState<Stroke[]>([]),
    [color, setColor] = useState(COLORS[7]),
    [size, setSize] = useState(8),
    [erase, setErase] = useState(false),
    [now, setNow] = useState(Date.now()),
    [offset, setOffset] = useState(0),
    [error, setError] = useState(""),
    [connected, setConnected] = useState(false),
    [joining, setJoining] = useState(false),
    [confirmingReady, setConfirmingReady] = useState(false),
    [readyError, setReadyError] = useState<{
      turnId: string;
      message: string;
    } | null>(null),
    [showJoin, setShowJoin] = useState(false),
    [share, setShare] = useState(false),
    [tab, setTab] = useState("studio"),
    [likes, setLikes] = useState<string[]>([]),
    [wall, setWall] = useState<Artwork[]>([]),
    [watchers, setWatchers] = useState(0),
    [threshold, setThreshold] = useState(WALL_THRESHOLD),
    [notice, setNotice] = useState(""),
    [reactions, setReactions] = useState<
      { id: string; emoji: string; x: number }[]
    >([]);
  const turnRef = useRef<Turn | null>(null),
    uidRef = useRef(""),
    channel = useRef<RealtimeChannel | null>(null),
    pending = useRef(new Map<string, Stroke>()),
    clearPending = useRef(false),
    sending = useRef(false),
    strokeRef = useRef<{
      id: string;
      points: number[][];
      color: string;
      size: number;
    } | null>(null),
    svg = useRef<SVGSVGElement>(null),
    seenDone = useRef(new Set<string>()),
    responseOrder = useRef(createResponseOrder()),
    readyRequest = useRef(false),
    clearEpoch = useRef(0),
    recovering = useRef(false);
  const mine = queue.find((q) => q.viewer_id === uid),
    drawing = !!turn && turn.viewer_id === uid,
    remaining = turn
      ? Math.max(
          0,
          Math.ceil((Date.parse(turn.turn_started_at!) + 15000 - now) / 1000),
        )
      : 15,
    ready = mine?.status === "ready_check" || mine?.status === "ready",
    readyConfirmed = mine?.status === "ready",
    readySeconds = mine?.ready_started_at
      ? Math.max(
          0,
          Math.ceil((Date.parse(mine.ready_started_at) + 5000 - now) / 1000),
        )
      : 5;
  const merge = useCallback(
    (incoming: Stroke[], clear = false, snapshot = false) =>
      setStrokes((old) => {
        const m = new Map((clear ? [] : old).map((s) => [s.id, s]));
        incoming.forEach((s) => {
          if (!snapshot || !m.has(s.id)) m.set(s.id, s);
        });
        return [...m.values()];
      }),
    [],
  );
  const loadLikes = useCallback(async (id: string) => {
    const { data } = await supabase
      .from("likes")
      .select("viewer_id")
      .eq("turn_id", id);
    if (turnRef.current?.id === id)
      setLikes(data?.map((x) => x.viewer_id) || []);
  }, []);
  const loadWall = useCallback(async () => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    const { data } = await supabase
      .from("wall")
      .select("*")
      .gte("created_at", date.toISOString())
      .order("created_at", { ascending: false });
    setWall(data || []);
  }, []);
  const refresh = useCallback(
    async (resync = false) => {
      const generation = responseOrder.current.begin();
      const { data, error: e } = await supabase
        .from("queue")
        .select("*")
        .in("status", ["waiting", "ready_check", "ready", "drawing"])
        .order("joined_at")
        .order("id");
      if (!responseOrder.current.accept(generation)) return;
      if (e) {
        setError(e.message);
        return;
      }
      setQueue(data || []);
      const current = data?.find((q) => q.status === "drawing") || null;
      if (current?.id !== turnRef.current?.id || resync) {
        clearEpoch.current++;
        turnRef.current = current;
        setTurn(current);
        setStrokes([]);
        setLikes([]);
        pending.current.clear();
        clearPending.current = false;
        strokeRef.current = null;
        if (current) {
          const epoch = clearEpoch.current;
          const result = await supabase
            .from("strokes")
            .select("*")
            .eq("turn_id", current.id)
            .order("seq");
          if (
            turnRef.current?.id === current.id &&
            epoch === clearEpoch.current
          )
            merge(result.data || [], false, true);
          await loadLikes(current.id);
        }
      }
    },
    [merge, loadLikes],
  );
  const celebrate = useCallback(
    (a: Artwork) => {
      setNotice(`🎨 ${a.nickname} made the Wall!`);
      confetti({ particleCount: 100, spread: 80, colors: COLORS });
      setTimeout(() => setNotice(""), 4500);
      loadWall();
    },
    [loadWall],
  );
  const react = useCallback((emoji: string) => {
    const id = crypto.randomUUID();
    setReactions((r) => [
      ...r.slice(-15),
      { id, emoji, x: 15 + Math.random() * 70 },
    ]);
    setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 2300);
  }, []);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let ch: RealtimeChannel;
    let reactionChannel: RealtimeChannel;
    let recoveryTimer: ReturnType<typeof setInterval>;
    async function init() {
      try {
        const saved = localStorage.getItem("human-made-name") || "";
        setName(saved);
        setDraft(saved);
        let {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) {
          const result = await supabase.auth.signInAnonymously();
          if (result.error) throw result.error;
          session = result.data.session;
        }
        if (!session) throw Error("Could not join the studio.");
        if (cancelled) return;
        uidRef.current = session.user.id;
        setUid(session.user.id);
        localStorage.setItem("viewer_id", session.user.id);
        const start = Date.now();
        const { data: time, error: timeError } =
          await supabase.rpc("server_time");
        if (timeError || !Number.isFinite(Date.parse(time)))
          throw Error("Could not sync the studio clock. Refresh to try again.");
        setOffset(Date.parse(time) - (start + Date.now()) / 2);
        const cfg = await supabase
          .from("settings")
          .select("wall_threshold")
          .single();
        if (cfg.data) setThreshold(cfg.data.wall_threshold);
        await refresh();
        await loadWall();
        if (cancelled) return;
        await supabase.realtime.setAuth(session.access_token);
        if (cancelled) return;
        ch = supabase.channel("room", {
          config: { private: true, presence: { key: session.user.id } },
        });
        reactionChannel = supabase.channel("reactions");
        channel.current = reactionChannel;
        reactionChannel
          .on("broadcast", { event: "reaction" }, ({ payload }) => {
            if (["🔥", "😂", "👏", "😍", "🤯"].includes(payload.emoji))
              react(payload.emoji);
          })
          .subscribe();
        ch.on("broadcast", { event: "strokes" }, ({ payload }) => {
          if (
            payload.turn_id === turnRef.current?.id &&
            payload.viewer_id === turnRef.current?.viewer_id &&
            payload.viewer_id !== uidRef.current
          ) {
            if (payload.clear) clearEpoch.current++;
            merge(payload.strokes, payload.clear);
          }
        })
          .on("presence", { event: "sync" }, () =>
            setWatchers(Object.keys(ch.presenceState()).length),
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "queue" },
            (payload) => {
              const q = payload.new as Turn;
              if (q.status === "skipped" && q.viewer_id === uidRef.current) {
                setNotice("Missed your turn? Hop back in line.");
                setTimeout(() => setNotice(""), 3500);
              }
              if (q.status === "done" && !seenDone.current.has(q.id)) {
                seenDone.current.add(q.id);
                if ((q.final_likes || 0) >= (q.threshold || threshold)) {
                  fetch("/api/finalize", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ turnId: q.id }),
                  }).catch(() => {});
                } else {
                  setNotice("Gone forever 💨");
                  setTimeout(() => setNotice(""), 1300);
                }
              }
              refresh();
            },
          )
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "likes" },
            () => {
              if (turnRef.current) loadLikes(turnRef.current.id);
            },
          )
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "wall" },
            (p) => celebrate(p.new as Artwork),
          )
          .subscribe(async (status) => {
            if (cancelled) return;
            setConnected(status === "SUBSCRIBED");
            if (status === "SUBSCRIBED") {
              await ch.track({ viewer_id: session!.user.id });
              await refresh(true);
            }
          });
        // Polling is a recovery path; Postgres owns every transition and deadline.
        const poll = async () => {
          try {
            const { error: e } = await supabase.rpc("advance_turn");
            if (cancelled) return;
            if (e) setError(e.message);
            await refresh();
          } catch {
            if (!cancelled)
              setError("Studio connection interrupted. Reconnecting…");
          } finally {
            if (!cancelled) timer = setTimeout(poll, 700);
          }
        };
        timer = setTimeout(poll, 700);
        const recover = async () => {
          if (recovering.current || cancelled) return;
          recovering.current = true;
          try {
            const { data: finished } = await supabase
              .from("queue")
              .select("id,final_likes,threshold")
              .eq("status", "done")
              .gte("ended_at", new Date(Date.now() - 86400000).toISOString())
              .gte("final_likes", 1)
              .order("ended_at", { ascending: false })
              .limit(30);
            const eligible = (finished || []).filter(
              (q) => q.final_likes >= q.threshold,
            );
            if (eligible.length) {
              const { data: saved } = await supabase
                .from("wall")
                .select("id")
                .in(
                  "id",
                  eligible.map((q) => q.id),
                );
              const savedIds = new Set((saved || []).map((w) => w.id));
              for (const q of eligible
                .filter((q) => !savedIds.has(q.id))
                .slice(0, 3)) {
                await fetch("/api/finalize", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ turnId: q.id }),
                });
              }
            }
          } catch {
            // Retry on the next recovery interval after a transient network failure.
          } finally {
            recovering.current = false;
          }
        };
        recover();
        recoveryTimer = setInterval(recover, 15000);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : "Could not connect. Refresh to try again.",
        );
      }
    }
    init();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(recoveryTimer);
      if (ch) supabase.removeChannel(ch);
      if (reactionChannel) supabase.removeChannel(reactionChannel);
    };
  }, [refresh, loadLikes, loadWall, merge, react, celebrate]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + offset), 50);
    return () => clearInterval(id);
  }, [offset]);
  useEffect(() => {
    const id = setInterval(async () => {
      const t = turnRef.current;
      if (
        sending.current ||
        !t ||
        (!pending.current.size && !clearPending.current)
      )
        return;
      const batch = [...pending.current.values()];
      const clear = clearPending.current;
      pending.current.clear();
      clearPending.current = false;
      sending.current = true;
      const { error: e } = await supabase.rpc("draw_batch", {
        p_turn: t.id,
        p_strokes: batch,
        p_clear: clear,
      });
      sending.current = false;
      if (e && Date.now() + offset < Date.parse(t.turn_started_at!) + 15000)
        setError("Ink connection interrupted. Try another stroke.");
    }, 50);
    return () => clearInterval(id);
  }, [offset]);
  function point(e: React.PointerEvent<SVGSVGElement>) {
    const cursor = e.currentTarget.createSVGPoint();
    cursor.x = e.clientX;
    cursor.y = e.clientY;
    const p = cursor.matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
    return [Math.max(0, Math.min(W, p.x)), Math.max(0, Math.min(H, p.y)), 0.5];
  }
  function draw(e: React.PointerEvent<SVGSVGElement>) {
    if (!drawing || remaining <= 0 || !strokeRef.current) return;
    const s = strokeRef.current;
    s.points.push(point(e));
    const update = {
      id: s.id,
      path: outline(s.points, s.size),
      color: s.color,
    };
    pending.current.set(s.id, update);
    merge([update]);
  }
  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (!drawing || remaining <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    strokeRef.current = {
      id: crypto.randomUUID(),
      points: [point(e)],
      color: erase ? "#ffffff" : color,
      size: erase ? size * 4 : size,
    };
    draw(e);
  }
  async function join(e?: React.FormEvent) {
    e?.preventDefault();
    const nickname = draft.trim();
    if (!nickname || !uid || joining) return;
    setJoining(true);
    setError("");
    const { error: e2 } = await supabase
      .from("queue")
      .insert({ viewer_id: uid, nickname });
    if (e2) setError(e2.message);
    else {
      setName(nickname);
      localStorage.setItem("human-made-name", nickname);
      setShowJoin(false);
      await supabase.rpc("advance_turn");
      await refresh();
    }
    setJoining(false);
  }
  async function like() {
    if (!turn || drawing || likes.includes(uid)) return;
    const { error: e } = await supabase
      .from("likes")
      .insert({ turn_id: turn.id, viewer_id: uid });
    if (e) setError(e.message);
    else await loadLikes(turn.id);
  }
  async function confirmReady() {
    if (!mine || mine.status !== "ready_check" || readyRequest.current) return;
    const turnId = mine.id;
    readyRequest.current = true;
    setConfirmingReady(true);
    setReadyError(null);
    try {
      const { data, error: confirmationError } = await supabase.rpc(
        "confirm_ready",
        {
          p_turn: turnId,
        },
      );
      if (confirmationError) throw confirmationError;
      if (!data?.outcome) throw new Error("Missing confirmation");
      // Apply the acknowledged server row immediately; an older poll must not
      // put the button back into an unconfirmed state.
      responseOrder.current.invalidate();
      const confirmedTurn = data.turn as Turn | null;
      if (confirmedTurn) {
        setQueue((rows) =>
          rows.flatMap((row) =>
            row.id !== turnId
              ? [row]
              : ["done", "skipped"].includes(confirmedTurn.status)
                ? []
                : [confirmedTurn],
          ),
        );
      }
      if (data.outcome === "expired" || data.outcome === "not_found") {
        setNotice("The ready check expired. Get in line to try again.");
        setTimeout(() => setNotice(""), 5000);
      } else if (data.outcome === "not_ready") {
        setReadyError({
          turnId,
          message: "Your ready check hasn’t started yet. Please try again.",
        });
      }
      await refresh();
    } catch {
      setReadyError({
        turnId,
        message: "Couldn’t confirm. Tap again to retry.",
      });
    } finally {
      readyRequest.current = false;
      setConfirmingReady(false);
    }
  }
  const waiting = queue.filter((q) => q.status !== "drawing"),
    position = waiting.findIndex((q) => q.viewer_id === uid),
    ownLabel = mine
      ? drawing
        ? "Your moment. Make it human."
        : mine.status === "ready"
          ? "You’re ready. Get your pen warmed up!"
          : `${position} ${position === 1 ? "person" : "people"} ahead of you`
      : "No skill required. Just a little courage.";
  return (
    <main className={drawing ? "is-drawing" : ""}>
      <svg className="filters" aria-hidden="true">
        <filter id="wobble">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".025"
            numOctaves="3"
            seed="8"
          />
          <feDisplacementMap in="SourceGraphic" scale="1.2" />
        </filter>
      </svg>
      <header>
        <a className="logo" href="/" aria-label="Human Made home">
          <span className="logo-mark" aria-hidden="true">
            <Hand className="logo-hand" strokeWidth={1.5} />
          </span>
          <span>
            Human
            <br />
            Made
          </span>
        </a>
        <nav>
          <button
            className={tab === "studio" ? "active" : ""}
            onClick={() => setTab("studio")}
          >
            The studio <span className="live-dot" />
          </button>
          <button
            className={tab === "wall" ? "active" : ""}
            onClick={() => setTab("wall")}
          >
            Wall of the Day <span className="nav-count">{wall.length}</span>
          </button>
        </nav>
        <button
          aria-label="Invite a friend"
          className="share"
          onClick={() => setShare(true)}
        >
          <Share2 size={17} />
          <span>Invite a friend</span>
        </button>
      </header>
      <section className="intro">
        <span className="eyebrow">A SMALL REBELLION AGAINST THE MACHINE</span>
        <h1>
          Bring back{" "}
          <span>
            art.
            <svg viewBox="0 0 150 20">
              <path d="M3 13 Q65 2 143 10 M10 18 Q70 9 135 16" />
            </svg>
          </span>
        </h1>
        <p>
          One canvas. One human. <b>15 seconds.</b>
          <br className="mobile-break" /> What will you leave behind?
        </p>
        <span className="intro-star" aria-hidden="true">
          ✧
        </span>
      </section>
      {error && (
        <div className="error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {tab === "studio" ? (
        <>
          <section className="studio-head">
            <div className="turn-heading">
              <div
                className={"timer " + (remaining <= 5 && turn ? "urgent" : "")}
              >
                <svg viewBox="0 0 70 70">
                  <circle cx="35" cy="35" r="30" />
                  <circle
                    cx="35"
                    cy="35"
                    r="30"
                    style={{
                      strokeDasharray: 189,
                      strokeDashoffset: 189 * (1 - remaining / 15),
                    }}
                  />
                </svg>
                <span>
                  {turn ? remaining : "15"}
                  <small>s</small>
                </span>
              </div>
              <div>
                <b>
                  {turn
                    ? `${drawing ? "You" : turn.nickname} ${drawing ? "are" : "is"} drawing`
                    : "The canvas is yours."}
                </b>
                <span>
                  {turn
                    ? "A little moment of human magic."
                    : "Every masterpiece starts with a brave scribble."}
                </span>
              </div>
            </div>
          </section>
          <div className="workspace">
            <aside
              className={"tools " + (!drawing ? "locked" : "")}
              aria-label="Drawing tools"
            >
              <span className="tool-title">YOUR TOOLS</span>
              <div className="colors">
                {COLORS.map((c, i) => (
                  <button
                    disabled={!drawing}
                    key={c}
                    style={{ background: c }}
                    aria-label={COLOR_NAMES[i]}
                    aria-pressed={color === c && !erase}
                    className={color === c && !erase ? "selected" : ""}
                    onClick={() => {
                      setColor(c);
                      setErase(false);
                    }}
                  >
                    {color === c && !erase && <Check size={17} />}
                  </button>
                ))}
              </div>
              <span className="tool-divider" />
              <div className="brushes">
                {[4, 8, 16].map((s, i) => (
                  <button
                    key={s}
                    disabled={!drawing}
                    aria-label={["Fine brush", "Medium brush", "Bold brush"][i]}
                    aria-pressed={size === s}
                    className={size === s ? "selected" : ""}
                    onClick={() => setSize(s)}
                  >
                    <span style={{ width: 5 + i * 5, height: 5 + i * 5 }} />
                  </button>
                ))}
              </div>
              <span className="tool-divider" />
              <button
                className={erase ? "selected" : ""}
                disabled={!drawing}
                aria-label="Eraser"
                aria-pressed={erase}
                onClick={() => setErase(!erase)}
              >
                <Eraser size={21} />
              </button>
              <button
                disabled={!drawing}
                aria-label="Clear canvas"
                onClick={() => {
                  clearEpoch.current++;
                  setStrokes([]);
                  pending.current.clear();
                  clearPending.current = true;
                  strokeRef.current = null;
                }}
              >
                <Trash2 size={20} />
              </button>
              <span className="tools-note">
                {drawing ? "go wild!" : "just watch…"}
              </span>
            </aside>
            <div className="canvas-column">
              <div className={"canvas-wrap " + (drawing ? "your-canvas" : "")}>
                <span className="tape tape-left" />
                <span className="tape tape-right" />
                <svg
                  ref={svg}
                  data-testid="canvas"
                  className="canvas"
                  viewBox={`0 0 ${W} ${H}`}
                  onPointerDown={down}
                  onPointerMove={draw}
                  onPointerUp={(e) => {
                    draw(e);
                    strokeRef.current = null;
                  }}
                  onPointerCancel={() => {
                    strokeRef.current = null;
                  }}
                  style={{
                    touchAction: drawing ? "none" : "pan-y",
                    cursor: drawing ? "crosshair" : "default",
                  }}
                  role="img"
                  aria-label={
                    turn
                      ? `Live drawing by ${turn.nickname}`
                      : "Empty shared canvas"
                  }
                >
                  <rect width={W} height={H} fill="#fff" />
                  {strokes.map((s) => (
                    <path key={s.id} d={s.path} fill={s.color} />
                  ))}
                </svg>
                {!turn && (
                  <div className="empty-canvas">
                    <div className="doodle-flower">✳</div>
                    <h2>Nobody is making art right now.</h2>
                    <p>
                      A blank canvas. A tiny window of time.
                      <br />A very good place to start.
                    </p>
                    <button
                      onClick={() => {
                        setDraft(name);
                        setShowJoin(true);
                      }}
                      disabled={!!mine || !uid}
                    >
                      {mine ? "Your turn is coming…" : "Get in line."}
                      <PenLine size={20} />
                    </button>
                    <span className="empty-note">
                      your doodle belongs here ♡
                    </span>
                  </div>
                )}
                <span className="canvas-signature">
                  human made / live & unfiltered
                </span>
                {reactions.map((r) => (
                  <span
                    key={r.id}
                    className="floating-reaction"
                    style={{ left: `${r.x}%` }}
                  >
                    {r.emoji}
                  </span>
                ))}
                {notice && (
                  <div className="celebration" role="status">
                    {notice}
                  </div>
                )}
              </div>
              <div className="canvas-bottom">
                <span className="viewers">
                  <span className="live-dot" />
                  {watchers} watching
                </span>
                <div className="reactions" aria-label="Send a reaction">
                  {["🔥", "😂", "👏", "😍", "🤯"].map((emoji) => (
                    <button
                      aria-label={`React ${emoji}`}
                      key={emoji}
                      disabled={!connected}
                      onClick={() => {
                        react(emoji);
                        channel.current?.send({
                          type: "broadcast",
                          event: "reaction",
                          payload: { emoji },
                        });
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <span className="sound-note">
                  <Volume2 size={15} /> feel something.
                </span>
              </div>
            </div>
            <aside className="line-panel">
              <div className="line-title">
                <h2>The Line</h2>
                <span>{waiting.length}</span>
                <svg viewBox="0 0 200 12">
                  <path d="M2 8 Q85 1 195 6" />
                </svg>
              </div>
              <ol>
                {waiting.slice(0, 5).map((q, i) => (
                  <li key={q.id} className={q.viewer_id === uid ? "you" : ""}>
                    <span
                      className="avatar"
                      style={{ background: COLORS[(i + 2) % COLORS.length] }}
                    >
                      {q.nickname.charAt(0).toUpperCase()}
                    </span>
                    <span>
                      {q.nickname}
                      {q.viewer_id === uid && <small>you’re #{i + 1}</small>}
                    </span>
                    <span className="place">
                      {q.status === "ready"
                        ? "✓"
                        : q.status === "ready_check"
                          ? "!"
                          : `0${i + 1}`}
                    </span>
                  </li>
                ))}
              </ol>
              {waiting.length > 5 && <p>+ {waiting.length - 5} more humans</p>}
            </aside>
          </div>
          <section className="action-row">
            <div className="join-action">
              <button
                className="join-button"
                disabled={!uid || !!mine}
                onClick={() => {
                  setDraft(name);
                  setShowJoin(true);
                }}
              >
                <PenLine size={24} />
                {drawing
                  ? "Make your mark!"
                  : mine
                    ? "You’re in line!"
                    : "Get in line"}
                <span>✦</span>
              </button>
              <p>{ownLabel}</p>
            </div>
            <div className="like-action">
              <button
                aria-label="Like this drawing"
                disabled={
                  !turn || drawing || likes.includes(uid) || remaining <= 0
                }
                className={likes.includes(uid) ? "liked" : ""}
                onClick={like}
              >
                <Heart
                  size={28}
                  fill={likes.includes(uid) ? "currentColor" : "none"}
                />
                <span>
                  {likes.includes(uid) ? "Loved it!" : "Love it? Save it."}
                  <small>
                    {likes.length}/{turn?.threshold || threshold} to make the
                    Wall
                  </small>
                </span>
              </button>
              <p>
                {drawing
                  ? "Let the crowd fall in love."
                  : "A little love makes art last."}
              </p>
            </div>
          </section>
          <section className="manifesto">
            <span>✳</span>
            <p>
              Everything today was made by AI.
              <br />
              <strong>This was made by you, by hand, in 15 seconds.</strong>
            </p>
            <span>♡</span>
          </section>
        </>
      ) : (
        <section className="wall-view">
          <div className="wall-heading">
            <div>
              <span className="eyebrow">
                SOME THINGS DESERVE TO STICK AROUND
              </span>
              <h2>
                The Wall of the Day<span>✧</span>
              </h2>
            </div>
            <span>
              {new Date().toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
              })}
            </span>
          </div>
          {wall.length ? (
            <div className="wall-grid">
              {wall.map((a, i) => (
                <article
                  className="art-card"
                  key={a.id}
                  style={{ transform: `rotate(${i % 2 ? -2 : 2}deg)` }}
                >
                  <span className="tape" />
                  <img
                    src={a.image_url}
                    alt={`A drawing made by ${a.nickname} in 15 seconds`}
                  />
                  <div>
                    <h3>{a.nickname}</h3>
                    <span>♡ {a.likes}</span>
                  </div>
                  <p>15 seconds. A little bit of soul.</p>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-wall">
              <span>♡</span>
              <h3>A wall waiting for a little love.</h3>
              <p>
                Drawings with {threshold} hearts earn a place here.
                <br />
                Be part of the first one.
              </p>
              <button className="join-button" onClick={() => setTab("studio")}>
                Back to the studio <PenLine size={20} />
              </button>
            </div>
          )}
        </section>
      )}
      <footer>
        <span>
          Human Made. <b>Bring Back Art.</b>
        </span>
        <span>
          No prompts. No undo. Just you. <span>✦</span>
        </span>
      </footer>
      {showJoin && (
        <div className="modal-backdrop">
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Join the line"
            className="modal join-modal"
            onSubmit={join}
          >
            <button
              type="button"
              className="close"
              aria-label="Close join dialog"
              onClick={() => setShowJoin(false)}
            >
              <X />
            </button>
            <span className="modal-doodle">✳</span>
            <span className="eyebrow">HELLO, HUMAN</span>
            <h2>
              What should we
              <br />
              call the artist?
            </h2>
            <p>
              A name, a nickname, your alter ego.
              <br />
              No account. No big deal.
            </p>
            <label htmlFor="artist">Artist name</label>
            <input
              id="artist"
              placeholder="e.g. Maya the magnificent"
              maxLength={24}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
              required
            />
            <button
              className="join-button"
              disabled={!draft.trim() || joining || !uid}
            >
              {joining ? "Joining…" : "Get in line"}
              <PenLine size={22} />
            </button>
            <small>Your 15 seconds are waiting.</small>
          </form>
        </div>
      )}
      {ready && (
        <div className="modal-backdrop ready-backdrop">
          <section
            className="modal ready-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Ready check"
          >
            <span className="eyebrow">YOUR MOMENT IS ALMOST HERE</span>
            <div className="ready-number">{readySeconds}</div>
            <h2>
              {readyConfirmed ? (
                "You’re in!"
              ) : (
                <>
                  You’re up in {readySeconds}!<br />
                  Are you here?
                </>
              )}
            </h2>
            <p>
              {readyConfirmed
                ? "Your canvas is coming up."
                : "One deep breath. One blank canvas."}
              <br />
              Show us what’s in your head.
            </p>
            <button
              className="join-button"
              disabled={confirmingReady || readyConfirmed}
              aria-busy={confirmingReady}
              onClick={confirmReady}
            >
              {readyConfirmed
                ? "Confirmed"
                : confirmingReady
                  ? "Confirming…"
                  : "I’m here!"}{" "}
              <Check size={24} />
            </button>
            {readyError?.turnId === mine?.id && (
              <p role="alert">{readyError?.message}</p>
            )}
            <small aria-live="polite">
              {readyConfirmed
                ? "You’re ready. Your turn will start automatically."
                : "Tap before time runs out to keep your turn."}
            </small>
          </section>
        </div>
      )}
      {share && (
        <div className="modal-backdrop">
          <section
            className="modal share-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Invite a friend"
          >
            <button
              className="close"
              aria-label="Close share dialog"
              onClick={() => setShare(false)}
            >
              <X />
            </button>
            <h2>
              Art is better
              <br />
              with humans.
            </h2>
            <p>Scan it. Share it. Pass the pen.</p>
            <QRCodeSVG
              value={
                typeof window !== "undefined" ? window.location.origin : ""
              }
              size={190}
            />
            <button
              className="join-button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(location.origin);
                  setNotice("Link copied!");
                  setShare(false);
                  setTimeout(() => setNotice(""), 2000);
                } catch {
                  setError(`Share this link: ${location.origin}`);
                }
              }}
            >
              Copy the invite <Share2 size={20} />
            </button>
          </section>
        </div>
      )}
    </main>
  );
}
