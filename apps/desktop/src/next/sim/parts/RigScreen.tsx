/* The rig's monitor, playing a recording of the simulator. A picture: no sound, no controls, nothing to focus. The still is
   underneath and stays whenever the film cannot or should not run.
   Both files are already in the art's perspective and bow (636 x 352 art pixels at 584, 92, twice over): WebKit does not always
   keep a matrix3d under a clip, so the page only places a rectangle and cuts it to the glass. A new film has to be warped the same way. */
import { useEffect, useRef, useState } from "react";
import film from "../art/rig-run.mp4";
import still from "../art/rig-run.webp";

/** Away this long and it stops; a glance at another window does not stop it. */
const AWAY_MS = 20_000;

/** The codec is missing from some Linux web views, and a reader who asked for less motion gets the still. */
function useWanted(): boolean {
  const query = () => (typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)"));
  const [calm, setCalm] = useState(() => query()?.matches ?? true);
  useEffect(() => {
    const q = query();
    if (!q) return;
    const on = () => setCalm(q.matches);
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, []);
  return !calm;
}

/* Read whole and played from memory: a web view's own scheme does not answer the ranges a video element asks for (macOS). */
function useFilm(wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    if (!document.createElement("video").canPlayType?.('video/mp4; codecs="avc1.640029"')) return;
    const stop = new AbortController();
    let made: string | null = null;
    const wait = setTimeout(() => {
      fetch(film, { signal: stop.signal })
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => { if (!stop.signal.aborted) setUrl((made = URL.createObjectURL(new Blob([b], { type: "video/mp4" })))); })
        .catch(() => {});
    }, 350);
    return () => { clearTimeout(wait); stop.abort(); if (made) URL.revokeObjectURL(made); setUrl(null); };
  }, [wanted]);
  return url;
}

export function RigScreen() {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const wanted = useWanted();
  const url = useFilm(wanted);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setRunning(false);
    const v = video.current;
    if (!v || !url) return;
    v.muted = true; // React sets the property late, and an unmuted video may not start by itself.
    let seen = typeof IntersectionObserver === "undefined", away = false, alive = true, timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      if (seen && !away && !document.hidden) void v.play()?.catch(() => { if (alive && v.paused && seen && !away && !document.hidden) setRunning(false); });
      else v.pause();
    };
    const blur = () => { clearTimeout(timer); timer = setTimeout(() => { away = true; apply(); }, AWAY_MS); };
    const focus = () => { clearTimeout(timer); away = false; apply(); };
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((e) => { seen = !!e[e.length - 1]?.isIntersecting; apply(); });
    io?.observe(box.current!);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", apply);
    if (!document.hasFocus()) blur();
    apply();
    return () => {
      alive = false;
      clearTimeout(timer);
      io?.disconnect();
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", apply);
      v.pause();
    };
  }, [url]);

  return (
    <div className="nx-sm-rigscreen" aria-hidden="true">
      <div className="nx-sm-rigglow"><i /></div>
      <div ref={box} className="nx-sm-rigglass">
        <div className="nx-sm-rigpanel">
          <img src={still} alt="" draggable={false} />
          {url && <video ref={video} src={url} className={running ? "nx-sm-on" : undefined} muted loop playsInline preload="auto" tabIndex={-1} disablePictureInPicture disableRemotePlayback onTimeUpdate={(e) => { if (!running && e.currentTarget.currentTime > 0) setRunning(true); }} onError={() => setRunning(false)} />}
          <i />
        </div>
      </div>
    </div>
  );
}
