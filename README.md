# AgenticPane website

The code of [agenticpane.com](https://agenticpane.com): plain files, served by nginx.

AgenticPane is a free desktop app that runs your coding agents side by side. The app is not in this repository yet.

| Folder | What it is |
|---|---|
| `apps/site` | The website |
| `apps/site/k8s` | How it runs on our cluster |
| `packages/brand` | Colors and fonts |

To build it: `docker build -f apps/site/Dockerfile .`

© 2026 WizeWorks LLC. All rights reserved. Made by [WizeWorks](https://wize.works).
