---
version: 1
slug: "web-src-app-tsx"
primary_target: "web/src/App.tsx"
related_targets: []
---

# Cooking Assistant web app

Scope: every screen of the Phase 1 web app (cook screen, timers, recipe book, builder, pantry, shopping, profile, auth). Visitor mode: Operate.

Audience: a home cook and family at a kitchen counter, phone/tablet/laptop equally, wet hands, glancing from the stove. Job: cook a recipe at their own pace by voice or touch, never miss a timer, see allergy warnings.

## Direction contract

THESIS: The cooking screen is a working instrument read from across the kitchen: the current step and the running timers own the screen. It refuses the category default of a recipe-blog page with a hero photo and a long scrolling article.

OWN-WORLD: Masala dabba. Brushed-steel neutrals (cool grey ground, steel-tinted panels, dark graphite ink) with spice colours doing jobs only: turmeric = the one active thing (current step, focused control, primary action); chilli = expiry, allergy/diet conflicts, destructive; cumin/clove brown = secondary text and quiet labels; cardamom green = done/checked. One sturdy workhorse grotesk with tabular figures for times and quantities; no display serif.

STORY: The cook opens a recipe, sees what it needs, checks ingredients and prep, says or taps start, and follows one large step at a time while timers count down around it; changes and saves are one tap away, warnings are never hidden.

FIRST VIEWPORT (cook screen): top bar with recipe title, stage (Preview / Prep / Cooking), servings stepper, mic state. Main column: "Step 3 of 6" and the step text at very large size, Back / Repeat / Next as a fixed bottom bar of 64px+ buttons. Timer dock: running timers as round katoris (progress rings) with name and mm:ss; the soonest is largest. Ingredients/prep as a side panel on wide screens, a tab on narrow.

FORM: Masala dabba world (impeccable's pick card, top of my grounded list), operate mode. seed:54a52132c77dc7de. Signature move: timers drawn as katoris in a dabba ring, each cup's turmeric fill draining as time passes, turning chilli on expiry. Raises kept from declined challengers: one reserved colour (turmeric) marks only the active step or leading timer (orienteering course purple); an aggressive but fixed type ramp so the step reads at 2-3 m (bitmap specimen's scale discipline); the layout stays registered across preview, prep and cooking so nothing jumps (botanical folio's fixed plates).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
