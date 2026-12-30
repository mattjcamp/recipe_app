// The sound a cooking timer makes. Generated rather than an audio file so it
// works offline with nothing to download.

let ctx: AudioContext | null = null;
let beeping: ReturnType<typeof setInterval> | null = null;

// Must run inside a tap at least once, or the browser keeps sound blocked.
export function unlockAlarm() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
  } catch {
    // No Web Audio: the timer is still shown (and vibrates where it can).
  }
}

// iPhones mute web sounds when the ring/silent switch is off unless the page
// says it's playing media. Only claimed while ringing, since it can interrupt
// music.
function setAudioSession(type: "playback" | "auto") {
  const session = (navigator as { audioSession?: { type: string } })
    .audioSession;
  if (session) session.type = type;
}

function beep() {
  navigator.vibrate?.([200, 100, 200, 100, 200]);
  if (!ctx) return;
  if (ctx.state !== "running") {
    void ctx.resume().catch(() => {});
    return;
  }
  for (let i = 0; i < 3; i++) {
    const at = ctx.currentTime + i * 0.25;
    const tone = ctx.createOscillator();
    const volume = ctx.createGain();
    tone.type = "square";
    tone.frequency.value = 988;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.4, at + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
    tone.connect(volume).connect(ctx.destination);
    tone.start(at);
    tone.stop(at + 0.2);
  }
}

export function startAlarm() {
  if (beeping) return;
  setAudioSession("playback");
  beep();
  beeping = setInterval(beep, 1500);
}

export function stopAlarm() {
  if (!beeping) return;
  clearInterval(beeping);
  beeping = null;
  navigator.vibrate?.(0);
  setAudioSession("auto");
}
