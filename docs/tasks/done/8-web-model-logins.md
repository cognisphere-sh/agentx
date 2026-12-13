---
name: web-model-logins
title: An admin signs the project in to model providers and picks the project's models in the web app's Settings
description: Model logins are only made in a terminal today, and any model of a login can run; a Settings page lets an admin sign in, enable the project's models and set the default an agent falls back to.
type: feature
priority: none
status: done
modules: [web-app, coordinator-runtime, agent-runtime, contract, cli]
created: 2026-12-11
updated: 2026-12-12
---

An admin signs the project in to model providers from the web app, and picks the models agents may run on, with a default an agent falls back to. The project starts with no login, so the web app is where it is first signed in.

## What was built

- **Settings › Models** (`web/app/settings/models/`): the default model, then a card per provider Pi signs in to, those signed in first, with a search. A card has Sign out, or a button for each way in; it shows a sign-in's steps (a link, a device code, a key, a choice, the address the browser ended on) and Cancel; **Models (n)** opens Pi's list of the provider's models, with a search and a box to tick for each, and enables an id Pi does not list ([web app](../../architecture/web-app.md#models-and-logins)).
- **`models/` in the coordinator**: a sign-in held in memory over Pi's `ModelRuntime.login`, and private routes under `/models` for the providers, the sign-in, signing out, and enabling, disabling and the default ([models and logins](../../architecture/coordinator-runtime/runtime.md#models-and-logins)).
- **`models` in `agentx.json`**, `{ enabled, default }`, written into every agent's `agent.json` as it changes ([`agent.json`](../../architecture/contract.md#agentjson)).
- **The Pi runner** starts each process with `--provider` and `--model`: the agent's own model when it is enabled, else the default, and logs the fallback ([Pi](../../architecture/agent-runtime/pi.md#how-pi-is-started)).
- **A project starts without a model login**: `agentx dev` and `agentx server` make the API token and ask for no login; `agentx serve` logs each agent that lacks one ([logins](../../architecture/cli.md#logins)).
- **The Settings frame**: a side bar that folds, with the account and the theme at its foot, and a bottom bar on a phone, after the projects app's. `next dev`'s badge moved to the bottom right, as it covered the button that folds the bar.

## Decisions

- An agent's model stays in its own file; Settings only enables models and sets the default. agentx keeps its own list, as Pi's `enabledModels` would beat the agent's model ([Pi reference](../../architecture/agent-runtime/pi-reference.md#logins-and-models)).
- A model whose provider is signed out stays enabled: the fallback is for a model not enabled, not for one without a login.
- `--provider` and `--model` on every process, so a continued thread moves to a model the project changed.
- `upgrade-project` never adds `models`, as the template's would move every agent of an existing project to its default.

## Changes from the plan

- **No restart.** The plan drained and restarted the agents on a change, as `agent.json` was read at start. The runner reads `models` from `agent.json` at each Pi process instead, and the coordinator writes it atomically, so a change reaches each agent's next session with nothing stopped.
- **A project starts with no login.** The plan kept the first login in the terminal, as the page needs the project running. The developer asked for the start not to need one, so the check became a log, and the first login can be the web app's.
- **Cards per provider**, each opening its models to tick, at the developer's request, in place of a table of enabled models and a form to add an id.
- **No "remove an added id"**: disabling it is enough; the id stays in `agentx/.pi/models.json`, which is that machine's.
- **An added id is the machine's**: `agentx/.pi/` is not in git, so on another machine it is enabled again.

## Migration

None: an existing project has no `models`, so each agent runs on its own model as before. To take it up, enable models in Settings › Models, or add `models` to `agentx.json`. `agentx dev` and `agentx server` no longer stop on a missing login: watch `agentx serve`'s log, or Settings › Models, for one.

## Verification

- `test/coordinator.test.mjs`: the routes, with a sign-in by key, a cancelled sign-in with an account, sign-out, enabling an id Pi does not list, the default, `agentx.json` and `agent.json`; a wrong `models` logged.
- `test/runner.test.mjs`: the agent's own model when enabled, the default otherwise with its log, a change reaching a continued thread, and no flags without `models`.
- `test/dev.test.mjs`: `agentx dev` starts with no login and says how to sign in; the provider an agent runs on with `models`.
- By hand, in a scratch project under `next dev`, on the cards: a sign-in to Vercel AI Gateway with a key and Sign out, OpenRouter's sign-in to its link and paste box and Cancel, a search of the models and ticking one, saved in `agentx.json` and `agent.json`; before the cards, a new id written to `models.json` and the default. The side bar folded and opened, kept after a reload; the bottom bar at a phone's width. The cards were not seen at a phone's width, as the browser's window would not shrink again: their rows wrap, by the CSS.
- `pnpm test` on Node 26: 178 pass, 5 skipped.

## Follow-ups

- The agents' own config file, which will hold an agent's model in place of `.pi/settings.json`.
- ChatGPT's sign-in with an account was not tried by hand: port 1455 was taken on the machine it was built on.
- A login made while `agentx serve` runs is untested end to end. A thread's Pi process ends when it has no work, and the next one reads `auth.json`, so it should reach each thread at its next process. An event that arrived before it failed after its attempts.

## Original plan

Today the project signs in to a model provider with `agentx login`, in a terminal ([logins](../../architecture/cli.md#logins)), and an agent runs whatever model its `.pi/settings.json` names. This task adds **Settings › Models**, for admins only: the logins, the models the project enables, and the default model.

An agent picks its own model in its own file, never in Settings. That file is today's `defaultProvider` and `defaultModel` in its `.pi/settings.json`, until a config file of the agents' own replaces it, in a task of its own.

### What a person does

1. **Sign in to a provider.** The page lists Pi's providers that take a login, such as ChatGPT, Codex, OpenRouter and Vercel AI Gateway, each with whether the project is signed in and how: an account or a key. **Sign in** starts Pi's own flow and the page shows each step it asks for:
   - a link to open, for an account's sign-in in the browser;
   - a device code and its link, for a sign-in with no callback;
   - a box for the final URL the browser ended on, when the callback cannot reach the project, as on a server, where ChatGPT's goes to `localhost:1455`;
   - a box for a key, hidden as it is typed;
   - a choice, when Pi offers several ways in.
   **Cancel** stops it; **Sign out** removes the provider's login.
2. **Add a model id.** For a provider Pi knows, a model it does not list yet, such as a new OpenRouter model: its id, and optionally its name. It is written to `agentx/.pi/models.json`, with Pi's defaults for the rest (a 128 000-token window, text only, no thinking), and can be removed again.
3. **Enable models.** A tick per model of each provider signed in, the added ones too. Only an enabled model runs.
4. **Pick the default.** One of the enabled models. An agent whose own model is not enabled, or that names none, runs on it. The default cannot be disabled while it is the default.

### How it works

- **The settings.** `models` in `agentx.json`: `enabled`, a list of `<provider>/<model id>`, and `default`, one of them. The template has both, set to the model the agent template names (`openai/gpt-6.2-sol`), so a new project runs as today. The coordinator checks that `default` is in `enabled`.
- **Not Pi's `enabledModels`.** Pi's `enabledModels` makes its first model win over an agent's `defaultModel` when a thread starts (`findInitialModel`), so it would override the agent's pick. The list is agentx's own.
- **The agent applies it.** No agent reads `agentx.json` ([the contract](../../architecture/contract.md#design)), so the coordinator writes `models` into each agent's `agent.json`. The Pi runner reads the agent's own model, and starts Pi with `--model <its model>` when it is enabled, else `--model <default>`, and logs the fallback once per process with the reason.
- **A change from Settings** goes through the coordinator, which writes `agentx.json` and every agent's `agent.json`, then drains and restarts the agents, as `agent.json` is read at an agent's start. The page says this before it saves.
- **The sign-in runs in `agentx serve`**, which has Pi and owns `agentx/.pi/`. The web app gets nothing of `agentx/.pi/` and calls private routes with the API token (`callCoordinator`), from server actions that each call `requireAdmin`.
- **A sign-in is held in memory** by the coordinator: `ModelRuntime.login(provider, type, interaction, { getDeviceId })` with an `AuthInteraction` whose `notify` records the step to show, and whose `prompt` waits for the page's answer. One sign-in at a time per project; a new one, a cancel, or 10 minutes without an answer aborts it. `getDeviceId` is Pi's own, `getOrCreateDeviceId` of the agent directory's settings, so a login is the same installation as `agentx login`'s.
- **Routes**, private: the providers and their login state; start a sign-in; its state (the step and any error); answer its prompt; cancel; sign out; the models per provider, with which are enabled and the default; add and remove a model id; set the enabled models and the default. Exact paths are settled when built, beside the coordinator's own routes or as a service's `web/` routes, as the bucket has ([runtime](../../architecture/coordinator-runtime/runtime.md#the-api-server)).
- **Keys and tokens never leave the coordinator**: the state says a provider is signed in and how, nothing of the credential.
- **The page** polls the sign-in's state while one runs, as the steps come from Pi at its pace.

### To check while building

- That `--model` wins over the settings' `defaultModel` on a new session and on one `--continue` resumes, which keeps the model of its session otherwise.
- What `ModelRuntime.getProviders()` gives for a provider's login methods, to list them without naming providers in agentx's code.
- A model enabled whose provider is then signed out: it stays in `enabled`, shown as without a login, and an agent on it fails as today with no login. The fallback is for a model not enabled, not for one without a login.
- `agentx.json` is in the project's git: a change made on a server is not checked in until someone commits it, as with what agents learn ([limits](../../architecture/cli.md#limits)). The page says so.
- That `agentx dev` and `agentx server`'s check for a login ([logins](../../architecture/cli.md#logins)) checks the default's provider too, and still stops a start with none: the page needs the project running, so the first login stays the terminal's.

### Done when

- Settings › Models signs in to an account (device code, and a pasted URL) and with a key, signs out, adds and removes a model id, and sets the enabled models and the default; an agent on a model not enabled runs on the default. A test of each route, and of the fallback, against the fake model's Pi where it can.
- `web-app.md` (Settings), the coordinator's doc (`models` in `agentx.json`, the routes), `contract.md` (`models` in `agent.json`), `pi.md` (`--model` and the fallback), `cli.md` (a link from the logins), `pi-reference.md` (`ModelRuntime.login`, `AuthInteraction`, `models.json` entries, `--model`, `enabledModels` and `findInitialModel`), and a line under Unreleased in `CHANGELOG.md`.
- `pnpm run check`, and `pnpm test` on Node 26.
