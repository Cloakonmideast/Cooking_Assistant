// The web API contract. The backend (src/cooking_web) implements exactly this.
// All REST calls are same-origin under /api, JSON, authenticated by an HttpOnly
// session cookie. Unsafe methods (POST/PUT/PATCH/DELETE) must send the header
// `X-Requested-With: cooking-web`. Errors come back as { detail: string } with
// a 4xx/5xx status (401 = not signed in, 404 = not found or not yours,
// 409 = conflict / stale revision, 422 = invalid input).

// ------------------------------------------------------------------ auth
export interface User {
  id: number;
  email: string;
  display_name: string;
  onboarded: boolean;
  community_moderator?: boolean;
}
// POST /api/auth/signup   {email, password, display_name?} -> User (sets cookie). Password >= 8 chars.
// POST /api/auth/signin   {email, password} -> User (sets cookie)
// POST /api/auth/signout  -> 204
// GET  /api/auth/me       -> User | 401

// ------------------------------------------------------------------ config
export interface ProviderInfo {
  name: string; // "gemini", "cloudflare", "deepgram", "pyttsx3", "scripted"
  available: boolean;
  runs: "local" | "cloud" | "scripted";
  sends: string; // plain-language: what this provider receives, e.g. "your microphone audio while listening"
}
export interface AppConfig {
  mode: "scripted" | "live";
  llm: ProviderInfo;
  stt: ProviderInfo;
  tts: ProviderInfo;
  import_media: boolean; // photos/PDF/video import possible (needs Gemini or Deepgram)
  cli_import_available: boolean; // the signed-in user may import local CLI data
}
// GET /api/config -> AppConfig (no auth needed)

// ------------------------------------------------------------------ profile
export interface Profile {
  allergies: string[];
  intolerances: string[]; // health conditions & intolerances: "lactose intolerance", "celiac disease", "diabetes"
  diets: string[]; // "vegetarian", "vegan", "eggetarian", "jain", ...
  dislikes: string[];
  preferences: string[]; // likes: "spicy food", "south indian"
  pantry: string[]; // pantry defaults: what they usually have
  usual_servings: number | null;
  display_name: string;
  onboarded: boolean;
  voice_consent: boolean; // agreed that mic audio goes to the speech provider
}
export type SetupField = Exclude<keyof Profile, "onboarded" | "voice_consent">;
export interface ProfileSetup {
  question: string;
  field: SetupField | null;
  pending_profile: Omit<Profile, "onboarded">;
  done: boolean;
  reply: string | null;
}
// GET /api/profile -> Profile
// PUT /api/profile Profile (without onboarded) -> Profile
// POST /api/profile/onboarding {voice_consent: boolean} -> Profile (sets onboarded=true)

export interface CliImportPreview {
  available: boolean;
  reason?: string; // why not available
  path?: string;
  recipes: { cli_id: number; title: string; servings: number; already_imported: boolean }[];
  preferences: { category: string; value: string }[];
}
// GET  /api/cli-import -> CliImportPreview
// POST /api/cli-import {recipe_ids: number[], include_preferences: boolean} -> {imported: number, skipped: number}

// ------------------------------------------------------------------ recipes (one schema everywhere)
export interface Ingredient {
  name: string;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  original: string | null;
}
export interface Step {
  instruction: string;
  timer_minutes: number | null;
}
export interface RecipeData {
  title: string;
  servings: number;
  ingredients: Ingredient[];
  prep: Step[];
  steps: Step[];
}
export type RecipeWriteData = Omit<RecipeData, "ingredients"> & { ingredients: Ingredient[] | string[] };
export type SourceKind = "typed" | "dictated" | "imported" | "generated" | "variant" | "cli_import" | "community";

export interface RecipeSummary {
  id: number;
  title: string;
  servings: number;
  ingredient_count: number;
  step_count: number;
  prep_count: number; // 0 for older recipes without prep
  favorite: boolean;
  source_kind: SourceKind;
  source_label: string; // "Imported from example.com", "Your version of Jeera Rice", "Dictated"
  updated_at: number; // epoch seconds
}
export interface RecipeDetail extends RecipeSummary {
  recipe: RecipeData;
  ingredient_lines: string[]; // human lines at recipe servings
  derived_prep: Step[]; // prep derived from ingredient notes when recipe.prep is empty
  notes: string;
  version: number;
  source_ref: { type: string; recipe_id?: number; version?: number; snapshot_id?: number; url?: string; post_id?: number } | null;
  warnings: string[]; // dietary conflicts against the signed-in user's profile
}
// GET    /api/recipes?q=&favorites=1 -> {recipes: RecipeSummary[]}
// GET    /api/recipes/:id -> RecipeDetail
// POST   /api/recipes {recipe: RecipeData, notes?} -> RecipeDetail          (typed recipe straight in)
// PUT    /api/recipes/:id {recipe: RecipeData, notes?} -> RecipeDetail      (new version; old versions kept)
// PATCH  /api/recipes/:id {favorite?, notes?} -> RecipeDetail
// DELETE /api/recipes/:id -> 204

export interface ImportPreview {
  preview_id: string;
  recipe: RecipeData;
  ingredient_lines: string[];
  how: string; // "the web page (its published recipe data)"
  warnings: string[]; // e.g. lines not word for word
  source: string; // url or file name
}
// POST /api/import/preview  {url} JSON, or multipart form with `file` -> ImportPreview
// POST /api/import/confirm  {preview_id, title?, servings?} -> RecipeDetail   (idempotent per preview_id)

// ------------------------------------------------------------------ drafts (recipe builder)
export interface Draft {
  id: number;
  title: string;
  servings: number | null;
  ingredients: Ingredient[];
  ingredient_lines: string[];
  prep: Step[];
  steps: Step[];
  rev: number;
  updated_at: number;
  pending_save: boolean; // "save it" was said; waiting for an explicit confirm
  last_reply: string | null; // last thing the assistant said about the draft
}
// GET    /api/drafts -> {drafts: Draft[]}       (open drafts, newest first)
// POST   /api/drafts {title?, servings?} -> Draft
// GET    /api/drafts/:id -> Draft
// PUT    /api/drafts/:id {title, servings, ingredients: string[] /*lines*/, prep: string[], steps: string[], rev} -> Draft (409 if rev is stale)
// POST   /api/drafts/:id/command {text} -> {draft: Draft, reply: string}   typed dictation command, e.g. "add two cloves of garlic"
// POST   /api/drafts/:id/save {confirm: true} -> RecipeDetail   (explicit; repeated calls return the same recipe)
// DELETE /api/drafts/:id -> 204   (discard)

// ------------------------------------------------------------------ cooks
export type Stage = "preview" | "prep" | "cooking" | "done";
export interface CookStep {
  number: number; // 1-based
  text: string; // as read aloud, including notes like "Use butter instead of ghee."
  timer_minutes: number | null;
  changed: boolean; // edited, or mentions a changed ingredient
}
export interface CookChange {
  kind: "swap" | "remove" | "add" | "amount" | "step" | "servings";
  summary: string; // "Butter instead of ghee"
  steps: number[]; // step numbers that use the changed ingredient
}
export interface CookState {
  id: number;
  rev: number; // increases on every change; send it back as expected_rev on touch navigation
  status: "active" | "finished" | "discarded";
  stage: Stage;
  title: string;
  source: { kind: "recipe" | "generated" | "community"; recipe_id?: number; version?: number; snapshot_id?: number; post_id?: number; label: string };
  servings: number;
  original_servings: number;
  ingredient_lines: string[]; // scaled to servings, as read aloud
  ingredients: Ingredient[]; // working copy at recipe servings
  ingredients_checked: number[]; // indexes ticked in the checklist
  prep: { text: string; timer_minutes: number | null; done: boolean }[];
  prep_derived: boolean; // prep came from ingredient notes (older recipe)
  prep_index: number; // current prep job while walking through prep, else -1
  step_index: number; // -1 before cooking
  steps: CookStep[];
  changes: CookChange[];
  modified: boolean; // working copy differs from the source
  warnings: string[]; // dietary conflicts of the working copy vs the profile (rechecked after every edit)
  awaiting: string | null; // the app's open question, e.g. "next_step", "start_timer", "prep_question"
  question: string | null; // the open question's text
  saved_recipe: { recipe_id: number; title: string } | null; // set after "Save as my recipe"
  updated_at: number;
}
export interface CookSummary {
  id: number;
  title: string;
  stage: Stage;
  step_index: number;
  total_steps: number;
  updated_at: number;
}
// POST /api/cooks {recipe_id} | {generate: {dish, servings?, constraints?, pantry?: string[]}} -> CookState
//      Opens it as the active cook (replacing the previous active one, which stays resumable).
// GET  /api/cooks -> {cooks: CookSummary[]}   (active and recent, newest first)
// GET  /api/cooks/active -> {cook: CookState | null}
// GET  /api/cooks/:id -> CookState
// POST /api/cooks/:id/open -> CookState          (make it the active cook again: resume)
// POST /api/cooks/:id/save {title?} -> {recipe_id: number, title: string, created: boolean}   Save as my recipe (idempotent)
// POST /api/cooks/:id/discard-changes -> CookState   (back to the source recipe; step and timers kept)
// POST /api/cooks/:id/finish -> CookState

// ------------------------------------------------------------------ timers
export interface Timer {
  id: number;
  name: string;
  cook_id: number | null;
  state: "running" | "paused" | "fired" | "cancelled";
  duration_s: number; // total length incl. extensions, for the progress ring
  deadline: number | null; // epoch ms when running
  remaining_s: number; // at server_now
  fired_at: number | null; // epoch ms
  missed: boolean; // fired while no device of this user was connected
  acknowledged: boolean;
}
// Timer actions go over the WebSocket (see ActionName) or REST:
// GET  /api/timers -> {server_now: number, timers: Timer[]}
// POST /api/timers {name, seconds, action_id} -> Timer
// POST /api/timers/:id/pause | /resume | /cancel   {action_id} -> Timer
// POST /api/timers/:id/extend {seconds, action_id} -> Timer
// POST /api/timers/ack {ids: number[]} -> 204

// ------------------------------------------------------------------ pantry
export interface PantryMatch {
  recipe_id: number;
  title: string;
  score: number; // 0..1 share of (non-staple) ingredients on hand
  have: string[];
  missing: string[]; // ingredient lines missing
  swaps: { missing: string; use: string; note: string }[]; // profile-safe suggestions, preferring what they have
  warnings: string[];
}
// POST /api/pantry/suggest {have: string[]} -> {matches: PantryMatch[]}
// Generating from the pantry: POST /api/cooks {generate: {dish, pantry: have}}

// ------------------------------------------------------------------ shopping
export interface ShoppingItem {
  id: number;
  text: string; // display line, e.g. "2 cups basmati rice"
  name: string;
  quantity: number | null;
  unit: string | null;
  checked: boolean;
  source: "manual" | "recipe";
  source_key: string | null; // "recipe:12" or "cook:5"
  source_title: string | null;
  servings: number | null;
  user_edited: boolean;
}
// GET    /api/shopping -> {items: ShoppingItem[], sources: {key: string, title: string, servings: number}[]}
// POST   /api/shopping/items {text} -> ShoppingItem
// POST   /api/shopping/from-recipe {recipe_id? , cook_id?, servings?, lines?: number[] /* ingredient indexes; default all */} -> {items: ShoppingItem[]}
// PATCH  /api/shopping/items/:id {checked?, text?} -> ShoppingItem
// DELETE /api/shopping/items/:id -> 204
// POST   /api/shopping/clear-checked -> 204
// POST   /api/shopping/sources/servings {key, servings} -> {items: ShoppingItem[]}   refresh recipe-derived quantities

// ------------------------------------------------------------------ search & grounded answers
export interface SearchHit {
  recipe_id: number;
  title: string;
  kind: "title" | "ingredients" | "prep" | "step" | "notes";
  number: number | null; // step / prep number for kind step/prep
  snippet: string;
}
// GET  /api/search?q= -> {results: SearchHit[]}
export interface Citation {
  post_id?: number | null;
  recipe_id: number | null; // null when citing the active cook's working copy only
  cook_id: number | null;
  title: string;
  kind: SearchHit["kind"];
  number: number | null;
  text: string;
}
export interface Answer {
  answer: string;
  grounded: boolean; // false = nothing relevant found; the answer says so
  citations: Citation[];
  used_working_copy: boolean;
}
// POST /api/ask {question, cook_id?} -> Answer

// ------------------------------------------------------------------ WebSocket /api/ws
// Same-origin, authenticated by the session cookie; closes with code 4401 when signed out.
export type ActionName =
  | "profile_setup_start" // {voice_consent}
  | "profile_setup_cancel"
  | "next_step" | "previous_step" | "repeat_step"
  | "start_cooking" | "next_prep" | "start_prep"
  | "read_recipe" // args {part: "ingredients" | "prep" | "steps" | "all"}
  | "resume_reading" // continue an interrupted reading
  | "start_step_timer"
  | "check_ingredient" // {index, done}
  | "check_prep" // {index, done}
  | "scale_servings" // {servings}
  | "edit_ingredient" // {index, quantity?, unit?, name?}   quantity as the recipe is written (original_servings)
  | "swap_ingredient" // {index, replacement, quantity?, unit?}   same
  | "remove_ingredient" // {index}
  | "add_ingredient" // {line}
  | "edit_step" // {number, text}
  | "timer_start" // {name, seconds}
  | "timer_pause" | "timer_resume" | "timer_cancel" // {id}
  | "timer_extend"; // {id, seconds}

export type KitchenScreen = "home" | "cook" | "builder" | "setup" | "other";
export type ClientMessage =
  | { type: "hello"; client_id: string; screen: KitchenScreen; cook_id?: number; draft_id?: number }
  | { type: "focus"; screen: KitchenScreen; cook_id?: number; draft_id?: number }
  | { type: "say"; text: string; action_id: string } // typed utterance, same path as voice
  | { type: "action"; name: ActionName; args?: Record<string, unknown>; action_id: string; expected_rev?: number }
  | { type: "voice_start"; sample_rate: 16000; chef?: true } // then send PCM16 LE mono frames
  | { type: "voice_stop" }
  | { type: "mute"; muted: boolean } // muted: no audio is sent to this device, text still is
  | { type: "interrupt"; heard_seq: number | null } // this device stopped playback; heard_seq = segment playing when stopped
  | { type: "ack_timers"; ids: number[] }
  | { type: "ping" };

export interface Segment {
  turn: number;
  seq: number; // increasing per connection-independent kitchen counter
  text: string;
  reading: { kind: "ingredients" | "prep" | "steps" | "recipe" | "step"; index: number } | null;
}
export type ServerMessage =
  | { type: "snapshot"; server_now: number; cook: CookState | null; draft: Draft | null; timers: Timer[] }
  | { type: "cook"; cook: CookState | null }
  | { type: "open_cook"; cook_id: number }
  | { type: "draft"; draft: Draft | null }
  | { type: "setup"; setup: ProfileSetup | null }
  | { type: "timers"; server_now: number; timers: Timer[] }
  | { type: "timer_fired"; server_now: number; timer: Timer } // live expiry: chime + show, once per timer id per device
  | { type: "transcript"; role: "user" | "assistant"; text: string; turn: number }
  | { type: "partial"; text: string } // live speech-to-text while the cook talks
  | { type: "chef_ready"; follow_up: boolean; seconds: number }
  | { type: "chef_command"; text: string; command?: string }
  | { type: "segment"; segment: Segment } // text about to be spoken (sent to every device)
  | { type: "playback_stop"; turn: number } // stop playing anything from this turn or older
  | { type: "turn_state"; state: "listening" | "thinking" | "speaking" }
  | { type: "voice_state"; listening: boolean; provider: string; error?: string }
  | { type: "reading"; pending: { kind: string; index: number; label: string } | null } // an interrupted reading that can be resumed
  | { type: "action_result"; action_id: string; ok: boolean; error?: string }
  | { type: "error"; message: string }
  | { type: "pong" };
// Audio: binary frames sent only to the device that spoke/tapped last (unless muted).
// Layout: bytes 0-3 turn (uint32 LE), 4-7 seq (uint32 LE), 8-11 sample rate (uint32 LE), rest PCM16 LE mono.
