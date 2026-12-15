---
name: Cooking Assistant
description: A masala-dabba cooking instrument. Brushed-steel neutrals, spice colours that each do one job, and timers drawn as katori cups.
colors:
  steel-0: "#fbfbfa"
  steel-50: "#f1f2f0"
  steel-100: "#e4e6e3"
  steel-200: "#cdd1cd"
  steel-400: "#8f9692"
  steel-600: "#59615d"
  ink: "#1c2220"
  turmeric-100: "#fcefc7"
  turmeric-400: "#f0b72f"
  turmeric-500: "#a06e00"
  turmeric-700: "#7a4f00"
  chilli-100: "#fbe2dc"
  chilli-600: "#b3301c"
  cardamom-100: "#e3eeda"
  cardamom-700: "#3f6b2e"
  cumin-700: "#6a4b33"
typography:
  step:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "clamp(1.75rem, 1.2rem + 2.4vw, 3.25rem)"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  display:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  subtitle:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "normal"
  body:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  label:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "normal"
rounded:
  inner: "8px"
  control: "10px"
  panel: "12px"
  pill: "999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "32px"
  space-7: "48px"
  space-8: "64px"
components:
  button-primary:
    backgroundColor: "{colors.turmeric-400}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-primary-hover:
    backgroundColor: "#e5a91b"
  button-primary-active:
    backgroundColor: "#d99d12"
  button-primary-lg:
    backgroundColor: "{colors.turmeric-400}"
    textColor: "{colors.ink}"
    typography: "{typography.subtitle}"
    rounded: "{rounded.control}"
    padding: "0 24px"
    height: "64px"
  button-secondary:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-secondary-hover:
    backgroundColor: "{colors.steel-100}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-ghost-hover:
    backgroundColor: "{colors.steel-100}"
  button-danger:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.chilli-600}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "48px"
  button-danger-hover:
    backgroundColor: "{colors.chilli-100}"
  button-done:
    backgroundColor: "{colors.chilli-600}"
    textColor: "{colors.steel-0}"
    rounded: "{rounded.control}"
    height: "48px"
  button-done-hover:
    backgroundColor: "#9a2815"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    size: "48px"
  icon-button-pressed:
    backgroundColor: "{colors.turmeric-100}"
    textColor: "{colors.turmeric-700}"
  input:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "48px"
  input-disabled:
    backgroundColor: "{colors.steel-100}"
  chip-neutral:
    backgroundColor: "{colors.steel-100}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
    height: "28px"
  chip-turmeric:
    backgroundColor: "{colors.turmeric-100}"
    textColor: "{colors.turmeric-700}"
    rounded: "{rounded.pill}"
  chip-chilli:
    backgroundColor: "{colors.chilli-100}"
    textColor: "{colors.chilli-600}"
    rounded: "{rounded.pill}"
  chip-cardamom:
    backgroundColor: "{colors.cardamom-100}"
    textColor: "{colors.cardamom-700}"
    rounded: "{rounded.pill}"
  banner-info:
    backgroundColor: "{colors.steel-100}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "12px 16px"
  banner-success:
    backgroundColor: "{colors.cardamom-100}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "12px 16px"
  banner-warning:
    backgroundColor: "{colors.turmeric-100}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "12px 16px"
  banner-danger:
    backgroundColor: "{colors.chilli-100}"
    textColor: "{colors.chilli-600}"
    rounded: "{rounded.panel}"
    padding: "12px 16px"
  tabs-list:
    backgroundColor: "{colors.steel-100}"
    rounded: "{rounded.control}"
    padding: "4px"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.steel-600}"
    rounded: "{rounded.inner}"
    padding: "0 16px"
    height: "48px"
  tab-selected:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.ink}"
  panel:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "16px"
  dialog:
    backgroundColor: "{colors.steel-0}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "24px"
    width: "520px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.steel-0}"
    rounded: "{rounded.panel}"
    padding: "8px 8px 8px 16px"
    height: "48px"
  stepper:
    backgroundColor: "{colors.steel-0}"
    rounded: "{rounded.control}"
    padding: "4px"
  rail-link:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "48px"
  rail-link-active:
    backgroundColor: "{colors.turmeric-100}"
    textColor: "{colors.ink}"
  tab-bar:
    backgroundColor: "{colors.steel-100}"
    textColor: "{colors.steel-600}"
    height: "64px"
  katori-sm:
    backgroundColor: "{colors.steel-0}"
    size: "96px"
  katori-md:
    backgroundColor: "{colors.steel-0}"
    size: "144px"
  katori-lg:
    backgroundColor: "{colors.steel-0}"
    size: "208px"
---

# Design System: Cooking Assistant

## Overview

**Creative North Star: "The Masala Dabba"**

The interface is a spice tin on a kitchen counter: a round steel box of small steel cups, where the spices are the only colour. Surfaces are cool, brushed-steel greys with graphite ink. Each spice colour appears only where it has a job, so a glance from across the kitchen tells the cook what is current, what is late, what is done and what is unsafe. It is a working instrument for wet hands and arm's-length reading, not a recipe blog: the current step and the running timers own the screen.

The system is operate-mode. Layouts and controls are standard and familiar; the world supplies only type, palette, density and one signature move. That signature is the katori: every timer is a round steel cup whose turmeric fill drains clockwise, turning chilli when it fires. The same cup appears on the cook screen, the home screen and the rail, so a timer looks the same wherever it shows.

Light theme only. Contrast wins over atmosphere: text is graphite on steel, controls carry a 1.5px graphite-steel border, and the focus ring is a thick amber outline that stays visible on every steel layer. Motion is brief and only describes state change.

**Key Characteristics:**
- Cool brushed-steel ground with steel-tinted panels and graphite ink; spices are the only chroma.
- Turmeric marks the one active or actionable thing; chilli is expiry, conflicts and destructive; cardamom is done; cumin is quiet labels.
- One sturdy humanist grotesk (Atkinson Hyperlegible Next) with tabular figures for every time, count and quantity.
- Touch targets of 48px minimum everywhere, 64px for the primary cooking controls.
- Flat and tonal: depth comes from stacking steel layers; shadows exist only on things that float.
- The katori timer cup is the signature and the only decorative form in the system.

## Colors

A cool steel neutral ladder carrying five spice accents, each with a light tint and a deep tone for text. Steel is the world; spice is information.

### Primary
- **Turmeric Gold** (#f0b72f, `turmeric-400`): The one active thing. Primary button fill, the current-step badge and step number, the leading timer's draining arc, the selected-tab underline, the active tab-bar marker, the toggle track when on, the stepper pressed state, and the accent colour of native controls.
- **Turmeric Dust** (#fcefc7, `turmeric-100`): Quiet turmeric ground: current prep job and current method step, active rail link, pressed icon buttons and filters, warning banners, the text-selection highlight, listening-mic pill.
- **Burnt Turmeric** (#7a4f00, `turmeric-700`): Turmeric as text, icon and border on light grounds: links, selected-state labels and borders, the unsaved-changes note, the caret.
- **Focus Amber** (#a06e00, `turmeric-500`): The focus ring only (`--focus`), chosen to hold 3:1 against every steel layer.

### Secondary
- **Dried Chilli** (#b3301c, `chilli-600`): Expiry, allergy and diet conflicts, errors, destructive actions. A fired timer's ring and time, the Done button, the expiry alert strip, error text, danger-button text and border, invalid field borders.
- **Chilli Blush** (#fbe2dc, `chilli-100`): The ground for chilli messages: danger banners, error rows, the fired timer's track, the expiry alert strip, danger hover.

### Tertiary
- **Cardamom Pod** (#3f6b2e, `cardamom-700`): Done, checked, saved. A checked checkbox fill, a completed stage in the top bar, ingredients the cook already has, success banner icon.
- **Cardamom Mist** (#e3eeda, `cardamom-100`): Ground for success banners and done chips.

### Neutral
- **Polished Steel** (#fbfbfa, `steel-0`): Cards, panels, inputs, dialogs, the timer cup face. The lightest layer.
- **Brushed Counter Grey** (#f1f2f0, `steel-50`): The app ground (`--bg`). Also the browser theme colour.
- **Rail Steel** (#e4e6e3, `steel-100`): The second layer: left rail, top bars, tab bar, the cook screen's bottom dock, tab lists, neutral chips, skeleton base, stepper buttons, hover fills.
- **Seam Grey** (#cdd1cd, `steel-200`): Hairlines and dividers (`--border`), pressed fills, hover on rail items, toggle track off.
- **Dull Tin** (#8f9692, `steel-400`): Non-text only: scrollbar thumb, paused timer arc, the dashed border of suggestion pills, the idle voice dot.
- **Graphite Steel** (#59615d, `steel-600`): Secondary text (`--text-2`), placeholder text, inactive tab labels and icons, and the 1.5px border of every form control (`--control-border`).
- **Graphite Ink** (#1c2220, `ink`): All primary text, icon strokes, and the toast background. Never pure black.
- **Cumin Brown** (#6a4b33, `cumin-700`): Quiet secondary labels where steel feels cold: the recipe source line, "who said it" labels in the voice log, the rail's timers heading, profile group headings, dt labels, the note that a recipe changed.

### Named Rules
**The One Turmeric Rule.** Turmeric marks the one active or actionable thing on a screen: the current step, the leading timer, the primary action, the selected item, the focus ring. If two things on a screen are turmeric-filled and neither is the current one, one of them is wrong.

**The Spice-Has-A-Job Rule.** Chilli means expiry, conflict or destructive. Cardamom means done. Cumin means quiet label. Never use a spice as decoration, and never use chilli for anything merely emphasised.

**The Steel-Is-Silent Rule.** Steel carries structure and secondary information. It never carries meaning on its own: state is always paired with an icon or word, not colour alone.

## Typography

**Display Font:** Atkinson Hyperlegible Next (with system-ui, sans-serif)
**Body Font:** Atkinson Hyperlegible Next (same family, weights 400, 500, 600, 700, self-hosted via fontsource)
**Label/Mono Font:** none; times and quantities use the same face with tabular figures

**Character:** One sturdy, open-shaped grotesk designed for legibility at distance, used for everything. Hierarchy comes from size and weight steps, not from a second family. No display serif.

### Hierarchy
- **Step** (600, `clamp(1.75rem, 1.2rem + 2.4vw, 3.25rem)`, 1.25, -0.01em): The current cooking step. Capped at 28ch so it reads from the stove. The only fluid size in the system.
- **Display** (700, 2.25rem, 1.2, -0.02em): Recipe detail title (1.75rem under 600px), the done card title, the larger "big text" in prep. Capped around 24-28ch.
- **Headline** (700, 1.75rem, 1.2, -0.02em): Page titles (`h1`), auth titles, large timer time in the biggest cup.
- **Title** (700, 1.375rem, 1.2, -0.01em): Section headings (`h2`), stepper value, medium cup time, expiry alert title.
- **Subtitle** (700, 1.125rem, 1.2): `h3`, list item titles, step text inside lists, large button label, the brand name.
- **Body** (400, 1rem, 1.5): Default text; buttons and field labels use weight 600. Reading blocks cap at 52-68ch.
- **Label** (600, 0.875rem, 1.2): Chips, hints, counts, tab labels, form errors, metadata. Never uppercase, never tracked out.

### Named Rules
**The One Family Rule.** One typeface for the whole product. Weight and size make hierarchy; a second family is a defect.

**The Tabular Rule.** Every time, quantity, count, step number and percentage uses tabular figures (`font-variant-numeric: tabular-nums`), so digits never jitter as they tick.

**The From-Across-The-Kitchen Rule.** The current step is the largest text on the cook screen by a clear margin and always reads at 2-3 metres. Nothing competes with it in size.

**The Fixed Ramp Rule.** Sizes are fixed rem steps (0.875 / 1 / 1.125 / 1.375 / 1.75 / 2.25). Only the cooking step is fluid.

## Layout

Two shells share one set of rules. Below 900px: a sticky 56px top bar (steel-100, hairline below) and a fixed 64px bottom tab bar of five equal items (each at least 56px tall, plus the device's bottom safe area). From 900px: the tab bar and top bar disappear and a sticky 264px left rail (steel-100, hairline on its right) carries the brand, five nav links, and, pushed to the bottom, a compact stack of mini timer cups. Main content pads 24px 16px on narrow, 32px 48px 64px on wide, and left-aligns to a per-page maximum (720, 760, 860, 1040 or 1080px) rather than centring.

The cook screen fills the viewport and has a top bar with a back arrow, a 20px recipe title, stage, servings and mic state. The body is capped at 1400px. From 768px, a sticky side panel holds ingredients and method beside the step and full timer cups. The panel grows from 288px to 340px at 900px and to 420px at 1200px. On narrower screens the side content moves into tabs. A compact strip near the top shows names and countdowns for running and paused timers. The sticky bottom dock holds Back, Repeat, Next and voice controls.

Spacing is a 4px-based scale (4 / 8 / 12 / 16 / 24 / 32 / 48 / 64). Sections of a page are separated by 24-32px gaps or a hairline plus 24px padding; list rows are separated by 1px hairlines with 8-16px vertical padding, not by cards. Page structure is left-aligned columns of text and lists, not grids of equal cards.

Control bars wrap below 480px. Cups shrink below 600px. The cook screen uses its side panel from 768px and the app shell switches at 900px. Planning pages use additional breakpoints at 640px, 700px, and 1100px. The cook side panel widens again at 1200px.

### Named Rules
**The Hands-Are-Wet Rule.** Every control is at least 48px in both dimensions; the primary cooking controls (Back, Repeat, Next, Start cooking, Finish, Done on large timers) are 64px. Pills and chips that are read-only may be smaller.

**The Registered Layout Rule.** The positions of the title, the one big thing and the dock do not change between preview, prep and cooking.

## Elevation & Depth

Flat and tonal. Depth is stacking: the page is Brushed Counter Grey, panels and inputs are Polished Steel on it, and bars and rails are Rail Steel with a 1px Seam Grey hairline. Panels have neither a border nor a shadow; list rows are separated by hairlines. Shadows appear only on elements that float above the page: dialogs and toasts.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 2px 6px rgb(28 34 32 / 0.08), 0 8px 24px rgb(28 34 32 / 0.08)`): Dialogs and toasts only.
- **Scrim** (`background: rgb(28 34 32 / 0.45)`): The dialog backdrop.
- **Selected underline** (`box-shadow: inset 0 -3px 0 turmeric-400`): The selected tab and the current stage in the cook top bar. An inset marker, not a drop shadow.

### Named Rules
**The Float-Only Rule.** A shadow means the element can move away from the page. Anything fixed to the page is flat.

**The Border-Or-Shadow Rule.** A surface uses a tonal step, a hairline, or a shadow. Never a border and a shadow together.

## Shapes

Soft but sturdy. Two radii carry the system: 12px for panels, banners, dialogs, toasts and the log (`--radius-panel`), 10px for every control, field, button, nav link and tab list (`--radius-control`). Full rounds (999px or 50%) are reserved for timer cups, chips, pills, toggle tracks, step-number discs and status dots. Smaller radii are used inside controls only: 8px for the stepper buttons and the tabs inside their list, 6px for the checkbox box, 4px for link focus corners and the tab-bar marker.

Form controls have a 1.5px border in Graphite Steel; hairlines are 1px Seam Grey. The focus ring is a 3px Focus Amber outline offset 3px (inputs use a 1px offset so the outline hugs the field). The only round geometry that is not a control is the katori, which is a measurement drawn as a cup: an outer rim, a draining ring and an inner mouth.

### Named Rules
**The Two-Radii Rule.** Panels are 12px, controls are 10px. A new surface picks one of the two; it does not invent a third.

## Components

### Buttons
Sturdy and tactile; a button looks pressed when it is pressed.
- **Shape:** 10px radius (`rounded.control`), 1.5px border, 48px tall at rest, 64px tall as the large size; 16px / 24px horizontal padding; weight 600; label 1rem, 1.125rem for large; 8px gap to an icon.
- **Primary:** Turmeric Gold fill, Graphite Ink text. One per view. Hover #e5a91b, pressed #d99d12 and a 1px downward nudge.
- **Secondary (default):** Polished Steel fill, Graphite Steel 1.5px border, ink text. Hover Rail Steel, pressed Seam Grey.
- **Ghost:** transparent, ink text; hover Rail Steel, pressed Seam Grey.
- **Danger:** Polished Steel fill with Dried Chilli text and border; hover Chilli Blush, pressed #f5cfc6.
- **Done (timer expiry):** solid Dried Chilli with white text, hover #9a2815, pressed #861f0e. The only solid chilli button.
- **Disabled:** 50% opacity and a not-allowed cursor. **Loading:** progress cursor and a spinner.
- **Icon button:** 48px or 64px square, transparent, 10px radius; pressed state (`aria-pressed`) is Turmeric Dust with a Burnt Turmeric border and icon. Icons are lucide, 1.75 stroke.

### Chips and Pills
- **Style:** Pill (999px), 28px tall, 2px 10px padding, label type, weight 600. Neutral (Rail Steel / ink), Turmeric (Dust / Burnt Turmeric), Chilli (Blush / Dried Chilli), Cardamom (Mist / Cardamom Pod).
- **State:** Chips are status, not controls. Interactive suggestion pills are 48px tall, transparent with a 1.5px dashed Dull Tin border; hover is Turmeric Dust with a Burnt Turmeric border. Removable tag pills are 44px tall Rail Steel with a 1px Seam Grey border and a round remove target.
- **Active badge:** The current-step badge is a 36px Turmeric Gold pill with ink text in subtitle size.

### Cards / Containers
- **Corner Style:** 12px.
- **Background:** Polished Steel on the steel ground.
- **Shadow Strategy:** None at rest; see Elevation. Floating containers (dialog) use Float.
- **Border:** None. Groups inside a page are separated by 1px Seam Grey hairlines, not wrapped in cards.
- **Internal Padding:** 16px for panels, 24px for dialogs and the done card, 12px 16px for banners.
- **Banners:** Info (Rail Steel, steel icon), Success (Cardamom Mist, cardamom icon), Warning (Turmeric Dust, turmeric icon), Danger (Chilli Blush, chilli icon and title). Food-safety warnings are danger banners, announced as alerts and never dismissible. The icon, not a coloured edge, carries the tone.

### Inputs / Fields
- **Style:** Polished Steel fill, 1.5px Graphite Steel border, 10px radius, 48px minimum height, 12px horizontal padding, 1rem text, steel-600 placeholder. Textareas are at least 96px tall with 12px padding and vertical resize.
- **Focus:** Border shifts to Burnt Turmeric and a 3px Focus Amber outline appears offset 1px. Hover darkens the border to ink.
- **Error / Disabled:** Invalid: Dried Chilli border plus a 0.875rem 600-weight chilli message below. Disabled: Rail Steel fill at 70% opacity.
- **Labels and hints:** Label 1rem weight 600 above; hint 0.875rem Graphite Steel below at most 62ch.
- **Checkbox:** 26px box with a 6px radius in a 48px target; checked fills Cardamom Pod with a white tick. **Toggle:** 56 x 32px pill in a 72 x 48px target; off is Seam Grey, on is Turmeric Gold with a Burnt Turmeric border and the thumb slides 24px.
- **Stepper.** The bordered servings group has a 10px radius and 48px Rail Steel buttons, or 64px at the large size. The value uses tabular numerals. Pressed buttons fill with Turmeric Gold.

### Navigation
- **Rail (wide):** 264px Rail Steel. Brand name at subtitle size weight 700. Nav links 48px tall, 10px radius, 12px padding, weight 600 with a lucide icon; hover Seam Grey; active link is Turmeric Dust with a Burnt Turmeric icon. Mini timer cups sit at the bottom under a Cumin Brown heading.
- **Tab bar (narrow):** 64px, five equal items with icon over 0.875rem weight 600 label in Graphite Steel; active item turns ink and gets a 40 x 4px Turmeric Gold marker hung from the top edge.
- **Tabs (in page):** A Rail Steel list of 48px tabs with 8px radius; the selected tab is Polished Steel with a 3px inset turmeric underline. A badge on a tab is a chilli pill.
- **Cook top bar:** Back arrow in a 48px target, title at subtitle size, stage line in tabular label type. Stages (Preview, Prep, Cooking) are label-weight text: past in Cardamom Pod, current in ink with a 3px turmeric underline, future in Graphite Steel. State pills (mic, voice) are 32px tall; "on" is Turmeric Dust with Burnt Turmeric text.

### Feedback and Overlays
- **Dialog:** Native dialog, 12px radius, Polished Steel, Float shadow, scrim at 45% ink, width up to 520px, 24px padding. Opens with a 200ms 8px rise. Used for the save-as-my-recipe review and destructive confirms; destructive titles are chilli.
- **Toast:** Ink bar, Polished Steel text, 12px radius, Float, at least 48px tall, bottom-centre above the tab bar (24px from the bottom on wide screens). Icon tints: success light cardamom, error light chilli, info Turmeric Gold.
- **Skeleton:** Rail Steel to Seam Grey sweep over 1.6s; static Rail Steel when motion is reduced. Used instead of spinners for page loads.
- **Empty state:** A 48px round Rail Steel disc with a steel icon, a subtitle-size title, secondary text, and one action.

### Katori Timer (Signature)
Each running timer is a round steel spice cup. A Polished Steel face with a 1.5px Graphite Steel rim holds a 14-unit ring: the track is Rail Steel and the fill is Turmeric Gold, draining clockwise from twelve o'clock as time passes (drawn as an SVG circle on a 100-unit viewBox, radius 38, with an inner Polished Steel "mouth" of radius 29). The remaining time sits in the centre in bold tabular figures; the timer's name sits below it, truncated, in label-to-body size.
- **Sizes:** small 96px (mini, in the rail and inline strips), medium 144px (112px under 600px), large 208px (160px under 600px). The soonest-finishing running timer and any fired timer render large; others medium. Time size is 1rem, 1.375rem and 1.75rem respectively, and drops to 78% for long durations.
- **Paused:** the fill becomes Dull Tin and a pause glyph replaces the time.
- **Fired:** the fill becomes Dried Chilli on a Chilli Blush track, the time turns chilli, the cup pulses (scale 1 to 1.05, 1.4s); with reduced motion there is no pulse. A solid chilli Done button of 80% cup width acknowledges it.
- **Missed:** a chilli label under the cup says the timer fired while the cook was away.
- **Controls:** pause/resume, add a minute and cancel as 48px icon buttons below a cup of size medium or large; the small cup has none.
- **Dock:** cups lay out in a wrapping row with 24px gaps. The mini strip is a 48px-tall row with a 36px ring, name, and tabular time; tapping it opens the timer.
- **Expiry strip:** a Chilli Blush bar sticks beneath the top bar with a 2px Dried Chilli bottom border; each fired timer is a row with a title-size chilli name and its own Done button.

## Do's and Don'ts

### Do:
- **Do** let turmeric mark exactly one active thing per screen: the current step, the leading timer, the primary action or the selected item (Turmeric Gold #f0b72f fills, Burnt Turmeric #7a4f00 for text).
- **Do** reserve chilli (#b3301c) for expiry, allergy and diet conflicts, errors and destructive actions, and always pair it with an icon or word.
- **Do** use Graphite Steel (#59615d) for secondary text and control borders, and Cumin Brown (#6a4b33) for quiet labels.
- **Do** set every time, quantity, count and step number in tabular figures.
- **Do** keep touch targets at 48px or more, and 64px for the primary cooking controls.
- **Do** use the same katori component for every timer, in the cook dock, on the home screen and in the rail.
- **Do** keep panels flat (Polished Steel #fbfbfa on Brushed Counter Grey #f1f2f0) and put a shadow only on floating dialogs and toasts.
- **Do** use two radii: 12px for panels, 10px for controls; full rounds only for cups, chips, pills and dots.
- **Do** use a thick amber focus ring (3px, #a06e00, 3px offset) on every interactive element, and respect `prefers-reduced-motion`.
- **Do** keep motion to state changes of 150-220ms with `cubic-bezier(0.22, 1, 0.36, 1)`; the only continuous motion is the timer drain, the fired-cup pulse, the thinking dot and loading indicators.
- **Do** write controls as the action they perform ("Start cooking", "Add to shopping list") and errors as what happened plus what to do.

### Don't:
- **Don't** put kicker or eyebrow labels above headings.
- **Don't** use gradient text, glassmorphism or backdrop blur.
- **Don't** mark a callout with a coloured left or side border; the icon and the ground colour carry the tone.
- **Don't** build page structure from grids of same-size icon + heading + text cards.
- **Don't** show hero metrics or oversized decorative numerals; the only big numbers are timer times and the current step.
- **Don't** use emoji or unicode glyphs as icons; use lucide at 1.75 stroke.
- **Don't** introduce a second typeface, a display serif, or a fluid type size other than the cooking step.
- **Don't** use a border and a shadow on the same surface, or a shadow on anything that is fixed to the page.
- **Don't** use a modal where inline works; dialogs are for the save-as-my-recipe review and destructive confirms.
- **Don't** hide, soften or make dismissible a food-safety warning.
- **Don't** use a spice colour as decoration, or turmeric for two competing things on one screen.
- **Don't** choreograph page loads or animate layout; no entrance animations beyond the dialog and toast rise.
