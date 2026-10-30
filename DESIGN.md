---
name: Placement
description: "Next Move: a graduate-show identity for applications, career evidence and connections."
colors:
  background: "#EAE7DC"
  foreground: "#22251f"
  card: "#fffefa"
  cool-card: "#dce7f3"
  card-foreground: "#22251f"
  primary: "#22251f"
  primary-foreground: "#f4f2ec"
  muted: "#eae8df"
  muted-foreground: "#64665b"
  border: "#d5d5c9"
  ring: "#576b18"
  quiet: "#64665b"
  line: "#deded3"
  ink: "#22251f"
  lime: "#d5f45b"
  lilac: "#dcd4ee"
  orange: "#ea815c"
  landing-quiet: "#62665a"
  primary-hover: "#414738"
  light-hover: "#e2ff75"
  subtle-border: "#b7bbad"
  field-border: "#b9bdb0"
  stage-default: "#e8eadf"
  stage-default-text: "#52574a"
  stage-applied: "#e1e9d7"
  stage-applied-text: "#425530"
  stage-assessment: "#f4dec0"
  stage-assessment-text: "#6e4518"
  stage-interview: "#e2d8f0"
  stage-interview-text: "#57416f"
  stage-offer: "#e1efae"
  stage-offer-text: "#405011"
  stage-rejected: "#f3dcd3"
  stage-rejected-text: "#8e402c"
typography:
  display:
    fontFamily: '"Anton", sans-serif'
    fontSize: "clamp(72px, 7.15vw, 96px)"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.025em"
  headline:
    fontFamily: '"Anton", sans-serif'
    fontSize: "clamp(40px, 4.4vw, 68px)"
    fontWeight: 400
    lineHeight: 1.04
    letterSpacing: "-0.015em"
  feature-headline:
    fontFamily: '"Anton", sans-serif'
    fontSize: "43px"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.015em"
  metric:
    fontFamily: '"Anton", sans-serif'
    fontSize: "36px"
    fontWeight: 400
    lineHeight: 1.25
  title:
    fontFamily: '"Manrope Variable", "Segoe UI", sans-serif'
    fontSize: "21px"
    fontWeight: 750
    lineHeight: 1.35
    letterSpacing: "-0.03em"
  body:
    fontFamily: '"Manrope Variable", "Segoe UI", sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: '"Manrope Variable", "Segoe UI", sans-serif'
    fontSize: "12px"
    fontWeight: 650
    lineHeight: 1.6
  command-input:
    fontFamily: '"Manrope Variable", "Segoe UI", sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  foundation: ".875rem"
  square: "0"
  badge: "3px"
  compact: "4px"
  action: "5px"
  field: "6px"
  result: "8px"
  record: "12px"
  panel: "14px"
spacing:
  "8": "8px"
  "12": "12px"
  "16": "16px"
  "18": "18px"
  "22": "22px"
  "24": "24px"
  "26": "26px"
  "32": "32px"
  "38": "38px"
  "44": "44px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.background}"
    typography: "{typography.label}"
    rounded: "{rounded.action}"
    padding: "11px 17px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-light:
    backgroundColor: "{colors.lime}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.action}"
    padding: "11px 17px"
  button-light-hover:
    backgroundColor: "{colors.light-hover}"
  button-subtle:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.action}"
    padding: "11px 17px"
  search-field:
    backgroundColor: "transparent"
    rounded: "{rounded.square}"
    padding: "0 8px"
  navigation-current:
    textColor: "{colors.ink}"
    rounded: "{rounded.square}"
  stage-badge:
    backgroundColor: "{colors.stage-default}"
    textColor: "{colors.stage-default-text}"
    rounded: "{rounded.badge}"
    padding: "4px 8px"
  application-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.record}"
  command-bar:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.background}"
    rounded: "{rounded.panel}"
    padding: "19px 23px 16px"
  context-panel:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.background}"
    rounded: "{rounded.panel}"
    padding: "26px"
  next-step-panel:
    backgroundColor: "{colors.lilac}"
    rounded: "{rounded.panel}"
    padding: "25px"
---

# Design System: Placement

## Overview

**Creative North Star: "Next Move — the graduate show"**

Placement pairs ambitious, condensed display type with the practical detail of a working placement board. Warm paper, dark ink, electric lime and pale lilac form an identity built from solid printed surfaces, crisp rules, directional arrows and generous open space. Manrope carries the records and controls; Anton gives the student's next action a confident public voice.

The landing page uses an asymmetrical campaign composition and square-edged evidence panels. Dashboards use a horizontal masthead, underline navigation, a dark assistant, ruled counts and softly rounded working records. These are expressions of one world, with density and shape responding to their different tasks.

This replaces the earlier cream/forest/serif/leaf documentation and rejected blue career-desk direction under the user's explicit replacement authorization. Source evidence: `src/app/globals.css`, `src/app/landing.module.css`, `src/app/layout.tsx`, `src/components/brand.tsx`, `src/components/dashboard-shell.tsx`, and the role views, shared records and command bar in `src/components/dashboard/`. `PRODUCT.md` supplies durable product truth; `docs/superpowers/specs/2026-10-20-next-move-redesign.md` records the chosen direction.

**Evidence boundary:** this is a source-derived system record. The implementation has reported passes for all 316 tests, lint and production build; these are not visual verification. Browser security policy blocked preview observation, no valid fresh screenshots exist, and rendered visual QA and finish approval remain pending. Reviewer disposition: **recapture**. The sidecar specimens are extracted representations, not captured or browser-verified output.

**Key Characteristics:**

- Paper, ink, lime and lilac in solid fields with crisp dividers.
- Anton display headings and numerals paired with Manrope working text.
- Horizontal desktop navigation and an open, ruled dashboard canvas.
- Directional arrow branding, outlined icons and visible status labels.
- Flat surfaces, local control motion and reviewable assistant results.

## Colors

The frontmatter records actual root variables and a limited set of recurring component literals. Descriptive catalogue keys such as `stage-assessment` are documentation names, not newly implemented CSS variables. The sidecar extends this catalogue without inventing tonal ramps.

### Primary

Ink supplies principal text, primary actions and dark assistant/profile panels. Paper supplies text on ink. Lime marks actions within dark panels, selected application-stage filters, the arrow mark and the landing working preview. The root focus ring is an olive tone selected for the paper canvas; dark surfaces switch to lime outlines.

### Secondary

Lilac supports next-action and connection panels, avatars and selected company identity marks. It is a solid contextual surface, not a tint applied to every record.

### Tertiary

Orange is a restrained accent declared in the root and landing palette; its observed landing use is text selection. It is not the default action color. Global selection uses lime.

### Neutral

Paper is the page ground; the slightly lighter card surface carries board and candidate records. Muted, quiet, border and line retain their distinct text, surface and divider roles. Landing secondary text uses its own `landing-quiet` literal rather than the dashboard quiet value.

The `cool-card` blue surface replaces the pale green/gray opportunity variants and matching funnel, setup and consent panels so they remain distinct from the unchanged paper canvas. Lilac and peach opportunity variants retain their fills. Existing text on the blue surface has measured contrast of at least 4.67:1.

Application badges use neutral saved/unset, green applied, warm assessment, lilac interview, lime-toned offer and terracotta rejection pairs. Their text labels and dots remain present. Chart bars and opportunity panels use additional scoped literals in the stylesheet; these are not a general brand ramp.

**The Source Scope Rule.** Reuse root variables where the implementation does; preserve component-local colors in their existing context rather than promoting them into a universal palette.

## Typography

**Display Font:** Anton, with a sans-serif fallback, self-hosted through `@fontsource/anton` (5.3.0), Latin weight 400.

**Body Font:** Manrope Variable, with Segoe UI and sans-serif fallbacks, self-hosted through `@fontsource-variable/manrope` (5.3.0). Both imports live in the root layout.

Anton is condensed, uppercase and emphatic. Manrope is used for names, evidence, explanations, navigation and controls. There is no serif or distinct monospace role. The frontmatter lists observed roles, not a fabricated mathematical scale.

- Display records the landing campaign heading, capped at 96px. Its responsive overrides are source-specific.
- Headline records the dashboard heading, with two deliberate lines and balanced wrapping. At very wide widths it becomes 72px.
- Feature headline records the dark resume/cohort panel; lilac next-step headings are a smaller Anton treatment (32px).
- Metric uses Anton and tabular numerals. Supporting labels remain Manrope.
- Title records the dashboard section heading. Record titles use smaller Manrope sizes and weight 750; controls mainly use weight 650.
- Body records the dashboard base. Detailed descriptions usually use 12–13px with more generous line height; secondary metadata often uses 10–11px. These observed small sizes still require rendered legibility review and are not a universal minimum-size recommendation.
- Command input records the editable assistant text. Textareas use the UI family, not display typography.

**The Type Role Rule.** Use Anton for campaign, workspace, context headings and large numerals; keep dense records and interactive controls in Manrope.

## Layout

The landing container is `min(1328px, calc(100% - 96px))`. A 104px masthead precedes a two-column introduction, a lime working preview, asymmetrical code/connection evidence, and ruled role links. Section gaps are intentionally broad: evidence begins after 112px, workspaces after 110px. Landing responsive breakpoints are 1100px, 800px, 500px and 360px; gutters narrow to 32px, 20px and 16px per side. At 800px the main compositions stack; at 500px actions become full-width and application metadata moves below the record identity.

Dashboard masthead, navigation and content share a maximum width of 1512px. Content has 44px side gutters and a main/302px-side grid separated by 32px. Counts form one four-column strip bounded by ink rules. Main sections have 38px vertical gaps; side panels have 22px gaps. Spacing entries in frontmatter catalogue recurring literals rather than assert one compulsory scale.

| Dashboard breakpoint | Source behavior |
| --- | --- |
| At least 1700px | Heading increases to 72px. |
| At most 1180px | Gutters become 28px, side column 265px, grid gap 24px; board padding compresses and candidates use one column. |
| At most 950px | Main layout becomes one column; side panels and candidates use two columns. Masthead context hides. |
| At most 850px | Horizontal navigation becomes a focus-managed drawer; command support text stacks and heading actions adjust. |
| At most 600px | Gutters become 18px; board lanes, opportunities, candidates and side panels stack; search fills a row. Counts remain four columns with smaller text. |
| At most 380px | Gutters become 14px and assistant padding becomes 13px. |

The student board has three equal lanes (Saved / In motion / Decisions) with 12px gaps. The alternate list and board share filters. TPOs use stage-distribution rows and student records; companies use expandable candidate evidence. Data-derived records, counts and progress bars carry real snapshot values or explicitly fictional preview values.

The drawer moves focus to Close, traps Tab, closes on Escape or return to desktop, makes the underlying body inert and restores trigger focus. Long content wraps; assistant results remain inline. These are implemented behaviors, not a completed browser audit.

## Elevation & Depth

The redesigned landing and dashboard styles declare no box shadows. Depth comes from paper versus card, ink versus lime, lilac context panels, thin rules and spacing. Landing evidence panels retain square silhouettes; working dashboard panels use restrained rounding. The mobile drawer uses a translucent ink backdrop (`#1b211b80`) to distinguish the active layer.

Focus is expressed through outlines: the global treatment is 3px with a 4px offset, search/select groups use 2px with a 1px offset, and the command input group uses a 2px lime outline with a 3px offset. Landing links use a 3px current-color outline with a 5px offset, with ink overrides on dark primary actions.

Control color transitions use 180ms ease-out, dashboard action arrows move 2px right and 2px up over 200ms ease-out, and the drawer takes 220ms. Landing action arrows move 3px right and 3px up over 200ms with `cubic-bezier(.16, 1, .3, 1)`. The only recurring animation is the pending-work spinner (1s linear). Reduced-motion rules disable animation, transitions and smooth scrolling; landing arrows also suppress their transform. Dashboard arrow transforms remain instantaneous under reduced motion.

**The Flat Surface Rule.** Use the implemented solid surfaces, rules and spacing for depth; preserve focus outlines instead of adding ambient shadows.

## Shapes

The directional brand combines a square ink tile, a lime northeast arrow drawn as an SVG path, and the lowercase Anton `placement.` wordmark. The normal tile is 31px square with a 24px arrow; mobile and footer variants are smaller. Inverted branding swaps tile and arrow colors. Lucide supplies the interface icons; dashboard icons normally use an 18px box and 1.7 stroke width.

The browser favicon uses the same ink tile and lime arrow through `src/app/icon.svg`, with 16px, 32px and 48px fallback images inside `src/app/favicon.ico`. Next.js file metadata makes these available throughout the app.

Square landing panels and navigation rules coexist with 5px dashboard actions, 3px badges, 6px command fields, 8px results, 12px application/candidate/opportunity records and 14px assistant/context panels. People and company initials are circular. Most dividers are 1px; board lane dividers are 2px and current navigation uses a 3px underline.

The reusable `ui/button.tsx` pill and `ui/card.tsx` rounded primitive remain in the repository; they do not define the new landing/dashboard action family. Do not silently transfer those legacy shapes to new Next Move surfaces.

## Components

### Buttons

Dashboard primary, light and subtle actions have a minimum height of 44px, compact Manrope text, 5px corners and 11px by 17px padding. Primary is ink on paper inversion, light is lime on ink, and subtle is transparent with a muted border. Hover changes the fill; primary/light arrows move diagonally. Disabled dashboard buttons use half opacity and an unavailable cursor. Landing primary actions are square, larger (minimum 52px), with a 23px arrow and their own hover literal.

### Inputs and filters

Search/select groups use an open bottom rule, transparent fill and minimum height of 39px. Their group outline shows focus. Application-stage filters use lime when selected; the board/list switch and opportunity-channel segments use ink when selected. Selection is also exposed through `aria-pressed`. Skill tags are quiet outlined rectangles, not large pills.

### Chips and status

Stage badges combine a tiny current-color dot with a readable label and scoped status colors. Outreach status uses its own compact treatment. In the lilac next-step panel the badge drops its fill and padding to become part of the panel's hierarchy. Never derive stage meaning from color alone.

### Cards and records

Working application and candidate cards use the light card surface and 12px corners, with native details/summary disclosure. Hover changes the summary surface; disclosure exposes actual evidence and actions. Opportunity cards use alternating muted solid fills. Empty states use a dashed outline, explanatory copy and a recovery action where applicable. Count strips remain open ruled rows, rather than four freestanding metric cards.

### Navigation

The desktop masthead places the brand and context opposite the preview switcher and identity. The navigation strip uses small icon/text links, a current underline and `aria-current`. It is replaced by an ink drawer at the mobile breakpoint. Preview status and fictional-data copy are preserved; responsive hiding of masthead metadata does not authorize removing the footer disclosure.

### Voice/text command bar

A compact ink shell contains the visible prompt label, mode, paper textarea group, microphone and lime Send action. Suggested requests wrap below. Ctrl/Cmd+K focuses; Enter sends and Shift+Enter inserts a line. Voice remains an explicit, reviewable draft before submission, with an unavailable state when unsupported.

Pending work exposes status and Stop. Errors expose an alert and retry when possible. A persistent polite, atomic status region announces completion. Results appear on a paper surface inside the assistant, with structured evidence, supported links, sample labels where applicable and a dismiss control. Tailored CVs retain the selected job context. Resume editors sit outside the dismissible answer lifecycle, so a new question preserves unsaved edits. Saved versions export to PDF; the quick text preview remains available.

### Context and evidence

The lilac next-step panel gives one actionable record prominence. The ink resume studio and cohort panels use lime Anton headings, pale explanatory text and a full-width lime action. TPO bars use explicit counts and labels; company cards expose project evidence. Do not substitute decorative metrics or inferred interview times for the provided records.

### Real account and application forms

Sign-in and onboarding extend the same paper/ink system. Account pages use a ruled masthead, Anton introduction and a 14px-radius light panel. The desktop sign-in layout has two columns; it stacks at 600px. Long profile forms use ruled fieldsets, two-column groups, persistent labels and explicit optional-field hints. Inputs have a 1px `#b9bdb0` border, 5px corners, at least 43px height and the global focus outline. Field groups stack at 600px; job search becomes two columns at 850px and one at 600px.

College sharing uses an unchecked-by-default checkbox in a muted solid consent panel. Saving, success and error messages remain visible alongside the action; errors are alerts. Pending submissions disable their controls. Manual applications use native disclosure, a clear Saved/Applied distinction and an explicit save action. Source-attributed job cards show check dates, the full text description, Save, Tailor and the external application page. Opening an external URL does not change a stage. Reuse the existing button families and spacing rather than introducing another form theme.

Local form feedback colors remain scoped: error `#8a3624` on `#f5dfd5`, success `#405a1d` on `#e4eccf`, and notice `#514560` on `#e8e0f0`. These source-derived additions have not received rendered visual approval; the existing recapture requirement remains open.

### Student matching and resume workspace

Opportunity cards retain their original source and external application action. Career-level controls and a separate saved-match update action make paid discovery explicit. Compact labels state the checked level and criterion status; a native disclosure reveals profile/repository evidence, quoted requirements, missing skills and uncertainty. Do not communicate eligibility through color alone or present fit ordering as a hiring forecast.

The private application page uses a large role heading, a ruled form column and a narrower stage/history column. The lilac stage panel anchors progress; the timeline shows actual events and their source. Labeled dates share a visible timezone. Private notes and up to ten contacts use ordinary form controls, explicit Save details and a recovery panel for revision conflicts. Columns stack on small screens; inputs and actions remain at least 44px tall.

Resume editing pairs a working form with evidence review, draft preview and saved-version controls. Anton is reserved for the studio introduction and coverage number. Save, PDF download and the explicit submitted-version action remain separate. Display only “Keyword coverage” for the percentage, with its limits nearby. A selected export version is labelled independently of an unsaved draft. PDF content uses a single white A4 column and local Noto fonts; it does not inherit decorative dashboard colors or include the coverage score.

## Do's and Don'ts

### Do:

- Do use paper, ink, lime, lilac and the directional arrow mark when extending this world.
- Do keep Anton on expressive headings and numerals and Manrope on working content.
- Do preserve visible labels, focus treatments, selected states and disclosure behavior.
- Do preserve responsive stacking, the horizontal desktop navigation and the focus-managed mobile drawer.
- Do identify preview records and assistant responses as fictional where the source does.
- Do retain each component's scoped shape, spacing and state colors.

### Don't:

- Don't restore the replaced cream/forest/serif/leaf identity or rejected blue career-desk template.
- Don't add gradients, floating glass, stock illustrations or decorative charts to this solid-field world.
- Don't turn extracted local literals into invented global scales or tonal ramps.
- Don't communicate application stage through color alone.
- Don't invent outcomes, testimonial claims, live synchronization or scheduled interview times from preview data.
- Don't treat source checks or older screenshots as rendered visual QA; fresh captures and finish approval are still required.
