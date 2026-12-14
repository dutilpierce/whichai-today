"use client";

// The arena stage: an accessible DOM shell (poster, nameplates, captions, controls, result) around a lazily
// loaded three.js canvas. Every fact on screen is DOM text; the canvas is decoration over the same timeline.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Faction } from "@/lib/arena/factions";
import { indexReplay, stateAt } from "@/lib/arena/timeline";
import { TICKS_PER_SECOND, type Replay, type Side } from "@/lib/arena/types";
import type { ArenaRenderer, Quality } from "./three/engine";

export interface StageFighter {
  name: string;
  provider: string;
  faction: Faction;
  scoreLabel: string;
}

export interface StageProps {
  replay: Replay;
  a: StageFighter;
  b: StageFighter;
  outcome: "a" | "b" | "draw";
  heading: string;
  modeLabel: string;
  resultTitle: string;
  resultReason: string;
  dateLabel: string;
  shareUrl: string;
  shareTitle: string;
  links: { href: string; label: string; external?: boolean }[];
  next?: { href: string; label: string } | null;
  poster: ReactNode;
}

type Status = "poster" | "loading" | "ready" | "nowebgl" | "error";
const SPEEDS = [0.5, 1, 1.5, 2];

function supportsWebGL() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export function ArenaStage(props: StageProps) {
  const { replay } = props;
  const index = useMemo(() => indexReplay(replay), [replay]);
  const duration = replay.durationTicks;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ArenaRenderer | null>(null);
  const tickRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const visibleRef = useRef(true);
  const [status, setStatus] = useState<Status>("poster");
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(true);
  const [cinematic, setCinematic] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hud, setHud] = useState(() => ({ tick: 0, hpA: 100, hpB: 100, captions: [] as string[], result: false }));
  const [message, setMessage] = useState<string | null>(null);
  const [quality, setQuality] = useState<Quality | null>(null);

  // Respect reduced motion from the first frame.
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      if (query.matches) {
        setReduced(true);
        setCinematic(false);
      }
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  const syncHud = useCallback(
    (tick: number) => {
      const state = stateAt(index, tick);
      setHud({ tick: state.tick, hpA: state.a.hp, hpB: state.b.hp, captions: state.captions.map((c) => c.text), result: state.result !== null });
    },
    [index],
  );

  const play = useCallback(() => {
    if (tickRef.current >= duration) tickRef.current = 0;
    playingRef.current = true;
    setPlaying(true);
  }, [duration]);
  const pause = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
  }, []);
  const seek = useCallback(
    (tick: number) => {
      tickRef.current = Math.max(0, Math.min(duration, tick));
      rendererRef.current?.audio.seek(tickRef.current);
      syncHud(tickRef.current);
    },
    [duration, syncHud],
  );

  const load = useCallback(async () => {
    if (rendererRef.current || status === "loading") return;
    if (!supportsWebGL()) {
      setStatus("nowebgl");
      return;
    }
    setStatus("loading");
    try {
      const { ArenaRenderer, pickQuality } = await import("./three/engine");
      const canvas = canvasRef.current;
      const stage = stageRef.current;
      if (!canvas || !stage) return;
      const chosen = pickQuality();
      setQuality(chosen);
      const renderer = new ArenaRenderer(canvas, {
        quality: chosen,
        reducedEffects: reduced,
        cameraMode: cinematic ? "cinematic" : "static",
        onContextLost: () => {
          playingRef.current = false;
          setPlaying(false);
          setStatus("error");
        },
      });
      // Dev-only test models are used only when asked for and never in production builds.
      const allowFixtures = process.env.NODE_ENV !== "production" && new URLSearchParams(window.location.search).has("arenaFixtures");
      await renderer.setReplay(replay, { a: props.a.faction, b: props.b.faction }, { allowFixtures });
      const rect = stage.getBoundingClientRect();
      renderer.resize(rect.width, rect.height);
      renderer.render(0, performance.now() / 1000, false);
      rendererRef.current = renderer;
      // Opt-in performance probe: ?arenaStats exposes the renderer's draw-call and frame-cost counters.
      if (new URLSearchParams(window.location.search).has("arenaStats")) {
        (window as unknown as { __arenaRenderer?: ArenaRenderer }).__arenaRenderer = renderer;
      }
      setStatus("ready");
      play();
    } catch (error) {
      console.error("Arena renderer failed", error);
      setStatus("error");
    }
  }, [cinematic, play, props.a.faction, props.b.faction, reduced, replay, status]);

  // Animation loop: advances the tick while playing; keeps idle motion while paused; sleeps when hidden.
  useEffect(() => {
    if (status !== "ready") return;
    let frame = 0;
    let last = performance.now();
    let count = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!visibleRef.current || document.hidden) return;
      if (playingRef.current) {
        tickRef.current += dt * TICKS_PER_SECOND * speedRef.current;
        if (tickRef.current >= duration) {
          tickRef.current = duration;
          playingRef.current = false;
          setPlaying(false);
        }
      }
      rendererRef.current?.render(tickRef.current, now / 1000, playingRef.current);
      if (++count % 4 === 0 || !playingRef.current) syncHud(tickRef.current);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [duration, status, syncHud]);

  // Resize with the container; pause when scrolled away; free the GPU on unmount.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      rendererRef.current?.resize(width, height);
    });
    resize.observe(stage);
    const io = new IntersectionObserver(([entry]) => {
      visibleRef.current = entry.isIntersecting;
    });
    io.observe(stage);
    return () => {
      resize.disconnect();
      io.disconnect();
    };
  }, []);
  useEffect(
    () => () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    },
    [],
  );

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);
  useEffect(() => {
    rendererRef.current?.audio.setMuted(muted);
  }, [muted, status]);
  useEffect(() => {
    rendererRef.current?.setOptions({ reducedEffects: reduced, cameraMode: cinematic ? "cinematic" : "static" });
  }, [reduced, cinematic, status]);

  const toggle = () => {
    if (status !== "ready") return void load();
    if (playingRef.current) pause();
    else play();
  };
  const replayFight = () => {
    seek(0);
    if (status !== "ready") void load();
    else play();
  };
  const skip = () => {
    seek(index.result ? index.result.tick + 30 : duration);
    if (status === "ready") pause();
  };
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stageRef.current?.parentElement?.requestFullscreen();
    } catch {
      setMessage("Fullscreen isn't available here.");
    }
  };
  const share = async () => {
    const data = { title: props.shareTitle, text: `${props.resultTitle} ${props.dateLabel}`, url: props.shareUrl };
    try {
      if (navigator.share) {
        await navigator.share(data);
        return;
      }
      await navigator.clipboard.writeText(props.shareUrl);
      setMessage("Link copied.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage("Couldn't share. Copy the address bar instead.");
    }
  };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    const key = event.key.toLowerCase();
    const map: Record<string, () => void> = {
      " ": toggle,
      k: toggle,
      r: replayFight,
      s: skip,
      m: () => setMuted((m) => !m),
      c: () => setCinematic((c) => !c),
      arrowleft: () => seek(tickRef.current - 2 * TICKS_PER_SECOND),
      arrowright: () => seek(tickRef.current + 2 * TICKS_PER_SECOND),
    };
    if (map[key]) {
      event.preventDefault();
      map[key]();
    }
  };

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [message]);

  const showResult = hud.result || (status !== "ready" && hud.tick >= duration);
  const nameplate = (side: Side) => {
    const fighter = side === "a" ? props.a : props.b;
    const hp = side === "a" ? hud.hpA : hud.hpB;
    return (
      <div className={`flex min-w-0 flex-1 flex-col gap-1 ${side === "b" ? "items-end text-right" : ""}`}>
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: fighter.faction.trim }}>
          {fighter.faction.name}
        </span>
        <span className="truncate font-[family-name:var(--font-fraunces)] text-base font-semibold text-[#f1ebdd] sm:text-xl" title={fighter.name}>
          {fighter.name}
        </span>
        <div className="h-2 w-full max-w-[220px] overflow-hidden rounded-full bg-black/50 ring-1 ring-white/10" aria-hidden="true">
          <div
            className={`h-full rounded-full transition-[width] duration-200 ${side === "b" ? "ml-auto" : ""}`}
            style={{ width: `${hp}%`, background: `linear-gradient(90deg, ${fighter.faction.primary}, ${fighter.faction.glow})` }}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={stageRef}
        className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#0b111b] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)] ring-1 ring-[#b99a63]/30 outline-none focus-visible:ring-2 focus-visible:ring-[#e2bf6e] sm:aspect-video"
        tabIndex={0}
        onKeyDown={onKey}
        role="region"
        aria-label={`${props.heading}: ${props.a.name} against ${props.b.name}. Press space to play or pause, S to skip to the result.`}
      >
        <canvas ref={canvasRef} className={`absolute inset-0 h-full w-full ${status === "ready" ? "opacity-100" : "opacity-0"}`} aria-hidden="true" />
        {status !== "ready" ? <div className="absolute inset-0">{props.poster}</div> : null}

        {/* Nameplates */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-3 bg-gradient-to-b from-black/70 to-transparent p-3 sm:p-5">
          {nameplate("a")}
          <span className="pt-4 font-[family-name:var(--font-fraunces)] text-sm italic text-[#b99a63] sm:pt-6">vs</span>
          {nameplate("b")}
        </div>

        {/* Captions */}
        {captionsOn && status === "ready" && hud.captions.length && !showResult ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
            <p className="rounded-lg bg-black/60 px-3 py-1.5 text-center text-sm text-[#f1ebdd] backdrop-blur-sm sm:text-base">{hud.captions[hud.captions.length - 1]}</p>
          </div>
        ) : null}
        <p className="sr-only" aria-live="polite">
          {status === "ready" && captionsOn ? hud.captions[hud.captions.length - 1] ?? "" : ""}
        </p>

        {/* Poster call to action */}
        {status === "poster" || status === "loading" ? (
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 bg-gradient-to-t from-black/80 to-transparent p-5 pt-16">
            <button
              type="button"
              onClick={() => void load()}
              onPointerEnter={() => void import("./three/engine")}
              onFocus={() => void import("./three/engine")}
              disabled={status === "loading"}
              className="min-h-11 rounded-full bg-[#e2bf6e] px-7 py-2.5 text-base font-semibold text-[#1a1408] shadow-lg transition hover:bg-[#f0d08a] disabled:opacity-70"
            >
              {status === "loading" ? "Raising the banners…" : "Watch the fight"}
            </button>
            <p className="text-xs text-[#a5afba]">{props.modeLabel}</p>
          </div>
        ) : null}
        {status === "nowebgl" || status === "error" ? (
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 bg-black/75 p-5 text-center">
            <p className="text-sm text-[#f1ebdd]">
              {status === "nowebgl" ? "This device can't show the 3D arena. The full fight is written out below." : "The 3D view stopped. The result and the written fight are below."}
            </p>
            {status === "error" ? (
              <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-full bg-[#e2bf6e] px-5 py-2 text-sm font-semibold text-[#1a1408]">
                Reload the arena
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Result card */}
        {showResult && status === "ready" ? (
          <div
            className={`absolute inset-x-3 bottom-3 flex flex-col gap-2 rounded-xl bg-[#111720]/90 p-4 ring-1 ring-[#b99a63]/40 backdrop-blur sm:inset-x-auto sm:bottom-5 sm:max-w-sm ${
              props.outcome === "b" ? "sm:left-5" : "sm:right-5"
            }`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#b99a63]">{props.modeLabel}</p>
            <p className="font-[family-name:var(--font-fraunces)] text-lg font-semibold text-[#f1ebdd]">{props.resultTitle}</p>
            <p className="text-sm leading-6 text-[#c9d1da]">{props.resultReason}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" onClick={replayFight} className="min-h-11 rounded-full bg-[#e2bf6e] px-4 text-sm font-semibold text-[#1a1408]">
                Replay
              </button>
              <button type="button" onClick={() => void share()} className="min-h-11 rounded-full px-4 text-sm font-semibold text-[#f1ebdd] ring-1 ring-[#b99a63]/60">
                Share
              </button>
              {props.next ? (
                <Link href={props.next.href} className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold text-[#f1ebdd] ring-1 ring-white/20">
                  {props.next.label} →
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
        {message ? (
          <p role="status" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-black/80 px-4 py-2 text-sm text-[#f1ebdd]">
            {message}
          </p>
        ) : null}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 text-[#f1ebdd]">
        <button type="button" onClick={toggle} className="min-h-11 min-w-11 rounded-full bg-white/10 px-4 text-sm font-semibold hover:bg-white/15" aria-label={playing ? "Pause" : "Play"}>
          {playing ? "❚❚ Pause" : "▶ Play"}
        </button>
        <button type="button" onClick={replayFight} className="min-h-11 rounded-full px-3 text-sm hover:bg-white/10">
          ↺ Replay
        </button>
        <button type="button" onClick={skip} className="min-h-11 rounded-full px-3 text-sm hover:bg-white/10">
          Skip to result
        </button>
        <label className="flex min-w-[140px] flex-1 items-center gap-2 text-xs text-[#a5afba]">
          <span className="sr-only">Fight position</span>
          <input
            type="range"
            min={0}
            max={duration}
            step={1}
            value={Math.round(hud.tick)}
            onChange={(event) => seek(Number(event.target.value))}
            className="w-full accent-[#e2bf6e]"
            aria-valuetext={`${Math.round(hud.tick / TICKS_PER_SECOND)} of ${Math.round(duration / TICKS_PER_SECOND)} seconds`}
          />
        </label>
        <button type="button" onClick={() => setMuted((m) => !m)} className="min-h-11 rounded-full px-3 text-sm hover:bg-white/10" aria-pressed={!muted}>
          {muted ? "Sound off" : "Sound on"}
        </button>
        <div className="relative">
          <button type="button" onClick={() => setSettingsOpen((o) => !o)} className="min-h-11 rounded-full px-3 text-sm hover:bg-white/10" aria-expanded={settingsOpen} aria-controls="arena-settings">
            Settings
          </button>
          {settingsOpen ? (
            <div id="arena-settings" className="absolute bottom-12 right-0 z-10 flex w-64 flex-col gap-3 rounded-xl bg-[#19212c] p-4 text-sm shadow-xl ring-1 ring-white/10">
              <label className="flex items-center justify-between gap-2">
                Speed
                <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="rounded bg-[#111720] px-2 py-1 text-[#f1ebdd]">
                  {SPEEDS.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center justify-between gap-2">
                Cinematic camera
                <input type="checkbox" checked={cinematic} onChange={(event) => setCinematic(event.target.checked)} />
              </label>
              <label className="flex items-center justify-between gap-2">
                Reduce flashes and shake
                <input type="checkbox" checked={reduced} onChange={(event) => setReduced(event.target.checked)} />
              </label>
              <label className="flex items-center justify-between gap-2">
                Captions
                <input type="checkbox" checked={captionsOn} onChange={(event) => setCaptionsOn(event.target.checked)} />
              </label>
              <button type="button" onClick={() => void fullscreen()} className="min-h-11 rounded-lg bg-white/10 px-3 text-left">
                Fullscreen
              </button>
              <p className="text-xs leading-5 text-[#a5afba]">
                Keys: space play/pause, ←/→ seek, S skip, R replay, M sound, C camera.{quality ? ` Detail: ${quality}.` : ""}
              </p>
            </div>
          ) : null}
        </div>
      </div>
      <p className="text-xs leading-5 text-[#a5afba]">
        The health bars are part of the show, not a benchmark measure.{" "}
        {props.links.map((link, i) => (
          <span key={link.href}>
            {i ? " · " : ""}
            {link.external ? (
              <a href={link.href} className="text-[#e2bf6e] underline-offset-2 hover:underline" rel="noopener">
                {link.label}
              </a>
            ) : (
              <Link href={link.href} className="text-[#e2bf6e] underline-offset-2 hover:underline">
                {link.label}
              </Link>
            )}
          </span>
        ))}
      </p>
    </div>
  );
}
