# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript (Vite) frontend served by a FastAPI backend on one origin, SQLite storage. Chosen in the build brief (`CLAUDE_BUILD_PROMPT.md`).

## Users

A home cook and their family, using the app on their own machine or home network. They cook mostly Indian home food (dal, jeera rice, pulao, kheer, curries) and some other cuisines. While cooking, the phone, tablet or laptop sits propped on the counter; hands are wet, floury or oily, so they talk to it or tap large controls. Outside cooking they plan: browse and save recipes, import them from links, dictate family recipes, check the pantry, and keep a shopping list. Each family member has their own private account and profile (allergies, intolerances, diet).

## Product Purpose

A hands-free cooking assistant that walks the cook through a recipe at their own pace by voice or touch: preview, ingredient check, prep, then one step at a time, with several named timers and spoken answers to questions about the dish. It keeps a private recipe book, adapts recipes to the cook's allergies and diet (checked in code, not only by the model), and lets them change a recipe mid-cook and save the result as their own. Success: the cook finishes a dish without touching the screen with dirty hands, never misses a timer, and is never served an ingredient they can't have without a warning.

## Positioning

The app, not the model, owns the cooking state: steps are read word for word from the recipe, timers have server-side deadlines that survive refreshes, and dietary checks run in code against the cook's profile. Readings pick up where the cook interrupted. It runs on the family's own machine with local or chosen providers.

## Operating Context

- Kitchen counter, varied light (bright daylight to evening warm light), screen at arm's length or further, often viewed at a glance from the stove.
- Phone, tablet and laptop matter equally for the cooking screen.
- Voice through the browser microphone, with typed and touch controls always available (microphone may be denied).
- Several timers at once (rice, dal, tadka); expiry must be noticed from across the room.

## Capabilities and Constraints

- Phase 1: accounts and private profiles, voice/touch cooking, visual timers, prep, resume, recipe book with import and dictation, pantry suggestions, shopping list, recipe search and grounded answers.
- Phase 2: public recipe browsing and attributed versions, private copies, cooking, feedback, and comment moderation.
- Providers are optional; a scripted development mode works with no credentials.
- English only.

## Brand Commitments

Name in use: "Cooking Assistant". No logo or visual assets exist yet.

## Evidence on Hand

No real photography, testimonials or brand assets. Recipe content comes from the user's own book and imports; demo recipes must be labeled as samples.

## Product Principles

1. The cook sets the pace; the app never moves on by itself.
2. Glanceable from across the kitchen: current step and timers win every layout.
3. Every voice action has a touch and typed equivalent.
4. Safety warnings are never hidden or softened.
5. Private by default: each account sees only its own data.

## Accessibility & Inclusion

WCAG 2.2 AA. Large touch targets for wet hands (min 48px, primary cooking controls larger). Works with the microphone denied.
