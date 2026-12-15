# Feature 10 · Community Recipes

The owner approved this phase on December 15, 2026. Add a public recipe directory to the existing web app and verify the full Phase 1 and Phase 2 flows together.

## 1. Store published snapshots

- Add a numbered SQLite migration for public posts, immutable public revisions, public recipe search, community feedback, comments and reports. A post has a stable URL. Each explicit update creates a revision so cooks already in progress keep the recipe they opened.
- Publish from an owned recipe in the private book, including a saved mid-cook variant. Show an exact public preview with recipe title, servings, ingredients, prep, instructions, public display name, optional tags, photo and attribution. Store the snapshot independently of the private book. Exclude private notes, profile, pantry, cooking state, email, import location and internal recipe references from public responses.
- Allow the author to update or unpublish through explicit owner-checked requests. Detect a private recipe edit that happened after the preview. Hide unpublished material from browsing, direct public reads, photos and retrieval. Retain the snapshot required by cooks that had already started and retain other cooks’ previously saved private copies.

## 2. Browse, cook and save

- Add a Community page and shareable detail pages that visitors can browse before signing in. Search public recipe text and filter on author-supplied tags. Keep pagination bounded even for broad searches.
- Require sign-in for actions that create or modify data. **Cook this** opens the published revision in the existing cooking screen, preserving dietary warnings, prep, voice and touch, visual timers, resume and private working edits. **Save a copy** creates an attributed private recipe with one copy per account and public revision. Preserve attribution when the cook saves an edited version.
- Add a Community search scope to **Ask**. Reuse the grounded recipe answer flow and link to public recipe sections. Only current published revisions are searchable. Comments are excluded from model context.

## 3. Feedback and reporting

- Allow one **I made this** and one **Liked it** response per signed-in account and post. Responses can be undone. Show counts without exposing who reacted.
- Show plain-text comments with authors’ public display names. Comment authors can edit and delete their own contributions. Signed-in readers can submit a report with a reason. An explicitly configured moderator account can dismiss reports or hide the reported comment.

## 4. Verify and hand off

- Cover clean install and upgrade, author-only publishing, anonymous reads, snapshot isolation, private copy and cook persistence after updates and unpublishing, dietary warnings, owner checks, idempotency, response counts, comment moderation, photo visibility and Community search boundaries.
- Add browser coverage for publishing from the private book, a signed-out reader browsing and then signing in, cooking and timers, private copies, feedback, reporting and unpublishing. Run the complete Python suite, CLI demo, frontend type check and build, and Playwright across the existing phone, tablet and desktop projects. Record actual test results and any verification limits in the work log.

## Implementation notes

- The server stores resized JPEG photos in the public revision after decoding the uploaded file. Only the current published photo is available at the public endpoint. The author can preview an unpublished photo through the signed-in publishing screen.
- The SQLite migration adds the community revision ID to cook records. A cook pins that revision for resume and discard. Private copies and saved variants carry the public post, author and revision as their source.
- The directory and public recipe links are served on the app’s existing origin. Set `COMMUNITY_MODERATOR_USER_ID` after identifying the existing account that should review reports. Select **Search Community Recipes** in Ask, or ask the cooking assistant to search community recipes by voice or typed text.

## Verification results

The full regression run passed 833 Python tests and 32 Playwright tests across phone, tablet and desktop. Four duplicate viewport runs for microphone transport were skipped. The CLI demo completed 17 turns. The frontend type check, production build, new database migration, Phase 1 upgrade, and repeated migration all passed. Browser tests used scripted providers. See [WORKLOG.md](WORKLOG.md) for the verification details.
