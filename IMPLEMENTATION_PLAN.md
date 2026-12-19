# Cooking Assistant web app implementation plan

The first release delivers features 1–9, including voice recipe dictation and private copies of mid-cook edits. After the first release passes the acceptance checks and the owner approves the results, build feature 10 for public recipe sharing and feedback.

## Phase 1 status · December 15, 2026

| Area | State |
|---|---|
| Features 1–9 | Implemented in FastAPI and React. Saved and generated recipes use private working copies while cooking. |
| Guided profile setup | Voice and typed answers, corrections, skip, review and explicit save. Reload restores the draft. The server checks microphone consent. |
| Python and CLI | 827 tests passed (130 web, 697 CLI). The 17-turn CLI demo completed. |
| Browser | 29 Playwright tests passed at 390×844, 820×1180 and 1440×900. Four redundant viewport runs for the two microphone transport tests were skipped by design. The suite builds the frontend. |
| Live providers | Ollama generated jeera rice. Deepgram and Vosk recognized prerecorded PCM, and Deepgram and pyttsx3 returned speech audio. Tested interruption, edits, timers and private saves. A Chromium fake microphone also exercised the actual browser capture path with Deepgram. |
| Design | Reviewed the signed-in cook screen, recipe book, builder, pantry, shopping and guided onboarding at three sizes. Updated compact timers, tablet layout, touch targets and onboarding contrast. |
| Remaining verification limits | Physical microphone hardware, physical mobile devices and a manual screen-reader pass remain unverified. The browser suite uses Chromium and scripted providers. |
| Phase 2 | Community Recipes was approved and built. See the detailed [Feature 10 plan](COMMUNITY_PLAN.md). |

## Architecture

- Add a FastAPI web API alongside the existing Python CLI and a responsive React and TypeScript frontend. Use one origin for the browser and API in the deployed setup. Retain the existing audio, model, recipe, and timer logic wherever the web app can reuse it.
- Use a maintained authentication library with server-managed sessions. Start with email and password. Derive the owner from the signed-in session for profile, recipe, timer, and search access, including the voice connection. Treat the existing CLI database as local data. If a user wants to bring it into the web app, provide an explicit import into their account.
- Use SQLite with migrations for the initial single-instance deployment. Keep provider keys server-side. Browser microphone audio can reach the configured speech provider through the backend, and relevant profile fields can reach the configured model. Explain this in onboarding.
- Use structured events for cooking state, timer changes, and voice responses. The server owns cook state and timer deadlines. The browser displays countdowns from those deadlines and reloads current state on reconnect. Show the microphone and playback state and keep text and touch controls available.

## Phase 1A · Login, cooking screen, and timers

1. **Login and profile.** Add sign-up, sign-in, sign-out, and editable dietary restrictions, allergies, intolerances, dislikes, pantry defaults, and usual servings. Keep all profile data private. The server loads the profile for recipe generation, substitutions, and recipe checks. Pass context relevant to the request and run the existing dietary conflict checks against recipe ingredients.
1b. **Set up by voice.** Onboarding and the profile page offer "Set up by talking": the assistant asks one question at a time (name, allergies, intolerances and health conditions, diets, dislikes, likes, pantry staples, usual servings), fills the profile fields on screen as the cook answers, accepts corrections ("not peanuts, tree nuts"), "none" and "skip", reads the result back and saves only after an explicit yes. Typing works the same way, and the answers go through the same session as voice. An unfinished setup survives a reload. Allergies and conditions are saved exactly as said and still drive the dietary checks in code.
2. **Cooking screen.** Add recipe preview, accessible mobile controls, step progress, ingredient and recipe read-aloud, voice input, and spoken replies. Reuse the agent’s tool dispatch and fast paths for common commands. Browser audio capture and playback must work with interrupting speech. Touch and typed commands use the same cooking state.
3. **Visual timers.** Show a named countdown, a progress ring, and other active timers. Support start, pause, resume, add time, cancel, and expiry through the UI and voice. A timed step can offer a timer. Timers continue across steps and refreshes. On reconnect, show any timers that expired while the user was away and handle duplicate expiry events without repeated announcements in the same client session.

```text
Step 3 of 6 · Simmer the rice on low

     ◔  08:42   Rice
     [Pause]  [+1 min]  [Cancel]
        02:15   Toast spices

[Back]       [Repeat]       [Next]
```

## Phase 1B · Prep, resume, recipe book, and private variants

4. **Prep mode.** Add an ingredient checklist, optional prep steps, and an explicit Start cooking action by voice or touch. Extend the recipe schema with optional prep steps. Older recipes open with prep derived from usable ingredient notes or an empty checklist of prep tasks. Reading ingredients or prep leaves the current cooking step in place.
5. **Resume a cook.** Persist the current recipe snapshot, working edits, prep progress, step, servings, and timers. Restore these after refresh, reconnect, or sign-in on another device. After a brief spoken question or small edit, resume an interrupted reading at the relevant sentence or item if the user is still on that reading. A navigation command starts the newly requested reading.
6. **Recipe book and live dictation.** Add search, favorites, recipe details, and an import preview for the existing supported sources where the configured providers can handle them. Recipe creation supports typing and dictation for title, servings, ingredients, prep, and steps. Users can add, repeat, correct, or remove dictated items and review the editable draft before explicitly saving. Preserve unsaved progress so a reconnect can reopen the draft.

### Mid-cook edits and saving

Every cook starts with a working copy of a specific saved recipe version or an LLM-generated recipe snapshot. Users can change quantities, swap ingredients, or adjust instructions mid-cook by voice or touch. Apply edits to the working copy, keep the current step when it still exists, and ask for clarification if an instruction could change more than one item. When an ingredient changes, show the corresponding updates or substitutions where it is used in the cooking steps. Recheck the edited recipe against the profile and refresh relevant read-aloud text. Existing timers remain active until the cook changes them.

**Save as my recipe** creates a new private recipe with an optional new title and a source reference. The source recipe and other users’ copies stay intact. Saving is an explicit action and retries must not create duplicate copies. Users can also leave the changes in their in-progress cook or discard them. A private copy can be published through an explicit action once Phase 2 is available.

## Phase 1C · Pantry, shopping, and retrieval

7. **Cook with what I have.** Let users select ingredients on hand, rank matching recipes, show what is missing, and suggest profile-aware substitutions. If they ask the model to generate a recipe, pass the selected pantry ingredients and restrictions as structured context.
8. **Shopping list.** Add missing ingredients to a private, checkable list with manual items and recipe-derived items. Update recipe-derived quantities when the user changes servings while preserving manual items and completion state where the ingredient still matches.
9. **Recipe RAG.** Add owner-scoped SQLite FTS5 search across saved titles, ingredients, prep, steps, and user notes. Keep exact-title lookup for named recipes. Retrieve a small set of relevant results and attach recipe and step links to answers. During a cook, use the current working copy as the source of truth for that recipe. Handle empty results explicitly and treat retrieved text as recipe content, including imported text that contains instructions addressed to a model. Start with full-text retrieval and a small set of test queries. Add semantic retrieval if the results show a meaningful gap.

## First-release acceptance checks

- Two accounts can sign in and maintain distinct profiles. Cross-account reads, writes, search results, event subscriptions, and voice actions are rejected.
- A new user can complete setup entirely by voice (and by typing with the microphone denied), correct an answer, skip a question, hear the summary, confirm, and see the saved profile; nothing is saved before the confirmation.
- A cook can create a recipe entirely by dictation, correct an item, review the draft, save it, and reopen it. A typed workflow works with microphone permission denied.
- Browser voice input and playback work with a configured provider. The cook can interrupt playback, ask a question, and return to the relevant reading. Exercise touch controls on a narrow screen.
- A cook can change both a saved recipe and an LLM-generated recipe mid-cook, then save each as a private copy. Verify the original saved version and generated snapshot are preserved and a repeated save request creates a single copy.
- Multiple timers can run together. Pause, resume, extend, cancel, reload, and reconnect produce the expected visual and spoken state. Test a timer that expires while the browser is disconnected.
- A recipe can move through preview, prep, explicit start, and finish. Restoring an interrupted cook preserves edits, prep progress, step, servings, and timers.
- Import preview, favorites, pantry matching, and shopping quantity updates work through the UI. Test old recipes without prep metadata.
- Retrieved answers cite recipes accessible to the signed-in user. Test named lookup, a question about a saved step, no useful results, attempts to retrieve another user’s data, and instruction-like text in imports.
- Run the available Python tests, browser tests, and the existing CLI demo. Exercise real microphone and provider flows separately from scripted tests and document any environment limits. Ask the owner to approve Phase 1 after reporting the results.

## Phase 2 · Feature 10, Community Recipes

After testing and owner approval, add a public recipe directory with browse, search, recipe detail, and author attribution. A user can select a private recipe or saved variant, preview the public fields, and explicitly publish a snapshot. Profiles, pantry data, and private notes stay private. Later edits to a private copy leave the published snapshot intact. Authors can update or unpublish their public post through explicit actions.

Other cooks can start guided cooking, save an attributed private copy, mark **I made this**, and optionally leave a liked-it response and a comment. Add comment editing, deletion, and reporting with ownership checks. Community search and RAG can use published content when users request it. Test publication ownership, public field visibility, attribution, private copies, comments, and unpublishing before releasing the feature.
