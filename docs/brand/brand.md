# AgenticPane Brand Guidelines

**Version:** 1.0  
**Date:** December 21, 2026  
**Product:** AgenticPane  
**Domain:** [agenticpane.com](https://agenticpane.com)  
**CLI name:** `agenticpane`  
**Display wordmark:** `>_agenticpane`

## 1. Brand identity

AgenticPane is a terminal-first, multi-document workspace for agentic work. It is the environment in which people launch, organize, observe and interact with multiple agents, rather than a code editor with an agent feature added to it.

The terminal prompt represents the point of interaction between the user and the agent. Terminal Amber draws on the visual heritage of monochrome terminal displays, while the neutral interface keeps the work itself in focus.

- Use **AgenticPane** in prose, documentation, product menus and metadata.
- Use the lowercase `>_agenticpane` wordmark in graphic branding.
- Use `agenticpane` for the CLI, executable name and package identifiers where applicable.
- Do not substitute a greater-than symbol and underscore typed in an arbitrary font for the actual graphic logo.
- Do not imply that AgenticPane is itself an AI model or that any particular agent provider is the product.

## 2. Logo system

The production artwork recreates the approved M3 concept as an original vector construction, rather than auto-tracing the preview image. All full-color, monochrome and app icon variants use the same terminal prompt geometry. The lowercase wordmark is a custom-spaced, slightly condensed and optically weighted outline derived from Montserrat Bold (700). This choice preserves the heavier, rounded character of the approved M3 mockup; **Manrope remains the interface typeface**. Always use the supplied outlined artwork for the wordmark. The fonts themselves are not bundled.

### Wordmark variants

| Asset (under `logos/svg/`) | Intended use |
| --- | --- |
| `wordmark-color-light.svg` | Amber prompt, charcoal text; transparent, for light backgrounds |
| `wordmark-color-dark.svg` | Amber prompt, off-white text; transparent, for dark backgrounds |
| `wordmark-mono-black.svg` | Pure black transparent artwork |
| `wordmark-mono-white.svg` | Pure white transparent artwork |
| `wordmark-on-white.svg` | Full color with white canvas |
| `wordmark-on-charcoal.svg` | Full color with charcoal canvas |
| `wordmark-mono-on-white.svg` | Black artwork on white |
| `wordmark-mono-on-black.svg` | White artwork on black |

Prefer transparent SVG for web and application UI; use PNG or lossless WebP when a raster format is needed.

### Geometry and clearance

The normalized design unit is the lowercase x-height (100 units). The master horizontal lockup uses a 1241 × 237 viewBox, including clear space.

- Chevron: 68 units wide, 100 units tall; centered on its 50-unit vertical axis.
- Underscore: 66 × 20 units, aligned with the lowercase baseline.
- Chevron-to-underscore horizontal gap: 8 units.
- Prompt-to-wordmark nominal gap: 17.7 units, before optical weight adjustment.
- The glyphs are placed using individually determined horizontal ink gaps, not default tracking or auto-tracing.
- Minimum clear space: 25 design units (one-quarter x-height) from the outermost visible artwork to adjacent content or edges. Exported horizontal SVGs include this clearance.
- Recommended minimum wordmark display width: 200 CSS px; 160 px is the lower practical limit depending on display density. Below this use the standalone mark.
- Never stretch, skew, rotate, outline, add shadows to, recolor individual letters, rearrange, or replace elements of the lockup.
- Use the same logo proportions at all sizes. Do not place the full wordmark inside a square icon.

The exact prompt coordinates, wordmark measurements, and master viewBox are in `design/geometry.json`.

### Mark and application icons

The standalone mark is the amber terminal chevron and underscore. The mark is optically centered on a square canvas. Each 1024-unit master uses a 640-unit-wide prompt. The standard dark and monochrome-dark app tiles have 222-unit outer corner radii; the light variants use an inset outlined tile so the visible outer dimensions and corner treatment match.

| Variant | Background | Prompt |
| --- | --- | --- |
| `app-dark` (default) | Charcoal #111315 | Terminal Amber #FFB000 |
| `app-light` | White #FFFFFF, charcoal edge | Terminal Amber #FFB000 |
| `app-mono-dark` | Black #000000 | White #FFFFFF |
| `app-mono-light` | White #FFFFFF, black edge | Black #000000 |
| `mark-amber` | Transparent | Terminal Amber #FFB000 |
| `mark-charcoal` | Transparent | Charcoal #111315 |
| `mark-black` | Transparent | Black #000000 |
| `mark-white` | Transparent | White #FFFFFF |

Use the dark tile by default for desktop launchers, favicons and shortcuts. Use the standalone mark in compact app surfaces or on an existing suitable background. The platform-specific maskable icon has an opaque full-bleed background with additional safe-area clearance for OS masking.

## 3. Color palette

### Core brand colors

| Role | Name | Hex | RGB |
| --- | --- | --- | --- |
| Primary | Terminal Amber | #FFB000 | 255, 176, 0 |
| Secondary / ink | Charcoal | #111315 | 17, 19, 21 |
| Inverse content | Off White | #F5F5F5 | 245, 245, 245 |
| Monochrome black | Black | #000000 | 0, 0, 0 |
| Monochrome white | White | #FFFFFF | 255, 255, 255 |
| Light-theme interactive text | Deep Amber | #8A5200 | 138, 82, 0 |

Terminal Amber is the single primary brand accent. Use it in the prompt glyph, focused workspace accents and selected controls. It is not the default body text color. On light surfaces use Deep Amber when an amber accent must be readable as small interactive text. Preserve the approved Terminal Amber in the graphic logo itself.

### Application surfaces

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| base-100 | #FFFFFF | #101214 | Main content or terminal surround |
| base-200 | #F3F4F5 | #191B1E | Secondary panels, sidebar, chrome |
| base-300 | #E5E7EA | #25282C | Dividers, tertiary surfaces or elevated regions |
| base-content | #111315 | #F5F5F5 | Primary application text |
| primary | #FFB000 | #FFB000 | Brand accent and selected state |
| primary-content | #111315 | #111315 | Text or icon on a solid amber fill |
| primary-foreground | #8A5200 | #FFB000 | Amber text/icon on neutral surfaces |

Use solid fills and purposeful differences in surface tone. Do not use gradients or tinted purple backgrounds. Keep terminal theme settings independent of the outer application theme.

## 4. Agent and workspace statuses

These are functional application colors, separate from the brand palette. Use the base color for a badge marker, dot, icon or accent when its contrast is adequate. Use the text-specific color on the corresponding neutral light or dark surface for a status label.

| Token | Status | Base color | Light text | Dark text | Meaning |
| --- | --- | --- | --- | --- | --- |
| active | Active pane | #FFB000 | #8A5200 | #FFB000 | Selected/focused pane; not an agent execution state |
| running | Running | #3B82F6 | #1D4ED8 | #60A5FA | Agent is actively working or executing |
| completed | Completed | #22C55E | #166534 | #4ADE80 | Task completed successfully |
| attention | Needs attention | #F97316 | #9A3412 | #FB923C | Agent needs a response, clarification or approval |
| error | Error | #EF4444 | #B91C1C | #F87171 | Operation failed or agent is in error |
| idle | Idle | #71717A | #52525B | #A1A1AA | Agent is available or awaiting work |

### Status interaction rules

- Focus and execution are separate dimensions: a selected pane can be running, idle, completed, blocked or failed simultaneously. Use an amber border or selection indicator for focus and an independent labeled state badge for execution.
- Do not use amber for the running state. Blue remains the execution indicator.
- Use orange for required attention and red for errors. A request for approval is not an error.
- Use a label and distinct icon in addition to color (e.g. spinner for running, check for completed, warning/question for attention, error indicator for failed, pause/dash for idle).
- Keep status readable when red-green color discrimination is limited. Do not rely on red vs green alone or use color-only dots without an accessible name.
- In narrow layouts, expose a text status through a tooltip or accessible label.
- Status color roles never override the user's CLI ANSI output or syntax highlighting.
- Prefer stable markers and meaningful transitions; avoid continuous decorative motion. A running indicator can animate only while work is genuinely running. Honor reduced motion preferences.
- The light/dark text variants have been chosen for improved contrast against neutral surfaces. Re-check contrast when using any tinted badges, overlays or alternative themes.

## 5. Typography

| Typeface | Weight | Purpose |
| --- | --- | --- |
| Custom outlined Montserrat-derived lettering | Logo asset | Wordmark only; do not approximate using a font |
| Manrope | ExtraBold 800 | Major headings |
| Manrope | Bold 700 / SemiBold 600 | Section headings and strong labels |
| Manrope | Medium 500 | Application navigation, controls and tabs |
| Manrope | Regular 400 | Body copy |
| JetBrains Mono | Medium 500 | Prompts, command input and emphasized terminal text |
| JetBrains Mono | Regular 400 | Terminal output, code and logs |

Use Manrope as the UI font family and JetBrains Mono in terminals only by default. Allow users to configure terminal font and font size independently. Render the logo using a supplied SVG instead of webfont text. The chosen application fonts are not required to render any logo export.

## 6. Voice and interface style

- Clear, precise, pragmatic and direct.
- Flat, high-contrast surfaces. No decorative gradients, unnecessary decoration or generic AI sparkle motifs.
- Make agent identity, project context, terminal state and attention needs immediately visible.
- Use the brand accent deliberately; avoid flooding the interface with amber.
- Terminal output belongs to the user's theme, not the brand colors.
- Use the prompt as an optional purposeful animation (e.g., a short typing or cursor effect during startup) rather than gratuitous motion.

## 7. Pack usage

| Path | Contents |
| --- | --- |
| `design/master-wordmark.svg` | Canonical color-light lockup, outlined paths |
| `design/master-prompt.svg` | Canonical standalone amber prompt |
| `design/geometry.json` | Normalized construction measurements |
| `design/brand-preview.svg` and `PREVIEW.png` | Visual review of actual export artwork |
| `logos/svg/`, `logos/png/`, `logos/webp/` | 8 full wordmark variants; PNG/WebP at 512, 1024, 2048 widths |
| `marks/svg/`, `marks/png/`, `marks/webp/` | 4 transparent mark variants; square sizes 32, 64, 128, 256, 512, 1024 |
| `app-icons/svg/`, `app-icons/png/`, `app-icons/webp/` | 4 application tiles; 16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024 |
| `platform/windows/` | Multi-resolution ICOs (16, 24, 32, 48, 64, 128, 256 px) |
| `platform/macos/` | ICNS containers and default 1024 PNG |
| `platform/web/` | Favicon SVG/ICO/PNG, Apple touch icon, PWA icons, maskable icon and example site.webmanifest |
| `tokens.css` | Implementation-ready brand/surface/status CSS custom properties |
| `manifest.json` | File inventory with dimensions, format and SHA-256 |

### Example use

Light background:

```html
<img src="/brand/logos/svg/wordmark-color-light.svg" alt="AgenticPane" width="240" />
```

Dark background:

```html
<img src="/brand/logos/svg/wordmark-color-dark.svg" alt="AgenticPane" width="240" />
```

Favicon:

```html
<link rel="icon" href="/brand/platform/web/favicon.svg" type="image/svg+xml" />
<link rel="alternate icon" href="/brand/platform/web/favicon.ico" />
<link rel="apple-touch-icon" href="/brand/platform/web/apple-touch-icon.png" />
```

Use the appropriate asset for the actual surrounding surface, not only the operating system theme. The ICO/ICNS containers are checked for embedded resolutions; integration into the final installer, OS-specific app icon rendering and the product itself should be tested by the application team.

## 8. Asset acceptance

The logo SVGs contain outlined vector paths. No installed font, external image, texture, or remote dependency is required. PNG and lossless WebP assets are rendered from these same master vectors. Transparent versions preserve alpha; solid canvas variants are intentionally opaque. Keep the master files immutable and regenerate derivatives from them when a future revision is approved.
