# AgenticPane for iPhone and iPad

- `AgenticPaneKit`: sign-in, encryption, approval and the line to each computer. No screens. The Watch app will use it too.
- `App`: the screens (SwiftUI). `UITests`: a person with the app, in a simulator.
- Open `AgenticPane.xcodeproj` in Xcode, pick a simulator, and press Run. New files in `App` join by themselves.

It can sign in, ask your computers for access with the code, show every agent in the Fleet grid (filters, groups, search), and answer yes or no. The terminal, new agents, projects and messages to several agents come next.

Set `AP_SAMPLE=1` in the scheme to see 120 made-up agents without a computer (debug builds only).

## Tests

```
cd apps/ios/AgenticPaneKit && swift test       # the bytes, and a computer that does wrong things
pnpm build && node apps/ios/test/e2e.mjs       # iPhone and iPad simulators against a real cloud and desktop app
```

After a change in `packages/remote`, make the test data again: `node apps/ios/AgenticPaneKit/Tests/make-vectors.ts`.

The logos, project tiles and icons come from the web app. After a change in `looks.tsx` or `logos.tsx`: `node apps/ios/make-looks.mjs`.
