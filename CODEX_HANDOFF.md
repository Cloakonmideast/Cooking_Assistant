# Codex handoff: finish Phase 1 of the Cooking Assistant web app

Paste everything below the line into Codex. It is self-contained.

---

You are taking over an almost-finished build in the repo at `C:\vsc\vsc\python` (branch `local-model`). The task is to **finish Phase 1 of the Cooking Assistant web app**: verify it end to end, fix what's broken, add **profile setup by voice**, and write the Phase 1 report. Then **stop and ask the owner to approve Phase 2**. Do not start Phase 2 (Community Recipes) without that approval.

## Read first, in this order
1. `CLAUDE_BUILD_PROMPT.md`: the requirements (Phase 1 = features 1–9 plus recipe editing).
2. `IMPLEMENTATION_PLAN.md`: the plan, its **Status** table and the acceptance checks. Item **1b (Set up by voice)** is new.
3. `README.md`, section **"## Web app"**: install, run, environment variables, migrations, architecture, smoke test.
4. `web/src/api/types.ts`: the full REST and WebSocket contract. Keep the backend and frontend in step with it.
5. `PRODUCT.md`, `DESIGN.md`, `.impeccable/surfaces/web-src-app-tsx.md`: the design direction (the "masala dabba" spice-tin world).
6. `WORKLOG.md`: newest first. Add your own entries in the same style.

## Hard rules (the owner's standing instructions)
- **Windows 11 and Python 3.11 only.** Use the venv `.venv` (`.venv\Scripts\python.exe`). Node 24 and npm 11 are installed.
- **Log every change in `WORKLOG.md`** (newest first, dated): what, why, and how it was checked.
- **No commits or pushes unless the owner asks.** If asked, **never add a `Co-Authored-By` or any AI attribution trailer** to commits or PRs.
- **Never delete the Hugging Face `livekit/turn-detector` model.** It belongs to another project.
- **Don't change CLI behaviour.** `src/cooking_agent/` has only additive hooks for the web app (`Recipe.prep`, `ToolBox.supports_prep` / `prep_instruction` / `_fold_prep`, `CookingAgent._match`, new `Awaiting` values). Keep `pytest tests` (697) and `cooking-agent demo` passing.
- **Web tests go in `tests_web/`** (versioned). `tests/` and `docs/` are gitignored, local only.
- Provider keys stay server-side in `.env`.
- Keep `docs/superpowers/plans/2026-11-15-local-model.md` in step if anything in it changes.
- Testing: when you can, run a separate tester or reviewer pass (a second agent or a fresh session) that only reports. It doesn't fix. You write the tests and the fixes.

## What exists (verified)
**Backend: `src/cooking_web/`** (FastAPI)
- **Modules:**
  - `app.py`: `create_app`, the CSRF and Origin checks, security headers, `/api/config`, the dev route `/api/dev/voice-script` (scripted mode only), serving the SPA, and the `cooking-web serve|migrate` CLI.
  - `auth.py`: pwdlib Argon2 passwords, an HttpOnly `ca_session` cookie with the token hash stored, sign-in throttling.
  - `profiles.py`: `WebPreferences`, the adapter for the CLI's preference interface.
  - `recipes.py` (versions, FTS indexing), `imports.py` (SSRF-guarded fetch, CLI import), `drafts.py`, `cooks.py` (cooks and timers REST), `pantry.py`, `shopping.py`, `rag.py` (FTS5 plus grounded answers), `ws.py` (`/api/ws`, cookie auth, close code 4401/4403).
  - `migrations/0001_initial.sql`, run by the numbered-SQL runner in `db.py`.
- **`kitchen/`: one live runtime per account, shared by all of that account's devices.**
  - `runtime.py`: `Kitchen` and `KitchenRegistry`. Covers cooks, the working copy, save-as-my-recipe (idempotent `save_key`), discard, drafts, timer actions, the action log (idempotent `action_id`), `expected_rev` guarding navigation, voice STT tasks and broadcasting.
  - `agent.py`: `WebAgent(CookingAgent)`. TTS per segment with (turn, seq)-tagged audio, `Reading` segments, resuming an interrupted reading ("Back to the ingredients: …") or dropping it on navigation, and touch actions as turns.
  - `toolbox.py`: `WebToolBox(ToolBox)`. Adds read_recipe, prep, start_cooking, save_recipe, search_my_recipes, the touch edit tools and the draft tools, plus the web follow-up questions.
  - `session.py`: `WebCookingSession` (prep stage, checklist, touch edits, `to_state`/`from_state`) and `WebDraft`.
  - `commands.py`: instant web commands and dictation phrases.
  - `timers.py`: `PersistentTimers`. Wall-clock deadlines are stored in the DB; the change to fired is atomic, and a timer that finishes while nobody is connected is marked missed.
- **Providers (`providers.py`):**
  - `WEB_MODE=scripted` (the default) needs no keys. It uses a rule-based `ScriptedLLM`. `ScriptedVoiceSTT` hears each burst of mic sound as the next phrase queued with `POST /api/dev/voice-script`. TTS is a quiet tone.
  - `WEB_MODE=live` reuses `cooking_agent.config`. On this machine that is Ollama `qwen3:8b` plus Deepgram, with Vosk and pyttsx3 as the fallback. The live STT instance is shared and preloaded at startup.

**Frontend: `web/`** (Vite, React 19, TypeScript, CSS Modules, lucide-react, Atkinson Hyperlegible Next)
- `src/api/` holds the client and types. `src/kitchen/` is the realtime store: the socket with reconnect, mic AudioWorklet at 16 kHz PCM16, PCM player, VAD, chime, and the hooks `useKitchen` / `useKitchenActions` / `useKitchenFocus` / `useVoice`.
- `src/components/ui/` is the UI kit. `TimerCup` / `TimerDock` / `MiniTimers` are the katori timer cups. `components/cook/*` and `components/book/*` hold the page parts.
- Pages: SignIn/SignUp, Onboarding, Home, Profile, Cook, Recipes, RecipeDetail, Import, Builder, Pantry, Shopping, Ask.
- `KitchenTimers.tsx` feeds the shell's timer strip. `AuthProvider` connects and resets the kitchen.

**Checks that pass now**
- `.venv\Scripts\python.exe -m pytest tests_web tests -q`: 814 passed (117 web, 697 CLI).
- `cooking-agent demo` runs to completion.
- `cd web; npx tsc --noEmit; npm run build` passes.
- `impeccable detect` finds nothing in `web/src`, and nothing on the live `/signin` page at 390×844.

## What's left

### 1. End-to-end verification against the real server (not done)
- **Start the app:** `pip install -r requirements-web.txt; pip install -e .`, then `cd web; npm install; npm run build`.
- **Run it:** `$env:WEB_DB="$env:TEMP\e2e.db"; $env:WEB_MODE="scripted"; cooking-web serve --port 8765`.
- **Drive the browser** at 390×844, 820×1180 and 1440×900, through every acceptance check in `IMPLEMENTATION_PLAN.md`:
  - sign up, onboarding, profile
  - recipe book: add, search, favorite, detail, edit (new version), delete, import preview from a text/markdown file
  - cook: preview, ingredient checklist, read aloud (the step does not move), prep, explicit start (a bare "next" in preview must not start), next/back/repeat, a double tap that doesn't skip
  - edits by touch and typed text: swap, remove, amount, add, edit step. The current step is kept and affected steps are marked. A dietary warning appears when adding an allergen. Timers keep running.
  - save as my recipe: one copy however often it's pressed, and the original is unchanged. Discard changes. Repeat with a generated recipe.
  - timers: several at once; pause, resume, extend, cancel; expiry while connected is shown and heard once across two tabs; one that expires while every tab is closed shows as missed on reopen; deadlines survive a reload.
  - resume after a reload; two tabs on one account stay in sync; a second account sees nothing.
  - interrupted reading: carry on after a quick question or an edit; drop it on navigation.
  - builder dictation by typing: "add two cloves of garlic", "change that to one", "read the ingredients back", "remove the last step", "save it" then confirm. The draft survives a reload, and saving twice makes one recipe.
  - pantry: ranked matches, missing items, allergy-aware swaps.
  - shopping: from a recipe, manual items, checking, servings change refreshes quantities but keeps edits and checked state.
  - Ask: cites the recipe and step; with no evidence it says so; it never cites another account's recipes.
  - adversarial: 401 without a cookie, 403 without the `X-Requested-With: cooking-web` header, the WS from another Origin closes with 4403, other accounts' ids return 404, XSS-like titles render as text, rapid taps, WS reconnect (no duplicate timers or announcements).
  - The console has no errors.
- **Voice in scripted mode:** Chromium with `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`, plus queued phrases via `/api/dev/voice-script`. Or use a Python `websockets` client sending 16 kHz PCM16 binary frames after `{"type":"voice_start","sample_rate":16000}`; see `tests_web/test_kitchen_app.py::_pcm`.
- **Automate what you can:** add Playwright browser tests (for example `web/e2e/` with `@playwright/test`) for the main flows so they're versionable.

### 2. Live providers (not done)
- `cooking-web serve --mode live`. Run a real cook with real models: generate "jeera rice", read the ingredients, interrupt with a question, make an edit, set a timer, save as my recipe.
- Use the real microphone on `localhost`. Run with Deepgram, then with Vosk/pyttsx3: unset `DEEPGRAM_API_KEY` or set `STT_PROVIDER=vosk`/`TTS_PROVIDER=pyttsx3`; see `cooking_agent/config.py`.
- Measure time to first audio.
- Record what worked and the environment limits in the report. Microphone access on other devices needs HTTPS.

### 3. Known fixes
- **Voice swap loses the amount.** "use butter instead of ghee" makes the line "butter, instead of ghee" with no quantity. That is the CLI's `substitute_ingredient` behaviour. Carry the original quantity and unit over when none is said, in `WebToolBox`, without changing the CLI unless its tests agree.
- **Recipe edit form parses ingredient lines in the browser** (`web/src/components/book/ingredients.ts`). Let `PUT /api/recipes/:id` (and `POST`) also accept ingredient lines and parse them on the server with `cooking_agent.recipe.parse_ingredient_line`, so there is one parser. Update `types.ts` and the form.
- **Transcript `turn` for user lines is one behind.** `Kitchen.on_text` reads `agent._turn_counter` before `on_final` increments it. Cosmetic.
- **Sign-out closes open sockets only at the 60 s re-check** (`ws.py` `RECHECK_S`). Close them right away: track connections per session-token hash and close with 4401 from `/api/auth/signout`.
- **The per-socket outbox in `ws.py` is unbounded.** Bound it, and drop audio frames for a client that falls behind.
- **Deepgram TTS opens a stream for every segment** (`kitchen/agent.py` `_play`). Measure in live mode. If it's slow, keep one TTS stream per turn and keep the per-segment seq tagging.
- **The last step's button is "Finish"** and calls `finishCook`. Check it is consistent with `next_step` past the end (stage `done`) and with the done card.
- **The tablet gets the phone layout.** Below 900px the cook screen uses tabs, so 820×1180 portrait gets that layout. Judge it on a real tablet size; consider the side panel from about 768px.
- **`TimerCup`:** the paused glyph overlaps the time on the `md` cup at phone width (`web/src/components/TimerCup.module.css`).
- **Untested UI paths:**
  - cook: the swap, remove, add and edit-step dialogs; discard; finish; "Tap to hear"
  - builder: 409 reload
  - import: 413 and 502 messages; CLI import from the profile page (`CLI_IMPORT_OWNER`, first account)
  - the `AuthProvider` connect/reset lifecycle
  - keyboard and screen-reader passes
- **`DESIGN.md` and `.impeccable/design.json`** were written by an agent that was stopped before reporting. Check every token against `web/src/styles/tokens.css` and the components. Fix the file or the code where they disagree.
- **No `WORKLOG.md` entry covers the web build itself** beyond the handover note. Add a full entry when you finish (what was built, the design decisions below, and the test numbers).

**Design decisions to keep** (record them in WORKLOG)
- `cooking_web` is a separate package.
- Migrations are plain numbered SQL, because of FTS5.
- Learned habits are not applied on the web; the profile is only what the cook entered.
- CLI import is limited to `CLI_IMPORT_OWNER`, or the first account.
- Audio is synthesised per segment with (turn, seq) tags.
- Silent touch actions (timers, checkboxes, edits) don't interrupt speech.
- `expected_rev` guards navigation taps.
- The save idempotency key is `cook:{id}:edit:{edit_rev}`.
- Touch amount edits are "as the recipe is written" (`original_servings`).

### 4. New feature: set up the profile by voice (plan item 1b)
The cook must be able to do the whole first-run setup, and later updates, **by talking**. Typing must work the same way when the mic is denied.

- **Entry points:** Onboarding gets "Set up by talking" next to the form. Show it after the microphone and provider explanation and the voice consent. Profile gets "Update by talking".
- **Flow:**
  - The assistant asks one question at a time, as text on screen and in speech: name, then allergies, intolerances and health conditions, diets, dislikes, likes, pantry staples, usual servings.
  - Each answer fills the visible profile fields live.
  - Commands it must understand:
    - corrections: "not peanuts, tree nuts" or "remove mushrooms"
    - "none" and "skip"
    - "go back"
    - "what did I say?"
    - "repeat"
  - At the end it reads the summary back and asks "Shall I save this?". It saves (profile PUT plus onboarding complete) **only after an explicit yes**.
  - Allergies and conditions are stored exactly as said and still drive the dietary checks in code.
- **Reuse:**
  - The CLI's first-run setup path: `CookingAgent.begin_setup`, `session.setup_pending`, `match_command(..., setup_open=...)`, `stated_diets`, the `remember_preference` / `forget_preference` tools.
  - `WebPreferences.remember` (already maps categories onto profile fields). `WebPreferences.needs_setup` is currently hard-wired to `False`, so it needs a web setup state.
  - The kitchen WebSocket, which already accepts signed-in users who haven't finished onboarding: add a focus screen `"setup"`.
- **Server:**
  - A setup state in the kitchen (the pending answers and the current question) that survives a reload. Use a new migration `0002_setup.sql`, or a JSON column on `profiles`.
  - A new WS message, for example `{type:"setup", setup:{question, field, pending_profile, done}}`, added to `types.ts`.
  - Tools for setting, adding and removing profile values against the *pending* profile.
  - Scripted rules in `ScriptedLLM` for setup answers, so it can be tested without keys. In live mode the model extracts the values, and the code validates them: known diets, non-empty strings, servings between 1 and 50.
- **Frontend:** reuse `ProfileFields` and highlight the field being asked (turmeric = the active item). The mic toggle, live partial transcript, question text and "Type instead" all work. Show the current question and the pending answers after a reload.
- **Tests in `tests_web/`:**
  - setup entirely by scripted voice
  - setup entirely by typing
  - a correction
  - a skip
  - nothing is saved before the yes
  - a reload mid-setup resumes
  - another account can't see or drive it
  - after setup, a generated recipe respects the new allergy
- Update the README and the onboarding copy.

### 5. Design finish
Using the impeccable skill (see Plugins):
- Run `critique` / `audit` / `polish` on the signed-in pages (Cook, Recipes, Builder, Shopping, Pantry, Onboarding with voice setup) at 390, 820 and 1440.
- Run `detect` against the running app.
- Keep the masala-dabba direction:
  - steel neutrals
  - turmeric marks only the active item
  - chilli for expiry and warnings, cardamom for done, cumin for secondary text
  - touch targets 48px, and 64px for cooking controls
  - WCAG 2.2 AA
  - no gradients, glassmorphism, emoji, card grids or hero banners

### 6. Finish
- Run everything again:
  - `pytest tests_web tests -q`
  - `cooking-agent demo`
  - `cd web; npx tsc --noEmit; npm run build`
  - the browser tests
- Update `README.md` (voice setup, any new environment variables or migrations), `WORKLOG.md`, and the Status table in `IMPLEMENTATION_PLAN.md`.
- **Report to the owner:**
  - what works and how to start it
  - real test numbers
  - what was exercised only with scripted providers and what with real ones
  - known limits
- Then **stop and ask for approval of Phase 2.** Don't commit unless asked.

## Plugins and tools that make this faster (use what your Codex setup has)
- **Playwright MCP**, for driving the browser in item 1 and screenshots in item 5. Add it to `~/.codex/config.toml`:
  ```toml
  [mcp_servers.playwright]
  command = "npx"
  args = ["@playwright/mcp@latest"]
  ```
  For fake-microphone runs, write a `@playwright/test` script that launches Chromium with the media-stream flags above.
- **Impeccable design skill**, for item 5. It's already installed for Claude at `C:\Users\naman\.claude\skills\impeccable`. Its launcher is self-contained, so Codex can run it directly:
  - `C:\Users\naman\.claude\skills\impeccable\scripts\impeccable.cmd detect --json web\src`
  - `... detect http://127.0.0.1:8765/<page> --viewport 390x844`
  - Read `reference\critique.md`, `audit.md`, `polish.md` and `craft-floor.md` in that folder for the procedures. If your Codex install has it as a skill under `.agents/skills/impeccable`, use that.
- **Chrome DevTools MCP** (`npx chrome-devtools-mcp@latest`), optional, for console errors, network and WebSocket frames, and performance traces while checking the voice and timer flows.
- **Context7 MCP** (`npx -y @upstash/context7-mcp`), optional, for current FastAPI, Starlette, React 19, React Router 7 and Vite 8 documentation.
- **Parallel agents or sub-tasks**, if your setup supports them. Run independent work in parallel: frontend polish, backend fixes, and the voice-setup backend versus its UI. Use one separate tester pass that only reports.

## Contacts between the pieces
- **Changing the contract:** edit `web/src/api/types.ts` first, then the backend route or WS handler, then `web/src/api/client.ts` and `web/src/kitchen/*`.
- **Every voice, typed and touch action** ends in `WebToolBox.dispatch`. After any state change call `Kitchen.changed()`, which saves the cook and broadcasts it.
- **Opening another cook** updates the session object in place (`Kitchen._set_session`). Never replace `kitchen.session`, because the CLI's tools hold a reference to it.
- **Tests:** `tests_web/test_kitchen_app.py` shows how to drive the full app (TestClient plus WebSocket, with a timeout wrapper and a muted socket so replies aren't paced in real time).
