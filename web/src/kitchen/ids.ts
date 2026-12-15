// Stable ids: one client id per device (survives reloads), one action id per request.

const CLIENT_ID_KEY = "cooking.clientId";
let memoryClientId: string | null = null;

/** RFC 4122 v4 uuid. `crypto.randomUUID` only exists in secure contexts, so fall back. */
export function uuid(): string {
  const c: Crypto | undefined = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex
    .slice(8, 10)
    .join("")}-${hex.slice(10, 16).join("")}`;
}

/** The id of this browser profile, stored in localStorage (in memory if storage is blocked). */
export function clientId(): string {
  if (memoryClientId) return memoryClientId;
  try {
    const stored = localStorage.getItem(CLIENT_ID_KEY);
    if (stored) {
      memoryClientId = stored;
      return stored;
    }
    const fresh = uuid();
    localStorage.setItem(CLIENT_ID_KEY, fresh);
    memoryClientId = fresh;
    return fresh;
  } catch {
    memoryClientId = memoryClientId ?? uuid();
    return memoryClientId;
  }
}

/** A fresh id for one `say` / `action` request. */
export function newActionId(): string {
  return uuid();
}
