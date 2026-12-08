# The browser prototype

`pnpm proto` runs the real Thoth desktop UI in a normal browser, on the real Rust host, with a sample Private Space.
Use it to try redesign mock-ups as if they were the app. Edits to the UI's code show at once (Vite hot reload), with no
restart.

It is a dev tool only. It uses the e2e bridge (`tests/e2e/bridge.ts`) and the `thoth-host-stdio` test harness, and
nothing from it goes into the shipped app.

## Commands

```sh
pnpm proto                       # the `full` seed; opens the browser
pnpm proto --seed empty          # an empty folder: the first-run screen
pnpm proto --fresh               # wipe this seed's scratch folder and start it again from the seed
pnpm proto --no-open             # print the address without opening the browser
pnpm proto --port 1431           # another port, to run a second prototype beside the first
```

It prints one address, `http://127.0.0.1:1430/` by default, and listens on 127.0.0.1 only. Ctrl+C stops the host, the bridge
and Vite together.

The first run builds the host harness with cargo, which takes a few minutes. Later runs take seconds.

## Where things live

| What | Where |
| --- | --- |
| The script | `scripts/proto.ts` |
| The seeds | `scripts/proto/seeds/<name>/` |
| The scratch Private Space | `.tmp/proto/<seed>/space/` (git-ignored) |
| The host's data folder | `.tmp/proto/<seed>/data/` |

Each seed has its own scratch folder. Without `--fresh`, what you change in the prototype stays there for the next
run. The host's home folder is a temporary one, made for each run and removed when it stops, never your real home.

## Seeds

- `full` (the default): a sample Private Space in English with projects, notes, reading notes, a journal, people,
  tags, links between pages, a Board (`Roadmap.canvas`), memories of each kind in `Memory/`, and two templates in
  `Templates/`. Its `.thoth/onboarding/welcome.json` says the Welcome pages were already added, so it opens straight
  into the space.
- `empty`: an empty folder and an empty data folder, so the app shows the first-run screen. Once you start the space,
  later runs open it, until `--fresh`.

A seed is a plain folder of Markdown files, copied into the scratch folder when that folder does not exist yet.

### Add a page to a seed

1. Write the Markdown file under `scripts/proto/seeds/full/`, in the folder you want. Link to other pages with
   `[[Page name]]`.
2. Run `pnpm vitest run apps/desktop/test/proto.test.ts`. It fails if a link does not resolve or a Board does not
   parse.
3. Run `pnpm proto --fresh` to see it. Without `--fresh`, the scratch folder you already have is kept.

Use made-up content only: no real names, emails or personal data.

A new seed is a new folder in `scripts/proto/seeds/`, used with `--seed <folder name>`.

## Show a screen only in the prototype

The prototype's page script sets `window.__THOTH_PROTO__`. Read it with `isProto()` from
`apps/desktop/src/platform/proto.ts`:

```ts
import { isProto } from "../platform/proto.ts";

if (isProto()) {
  // a mock-up screen that is not finished
}
```

It is false in the desktop app, in `pnpm dev` and in the e2e tests.

## How it is wired

`scripts/proto.ts` builds the harness and the bridge's browser bundle (`__bridge__.js`), starts the bridge without a
`dist` (it then serves only `/call`, `/events` and `__bridge__.js`), and starts Vite's dev server for `apps/desktop`
with its own `vite.config.ts`. Vite proxies those three paths to the bridge, so the page and the host share one
origin. A small Vite plugin, used only by this script, puts the bridge's page script into `index.html` and closes a
window's old host handles when its page reloads, as the desktop shell does. The app's normal builds don't change.

An edit to a component updates in place and keeps the page's state. An edit to a module that isn't a component, such
as `apps/desktop/src/strings/en.ts`, reloads the page, which reopens the same Private Space.
