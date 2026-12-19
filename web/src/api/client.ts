import type {
  Answer,
  AppConfig,
  CliImportPreview,
  CookState,
  CookSummary,
  Draft,
  ImportPreview,
  Profile,
  RecipeDetail,
  RecipeSummary,
  RecipeWriteData,
  SearchHit,
  ShoppingItem,
  Timer,
  User,
  PantryMatch,
} from "./types";

export const UNREACHABLE_MESSAGE = "Can't reach the server. Is it running?";

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
  /** True when the request never got a real answer (server down, proxy error). */
  get unreachable(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

/** A short random id for idempotent timer/draft actions. */
export function newActionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
/** Called when any non-auth request comes back 401 (session ended). */
export function onUnauthorized(fn: UnauthorizedListener): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  let url = `/api${path}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === "" || v === false) continue;
      params.set(k, v === true ? "1" : String(v));
    }
    const s = params.toString();
    if (s) url += `?${s}`;
  }
  return url;
}

async function readDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (!text) return "";
  try {
    const data = JSON.parse(text) as { detail?: unknown };
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail)) {
      // FastAPI validation errors: [{loc, msg}]
      const first = data.detail[0] as { msg?: string } | undefined;
      if (first?.msg) return first.msg;
    }
  } catch {
    /* not JSON */
  }
  return "";
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = (opts.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (!SAFE_METHODS.has(method)) headers["X-Requested-With"] = "cooking-web";

  let body: BodyInit | undefined;
  if (opts.form) {
    body = opts.form; // the browser sets the multipart boundary
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      headers,
      body,
      credentials: "same-origin",
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, UNREACHABLE_MESSAGE);
  }

  if (!res.ok) {
    let detail = await readDetail(res);
    if (!detail) {
      detail =
        res.status === 502 || res.status === 503 || res.status === 504
          ? UNREACHABLE_MESSAGE
          : `The server answered with an error (${res.status}).`;
    }
    if (res.status === 401 && !path.startsWith("/auth/")) {
      unauthorizedListeners.forEach((fn) => fn());
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** Low-level wrapper, for routes not covered by a typed function below. */
export const api = {
  get: <T>(path: string, query?: RequestOptions["query"], signal?: AbortSignal) =>
    request<T>(path, { query, signal }),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
    request<T>(path, { method: "POST", body: body ?? {}, signal }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  del: <T = void>(path: string) => request<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: "POST", form }),
};

// ------------------------------------------------------------------ auth
export const fetchMe = () => api.get<User>("/auth/me");
export const signInRequest = (email: string, password: string) =>
  api.post<User>("/auth/signin", { email, password });
export const signUpRequest = (email: string, password: string, display_name?: string) =>
  api.post<User>("/auth/signup", display_name ? { email, password, display_name } : { email, password });
export const signOutRequest = () => api.post<void>("/auth/signout");

// ------------------------------------------------------------------ config
export const getConfig = (signal?: AbortSignal) => api.get<AppConfig>("/config", undefined, signal);

// ------------------------------------------------------------------ profile
/** What PUT /api/profile accepts: a Profile without `onboarded`. */
export type ProfileInput = Omit<Profile, "onboarded">;
export const getProfile = () => api.get<Profile>("/profile");
export const putProfile = (profile: ProfileInput) => api.put<Profile>("/profile", profile);
export const completeOnboarding = (voice_consent: boolean) =>
  api.post<Profile>("/profile/onboarding", { voice_consent });

export const getCliImport = () => api.get<CliImportPreview>("/cli-import");
export const postCliImport = (recipe_ids: number[], include_preferences: boolean) =>
  api.post<{ imported: number; skipped: number }>("/cli-import", { recipe_ids, include_preferences });

// ------------------------------------------------------------------ recipes
export const listRecipes = (params: { q?: string; favorites?: boolean } = {}, signal?: AbortSignal) =>
  api.get<{ recipes: RecipeSummary[] }>("/recipes", { q: params.q, favorites: params.favorites }, signal);
export const getRecipe = (id: number) => api.get<RecipeDetail>(`/recipes/${id}`);
export const createRecipe = (recipe: RecipeWriteData, notes?: string) =>
  api.post<RecipeDetail>("/recipes", notes === undefined ? { recipe } : { recipe, notes });
export const updateRecipe = (id: number, recipe: RecipeWriteData, notes?: string) =>
  api.put<RecipeDetail>(`/recipes/${id}`, notes === undefined ? { recipe } : { recipe, notes });
export const patchRecipe = (id: number, patch: { favorite?: boolean; notes?: string }) =>
  api.patch<RecipeDetail>(`/recipes/${id}`, patch);
export const deleteRecipe = (id: number) => api.del(`/recipes/${id}`);

// ------------------------------------------------------------------ import
export const importPreviewUrl = (url: string) => api.post<ImportPreview>("/import/preview", { url });
export const importPreviewFile = (file: File) => {
  const form = new FormData();
  form.append("file", file);
  return api.upload<ImportPreview>("/import/preview", form);
};
export const importConfirm = (preview_id: string, edits: { title?: string; servings?: number } = {}) =>
  api.post<RecipeDetail>("/import/confirm", { preview_id, ...edits });

// ------------------------------------------------------------------ drafts
export const listDrafts = () => api.get<{ drafts: Draft[] }>("/drafts");
export const createDraft = (init: { title?: string; servings?: number } = {}) =>
  api.post<Draft>("/drafts", init);
export const getDraft = (id: number) => api.get<Draft>(`/drafts/${id}`);
export interface DraftInput {
  title: string;
  servings: number | null;
  ingredients: string[];
  prep: string[];
  steps: string[];
  rev: number;
}
export const putDraft = (id: number, draft: DraftInput) => api.put<Draft>(`/drafts/${id}`, draft);
export const draftCommand = (id: number, text: string) =>
  api.post<{ draft: Draft; reply: string }>(`/drafts/${id}/command`, { text });
export const saveDraft = (id: number) => api.post<RecipeDetail>(`/drafts/${id}/save`, { confirm: true });
export const deleteDraft = (id: number) => api.del(`/drafts/${id}`);

// ------------------------------------------------------------------ cooks
export interface GenerateRequest {
  dish: string;
  servings?: number;
  constraints?: string;
  pantry?: string[];
}
export const createCook = (
  source: { recipe_id: number } | { generate: GenerateRequest },
  signal?: AbortSignal,
) => api.post<CookState>("/cooks", source, signal);
export const listCooks = () => api.get<{ cooks: CookSummary[] }>("/cooks");
export const getActiveCook = () => api.get<{ cook: CookState | null }>("/cooks/active");
export const getCook = (id: number) => api.get<CookState>(`/cooks/${id}`);
export const openCook = (id: number) => api.post<CookState>(`/cooks/${id}/open`);
export const saveCook = (id: number, title?: string) =>
  api.post<{ recipe_id: number; title: string; created: boolean }>(
    `/cooks/${id}/save`,
    title ? { title } : {},
  );
export const discardCookChanges = (id: number) => api.post<CookState>(`/cooks/${id}/discard-changes`);

// ------------------------------------------------------------------ timers
export const listTimers = () => api.get<{ server_now: number; timers: Timer[] }>("/timers");
export const createTimer = (name: string, seconds: number, action_id = newActionId()) =>
  api.post<Timer>("/timers", { name, seconds, action_id });
export const pauseTimer = (id: number, action_id = newActionId()) =>
  api.post<Timer>(`/timers/${id}/pause`, { action_id });
export const resumeTimer = (id: number, action_id = newActionId()) =>
  api.post<Timer>(`/timers/${id}/resume`, { action_id });
export const cancelTimer = (id: number, action_id = newActionId()) =>
  api.post<Timer>(`/timers/${id}/cancel`, { action_id });
export const extendTimer = (id: number, seconds: number, action_id = newActionId()) =>
  api.post<Timer>(`/timers/${id}/extend`, { seconds, action_id });
export const ackTimers = (ids: number[]) => api.post<void>("/timers/ack", { ids });

// ------------------------------------------------------------------ pantry
export const suggestFromPantry = (have: string[]) =>
  api.post<{ matches: PantryMatch[] }>("/pantry/suggest", { have });

// ------------------------------------------------------------------ shopping
export interface ShoppingList {
  items: ShoppingItem[];
  sources: { key: string; title: string; servings: number }[];
}
export const getShopping = () => api.get<ShoppingList>("/shopping");
export const addShoppingItem = (text: string) => api.post<ShoppingItem>("/shopping/items", { text });
export const addShoppingFromRecipe = (src: {
  recipe_id?: number;
  cook_id?: number;
  servings?: number;
  lines?: number[];
}) => api.post<{ items: ShoppingItem[] }>("/shopping/from-recipe", src);
export const patchShoppingItem = (id: number, patch: { checked?: boolean; text?: string }) =>
  api.patch<ShoppingItem>(`/shopping/items/${id}`, patch);
export const deleteShoppingItem = (id: number) => api.del(`/shopping/items/${id}`);
export const clearCheckedShopping = () => api.post<void>("/shopping/clear-checked");
export const setShoppingSourceServings = (key: string, servings: number) =>
  api.post<{ items: ShoppingItem[] }>("/shopping/sources/servings", { key, servings });

// ------------------------------------------------------------------ search and answers
export const searchRecipes = (q: string, signal?: AbortSignal) =>
  api.get<{ results: SearchHit[] }>("/search", { q }, signal);
export const askQuestion = (question: string, cook_id?: number, community = false) =>
  api.post<Answer>("/ask", { question, cook_id, community });
