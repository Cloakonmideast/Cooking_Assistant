# kitchen: realtime layer (WebSocket, store, voice, timers)

Everything the cook screen, builder and timer UI need from `/api/ws`. Import from `../kitchen`.
Depends only on React and `src/api/types.ts`.

```ts
import { useKitchen, useKitchenActions, useKitchenFocus, useVoice, useNow,
         remainingMs, formatClock, shallowEqual } from "../kitchen";
```

## Lifecycle

- The socket connects the first time any `useKitchen*` hook mounts (one socket per tab, shared by all pages).
- Sign-in done: call `useKitchenActions().connect()` (clears `signedOut`). Sign-out: call `.reset()` (closes the socket, drops all state, mic, queue).
- Server close code 4401 (or `/api/auth/me` answering 401 while the socket can't connect) sets `signedOut: true` and stops reconnecting. Watch `useKitchen(s => s.signedOut)` and send the user to `/signin`.
- `pagehide` closes the socket and the mic; a back/forward-cache restore reconnects.
- Reconnects use 0.5 s to 8 s backoff with jitter, and re-send `hello` (with the current focus). A reconnect while the mic is on turns the mic off and sets `voiceError`.
- While disconnected, `say`, `action` and `ack_timers` are queued (up to 50, dropped after 60 s). Mic frames, voice start/stop, interrupt, ping, mute and focus are dropped (they are re-sent or irrelevant after reconnecting).

## Reading state: `useKitchen(selector, isEqual?)`

`selector` gets the whole `KitchenState`. Select one field, or several with `shallowEqual`:

```ts
const cook = useKitchen(s => s.cook);                         // CookState | null (rev-guarded)
const { status, ready } = useKitchen(s => ({ status: s.status, ready: s.ready }), shallowEqual);
```

| field | meaning |
|---|---|
| `status` | `"connecting" \| "open" \| "reconnecting" \| "offline"` |
| `ready` | a snapshot has arrived on this connection |
| `signedOut` | server rejected the session (4401) |
| `cook`, `draft` | latest `CookState` / `Draft`. An update with a lower `rev` for the same id is ignored |
| `timers` | `Timer[]` (full list as last sent) |
| `serverOffsetMs` | smoothed `server_now - Date.now()`; pass to `remainingMs` |
| `firedQueue` | `{ timer, missed, noticedAt }[]` timers that finished and want a "Done" tap |
| `transcript` | last 50 lines `{ id, role, text, turn }`, oldest first (`id` = React key) |
| `partial` | live speech-to-text while the cook talks (`""` otherwise) |
| `lastSegment` | text most recently sent for speaking (for a live region) |
| `turnState` | `"idle" \| "listening" \| "thinking" \| "speaking"` |
| `voiceState` | last server `voice_state` (`{ listening, provider, error }`) or null |
| `mic` | this device's mic: `"off" \| "starting" \| "on"` |
| `voiceError` | plain-language reason voice isn't working, or null |
| `reading` | interrupted reading that `resume_reading` can continue |
| `lastError` | `{ id, message, at }` from a server `error` message or a failed `say` |
| `muted` | assistant voice off on this device (persisted) |
| `playing` | assistant audio is audible right now |
| `audioBlocked` | audio arrived but the browser needs a tap first (show "Tap to hear", call `useVoice().unlock()`) |

Other hooks: `useKitchenFocus(screen, {cookId?, draftId?})` (declare the screen while mounted), `useTimerRemaining(timer, intervalMs = 250)`, `useNow(intervalMs = 1000)`.

## Actions: `useKitchenActions()` (stable object, never re-renders)

| call | does |
|---|---|
| `say(text)` | typed utterance; returns its `action_id`. Interrupts assistant speech on this device first |
| `action(name, args?, { expectedRev?, interrupt? })` | `Promise<{ ok, error?, timedOut? }>`. Resolves on the matching `action_result`; after 15 s resolves `{ ok: false, timedOut: true }`. Never rejects. Pass `expectedRev: cook.rev` for navigation taps |
| `focus(screen, { cookId?, draftId? })` | prefer the `useKitchenFocus` hook |
| `ackTimers(ids)` / `dismissFired(id)` | "Done" on fired timers (optimistic; queued offline) |
| `interrupt()` | stop the assistant's voice now, send `interrupt` with the audible `heard_seq` |
| `setMuted(bool)` | mute/unmute assistant voice on this device (sends `mute`) |
| `clearError()`, `clearVoiceError()` | dismiss `lastError` / `voiceError` |
| `connect()`, `disconnect()`, `reset()` | see Lifecycle |

An unmatched failed `action_result` (a `say`, or an action that already timed out) lands in `lastError`.

## Timers

```tsx
const timers = useKitchen(s => s.timers);
const offset = useKitchen(s => s.serverOffsetMs);
const now = useNow(250);
remainingMs(timer, offset, now);        // ms left (running: deadline - server time; paused: remaining_s; else 0)
remainingFraction(timer, offset, now);  // 0..1 for the katori fill
formatClock(ms);                        // "4:05", "1:02:03" (rounds up, so it reads 0:01 until done)
clockLabel(ms);                         // "4 minutes 5 seconds" for aria-label
```

Announcements, once per timer per tab session (ids kept in `sessionStorage`):
- `timer_fired` live: chime (two-tone WebAudio, needs a prior tap/key press to unlock) and an entry in `firedQueue` with `missed: false`.
- Fired and unacknowledged when a `snapshot` / `timers` list arrives (finished while away, or after a reload): entry with `missed: true`, no chime.
- Render `firedQueue` as the "Done" cards; the button calls `dismissFired(id)`. An ack from another device removes the entry. Extending a fired timer makes the next fire a new event.

## Voice: `useVoice()`

```ts
const v = useVoice();
v.startListening()   // call from a click: unlocks audio, asks for the mic, sends voice_start. Resolves true if listening
v.stopListening()    // voice_stop + releases the mic (browser recording indicator goes off)
v.toggleListening(), v.listening, v.mic, v.error, v.supported
v.muted, v.toggleMute(), v.setMuted(b)   // assistant voice on/off; the mic is unaffected
v.playing, v.interrupt(), v.audioBlocked, v.unlock()
```

`error` strings are ready to show, e.g. "Microphone permission was denied. You can still type or tap." `supported` is false on an insecure (non-https, non-localhost) page.

Barge-in: while the assistant is audible and the mic is on, an energy detector (3x the running noise floor and above -38 dBFS, for >= 250 ms of speech) calls `interrupt()`. Typing (`say`) or tapping (`action`) while it speaks does the same. Server `playback_stop` silences that turn locally.

## Audio and mic internals (if you need them)

- `PcmPlayer` / `getPlayer()`: gapless scheduling on one AudioContext, `isPlaying`, `currentSeq()`, `stop()`, `stopTurn(turn)`. Chunks of turns <= the last stopped turn are dropped. `unlockAudio()` unlocks the context (also done automatically on the first pointer/key event on the page).
- Mic: `getUserMedia` (echo cancellation, noise suppression, auto gain, mono) -> AudioWorklet -> 16 kHz mono Int16, 20 ms frames of 640 bytes -> `socket.sendBinary`.
- `KitchenSocket` (`getKitchen().socket`): `on("status" | "open" | "message" | "audio" | "unauthorized", fn)`, `onMessage("timer_fired", fn)`, `send`, `sendBinary`. Pages should normally use the hooks instead.

## Worklet loading (Vite)

`workletUrl.ts` does `import url from "./pcm-worklet.ts?worker&url"`. Vite bundles `pcm-worklet.ts` (and the `pcm.ts` it imports) into its own hashed JS file under `assets/` and returns its URL, in dev (served as a module) and in `vite build` (a ~1.2 kB IIFE). `audioWorklet.addModule(url)` loads it. It needs no extra Vite config. Do not switch to `new URL("./pcm-worklet.ts", import.meta.url)`: production would ship the untranspiled `.ts`.

## Not covered

No tests are included because vitest was not in `package.json` when this was written. The pure pieces (`pcm.ts`, `vad.ts`, `clock.ts`, `model.ts`, `parseAudioFrame`, `backoffDelay`) are written to be unit-testable without a DOM.
