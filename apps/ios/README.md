# AgenticPane for iPhone and iPad

- `AgenticPaneKit`: sign-in, encryption, approval and the line to each computer. No screens. The Watch app will use it too.
- `App`: the screens (SwiftUI). `UITests`: a person with the app, in a simulator.
- Open `AgenticPane.xcodeproj` in Xcode, pick a simulator, and press Run. New files in `App` join by themselves.

It can sign in, show your computers, ask for access with the code, and list the agents. Answering, the grid and the terminal come next.

## Tests

```
cd apps/ios/AgenticPaneKit && swift test       # the bytes, and a computer that does wrong things
pnpm build && node apps/ios/test/e2e.mjs       # iPhone and iPad simulators against a real cloud and desktop app
```

After a change in `packages/remote`, make the test data again: `node apps/ios/AgenticPaneKit/Tests/make-vectors.ts`.
