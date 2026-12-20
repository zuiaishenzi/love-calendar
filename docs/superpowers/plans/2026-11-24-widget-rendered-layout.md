# Widget rendered-text layout correction

**Goal:** No clipped or obscured message may be acknowledged; long content must recover fixed blank space on Harmony and Android while retaining system fonts.

**Evidence:** Supplied Harmony screenshot shows a theme font, clipped final text, and an enabled read action. Current form trusts a separate Paragraph estimate and reserves a fixed24vp top plus8vp body inset.

**Architecture:** Harmony supplies its bounded original queue to the form. A hidden, inaccessible native List/Text measurement node uses the same system Text properties as the visible body; a small deterministic fit controller accepts actual measured heights. Read actions stay disabled until the exact current content/width/height passes. Header inset becomes8/16vp according to measured content density; decorative captions disappear when all messages fit. Android measures the actual widget TextViews, applies adaptive8/16dp top padding and accounts for visible caption height before selecting complete messages.

**Constraints:** Existing owner/session, batch IDs, refresh feedback, backgrounds and photos remain intact. Display1.9.0, increment only native build codes when packaging. Artifacts in ../love-app; no push/deploy. Execute in-session without delegation.

- [x] Implement pure rendered-fit controller with density, minimum, whole-prefix and font-enlargement phases; test handwritten/wide glyph metrics, newlines, huge first messages and later font-size changes.
- [x] Integrate Harmony form measurement and exact-source read guards; remove fixed large blank space and decorative caption reservation. Test stale measurement, owner/source/size changes and batch IDs.
- [x] Inspect/fix Android with actual XML TextView measurement and adaptive padding/caption; verify actual TextView height against selected content in Android16 including large fonts.
- [x] Compile/sign both clients, run appropriate regressions and available device/emulator validation, record limits. A real Harmony device is requested asynchronously; do not claim screenshot reproduction is validated without it.

**Review focus:** Native probe must measure unbounded natural Text height, must be hidden from accessibility/touch, and must not participate in visible layout. Stale callbacks never enable read. Caption/inset changes settle without oscillation. Final probe remains active to invalidate fit if the system font grows.

Validation: Android16 native instrument PASS across 9 height/font-scale combinations; Android build/lint and Harmony build/signature pass. Full regression156/156; focused Harmony/widget45/45 including stale-probe invalidation. No Harmony USB device connected: real form-host natural-height and themed-font verification remains explicitly unverified. No upload/deploy.
