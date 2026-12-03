"use client";
import { useEffect, useRef, useState } from "react";
import { Maximize2, Pause, Play, Volume2, VolumeX, X } from "lucide-react";

const SRC = "/videos/himmer-launch-film.mp4";
const POSTER = "/videos/himmer-launch-film-poster.webp";

const chapters = [
  { at: 0, label: "The old way" },
  { at: 18, label: "Scan the QR" },
  { at: 33, label: "Upload and pick pages" },
  { at: 53, label: "See the exact price" },
  { at: 58, label: "Pay with UPI" },
  { at: 64, label: "Collect your print" },
] as const;

function fmt(s: number) {
  if (!Number.isFinite(s)) return "0:00";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

export function LaunchFilm() {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const modalVideo = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const resumeAt = useRef(0);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [open, setOpen] = useState(false);
  const [shouldLoad, setShouldLoad] = useState(false);

  // Defer attaching video src until the player approaches the viewport so hero LCP is untouched.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      const id = setTimeout(() => setShouldLoad(true), 0);
      return () => clearTimeout(id);
    }
    const loader = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShouldLoad(true);
          loader.disconnect();
        }
      },
      { rootMargin: "300px 0px" }
    );
    loader.observe(el);
    return () => loader.disconnect();
  }, []);

  // Autoplay (muted) only while at least half the player is on screen.
  useEffect(() => {
    const el = wrap.current;
    const v = video.current;
    if (!el || !v || !shouldLoad) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Short viewports (landscape phones) can never show half of the player, so also accept
    // "the video fills most of the screen height".
    const io = new IntersectionObserver(([entry]) => {
      const visible = entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= window.innerHeight * 0.6;
      if (visible) { if (!userPaused.current && !dialog.current?.open) v.play().catch(() => {}); }
      else v.pause();
    }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
    io.observe(el);
    return () => io.disconnect();
  }, [shouldLoad]);

  useEffect(() => { if (open) dialog.current?.showModal(); }, [open]);

  function toggle() {
    setShouldLoad(true);
    const v = video.current;
    if (!v) return;
    if (v.paused) { userPaused.current = false; v.play().catch(() => {}); }
    else { userPaused.current = true; v.pause(); }
  }

  function toggleSound() {
    setShouldLoad(true);
    const v = video.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    if (!v.muted && v.paused) { userPaused.current = false; v.play().catch(() => {}); }
  }

  function jumpTo(at: number) {
    setShouldLoad(true);
    const v = video.current;
    if (!v) return;
    v.currentTime = at;
    userPaused.current = false;
    v.play().catch(() => {});
  }

  function seek(pct: number) {
    const v = video.current;
    if (v && v.duration) v.currentTime = (pct / 100) * v.duration;
  }

  function expand() {
    const v = video.current;
    if (!v) return;
    resumeAt.current = v.currentTime;
    v.pause();
    setOpen(true);
  }

  function onModalClosed() {
    const v = video.current;
    const m = modalVideo.current;
    if (v) {
      if (m) v.currentTime = m.currentTime;
      if (!userPaused.current) v.play().catch(() => {});
    }
    setOpen(false);
  }

  const pct = duration ? (time / duration) * 100 : 0;
  const current = chapters.reduce((acc, c, i) => (time >= c.at ? i : acc), 0);

  return (
    <>
      <div className={`hm-film${playing ? "" : " is-paused"}`} ref={wrap}>
        <video
          ref={video}
          src={shouldLoad ? SRC : undefined}
          poster={POSTER}
          width={1280}
          height={720}
          muted
          loop
          playsInline
          preload="none"
          aria-label="HIMMER launch film: how printing works with HIMMER"
          onClick={toggle}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        />

        {!playing && (
          <button type="button" className="hm-film-center" onClick={toggle} aria-label="Play video">
            <Play size={30} fill="currentColor" />
          </button>
        )}

        {muted && playing && (
          <button type="button" className="hm-film-sound" onClick={toggleSound}>
            <VolumeX size={16} /> Tap for sound
          </button>
        )}

        <div className="hm-film-bar">
          <button type="button" className="hm-film-btn" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
          </button>
          <input
            type="range" min={0} max={100} step={0.1} value={pct}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek" aria-valuetext={`${fmt(time)} of ${fmt(duration)}`}
          />
          <span className="hm-film-time">{fmt(time)} / {fmt(duration)}</span>
          <button type="button" className="hm-film-btn" onClick={toggleSound} aria-label={muted ? "Turn sound on" : "Mute"}>
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <button type="button" className="hm-film-btn" onClick={expand} aria-label="Watch in a larger view">
            <Maximize2 size={18} />
          </button>
        </div>
      </div>

      <ol className="hm-film-chapters" aria-label="Jump to a moment in the video">
        {chapters.map((c, i) => (
          <li key={c.label}>
            <button type="button" className={`hm-film-chapter${i === current ? " is-active" : ""}`} onClick={() => jumpTo(c.at)} aria-current={i === current ? "true" : undefined}>
              <span>{fmt(c.at)}</span>
              {c.label}
            </button>
          </li>
        ))}
      </ol>

      <dialog
        ref={dialog}
        className="hm-film-dialog"
        aria-label="HIMMER launch film"
        onClose={onModalClosed}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        {open && (
          <>
            <button type="button" className="hm-film-close" onClick={() => dialog.current?.close()} aria-label="Close video">
              <X size={20} />
            </button>
            <video
              ref={modalVideo}
              src={SRC}
              poster={POSTER}
              controls
              autoPlay
              playsInline
              onLoadedMetadata={(e) => { e.currentTarget.currentTime = resumeAt.current; }}
            />
          </>
        )}
      </dialog>
    </>
  );
}
