/** A short, soft two-note chime for "timer done", synthesised with WebAudio (no audio files). */
export function playChime(ctx: AudioContext): void {
  if (ctx.state !== "running") return; // autoplay policy: stay quiet until the user has interacted
  const t0 = ctx.currentTime + 0.02;
  const notes: { freq: number; at: number; len: number }[] = [
    { freq: 784, at: 0, len: 0.55 }, // G5
    { freq: 1047, at: 0.22, len: 0.8 }, // C6
  ];
  const out = ctx.createGain();
  out.gain.value = 0.35;
  out.connect(ctx.destination);
  for (const { freq, at, len } of notes) {
    // a fundamental plus a quiet octave gives a bell-ish tone
    for (const [mult, level] of [
      [1, 1],
      [2, 0.25],
    ] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq * mult;
      const start = t0 + at;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(level, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + len);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + len + 0.05);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
    }
  }
  window.setTimeout(() => out.disconnect(), 1500);
}

const ANNOUNCEMENTS = "cooking-web:recent-timer-chimes";

/** All tabs show the alert. Only an audio-ready tab claims the sound. */
export function playTimerChime(ctx: AudioContext, event: string): void {
  if (ctx.state !== "running") return;
  const claim = () => {
    if (ctx.state !== "running") return;
    try {
      const recent = (localStorage.getItem(ANNOUNCEMENTS) ?? "").split(",");
      if (recent.includes(event)) return;
      localStorage.setItem(ANNOUNCEMENTS, [...recent.slice(-63), event].join(","));
    } catch {
      // Storage can be unavailable in some browser modes. Keep the sound usable.
    }
    playChime(ctx);
  };
  if (navigator.locks) {
    void navigator.locks.request(ANNOUNCEMENTS, claim).catch(claim);
  } else {
    claim();
  }
}
