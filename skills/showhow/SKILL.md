---
name: showhow
description: Make a narrated video and a written guide of any web app, from the live app alone - a how-to tutorial, a deep-dive guide, or a product presentation for stakeholders. Briefs the person first, plans the video beat by beat (recorded steps, motion graphics, a mascot), discovers the path in the browser, rewrites private data with mocks, lifts real UI into motion graphics, narrates with ElevenLabs (word-synced captions), records, zooms and renders. Use when someone says "/showhow", "make a tutorial of", "record how to …", "usage guide video", "walkthrough of <url>", "explain how <feature> works", or "present <app/module> to <stakeholders>".
---

# /showhow

Turn an app into a narrated video, captions, chapters and a written guide with screenshots: "how do I do X", "how does this work", or "what does this module give us".

You work from **the live app**, the way a new user would. Source code, if it happens to be around, is a cross-check, never a requirement and never the source of truth: the video shows what is on screen today.

The order of work: **brief** the person (1), **plan the beats** and get the plan approved (2), then session, discovery, privacy and the script (3-6), motion graphics (7), make and look (8), deliver (9). Talking first is cheaper than any render.

The tool is the `showhow` CLI (`<skill-dir>/../../bin/showhow.js`, or `showhow` if installed). `<skill-dir>` is the directory containing this file.

```
showhow login --profile <name> <url...>   a person signs in; recordings reuse the profile
showhow probe <spec> [--after <step>] [--url <url>]   what is on screen: ARIA tree, screenshot, JSON requests
showhow voice <spec>        narration per step (cached by text)
showhow record <spec>       drive the app, paced by the narration
showhow scene <spec> <step> one scene alone: stills sheet, sounds, layout and frame-fill check
showhow character <spec>    the mascot (theme.character): a sheet of its moods and gestures, to approve
showhow render <spec>       video + captions + chapters + guide
showhow make <spec>         voice + record + render
```

## 0. Setup (first run)

`<root>` is `<skill-dir>/../..`. If `<root>/node_modules` is missing, run `npm install --prefix <root>` once. Check `node --version` (23.6 or newer), `ffmpeg -version` (7.0 or newer), and that Google Chrome or Microsoft Edge is installed (Chrome is used when both are; `SHOWHOW_BROWSER=msedge` picks Edge); tell the person what's missing rather than working around it.

**The voice key.** Narration and music use ElevenLabs when a key is set. Check with `showhow key --status` (it says whether one is set and where from, never the key). If none is set, ask the person for their ElevenLabs key before any narration: the macOS `say` voice sounds robotic and is never used for a video someone will watch (only a throwaway local test, and only if the person asks for it). For the key, give them the exact command to run **in their own terminal**, `node <root>/bin/showhow.js key` with `<root>` resolved to an absolute path, which asks for it with hidden input, checks it and saves it to `~/.config/showhow/.env`. Never ask for the key in chat, never read or print the config file or `.env`, and never pass the key on a command line. If the person pastes a key into the chat anyway, don't repeat it; suggest they rotate it at elevenlabs.io and use `showhow key`. ElevenLabs bills per character: before the first `voice` or `make` on a long script, tell the person roughly how many characters it is. Narration is cached by line, across specs, so re-runs and vertical cuts are free.

## 1. Brief: talk to the person first

Before discovery and before any script, have a short conversation. First look for yourself (open the app, its site, its docs) so you only ask what you can't find. Then ask, in one message, **few questions, each with a default** the person can accept with "ok":

| Ask about | Why it matters | Offer a default like |
|---|---|---|
| **Audience** | Sets vocabulary, what counts as value, what to leave out | "New users of the app" |
| **Goal**: what should they do or think after watching? | Every beat has to serve it; it decides the close | "Be able to do X on their own" |
| **Tone**: warm/stakeholder, playful, technical, launch hype | Sets pacing, voice, music, motion energy, how loud the palette is (table below) | Inferred from the brand and the ask |
| **Length** and **format** (landscape, vertical, both) | How many beats fit | From the purpose table below |
| **Language** and **voice** | Script language, the ElevenLabs voice | The app's language; a voice you name |
| **Brand assets**: logo, fonts, colours, a **mascot** | The video should look like the brand, not like a template | What `probe` reads (`brand:`) |
| **What may be shown**: private data, customer names, vendor names, unreleased screens | Privacy and positioning | Mock everything personal; hide vendor names |
| **Real numbers** allowed? | Stats beats need a source | No numbers unless they give them |

Don't ask what probing answers (where a button is, what a screen says, the app's colours). Two things you must raise when they apply, with their safe defaults:

- **Irreversible or account-changing steps** (Confirm, Delete, Pay, Allow, Send, Invite). Default: do not click them. Show them with `highlight` and finish with a card. Click only when the person says so for this run.
- **Real data on screen.** Default: mock it (section 5).

**The purpose sets the shape.** Infer it from the ask and say which you picked:

| Purpose | Asked as | Shape | Length |
|---|---|---|---|
| **Tutorial** | "how do I…", "record how to…" | The click path, step by step; a card or host to open and close | 45-120 s |
| **Deep-dive guide** | "explain how X works", "for people building X" | Chapters per concept: what it is, where it lives (recorded), how the pieces connect (iso, flow or a lifted `ui` scene), what to watch for; a rich `guide.md` | 4-10 min |
| **Marketing video** | "a video for clients / social", "make it engaging" | [/brag](https://github.com/latent-spaces/brag)'s rules with a voice: hook in 2 s (a question or a promise, ideally shown on a real object), the end user's experience (public page, in a phone), what the business gets (the real panels that reveal it, `collage`), logo and tagline. Every frame postable. `style: trailer`; `format: vertical` for Reels/Shorts/TikTok | 30-60 s |
| **Executive trailer** | "present X to leadership / a client / investors", "a product trailer" | Value, not procedure: hook (the problem or the promise), reveal (name and one line), 3-5 value beats each proven at once by real product (a tight recorded moment or a lifted `ui` scene, no click-by-click), proof in numbers (`stats`), how it connects, close (tagline; the ask, if the person gave one). `style: trailer` | 90-120 s |

A trailer talks about outcomes, not buttons; name a button only when it's the point. Its **numbers** are the person's (`facts`) or the app's demo data shown **labelled as such** (`badge: "Demo data"` keeps a label on screen; say so in the stats `note`), never invented, and never demo figures passed off as real. **Positioning lines** (hook, tagline) come from the product's own site or app copy; invent them only when the person says to, and say which lines are invented. No roadmap unless the person gives it.

`style: trailer` turns off step chips and the cursor, frames each highlight tighter, keeps a slow push on wide shots, and puts `badge` (or nothing) where the title sits. Keep each narrated beat to one or two sentences (8-12 s).

## 2. Plan the beats, then get the plan approved

Think like the audience, in writing (these go at the top of the spec as comments):

1. **Who watches, and what do they already know?** A new user, a builder, an executive, a prospective client.
2. **What do they expect to see?** What would make them say "this is for me"? A client expects their customers' experience and what they'd learn about their business; an executive expects outcomes and where it fits; a builder expects how the pieces connect; a new user expects the clicks.
3. **The value, for them, in one sentence.** Then for every beat: **what does this beat prove to this audience?** Cut any beat whose answer is "it shows a feature".
4. **What would undermine it?** Demo numbers presented as evidence (when the value is a capability, show the capability: the real panels and what they reveal); mixed identities (one palette per video, set once in `theme`; a customer brand's video takes the customer's palette everywhere); admin screens for end customers, procedure for executives, marketing tone in a guide.

Then write the **beat table**. Tools mix per beat; a video is not one style:

| # | Beat | What it says (one line) | Tool | Why this tool |
|---|---|---|---|---|
| 1 | Hook | "Every release starts with a checklist." | character (host, `wave`) | A face to open on, warm |
| 2 | Where it lives | Open Releases from the sidebar | recorded step | Shows it in action |
| 3 | How it works | Storage, rules, the checklist on top | `iso` | Explains what sits on what |
| … | | | | |

**Pick the tool by what the beat does:**

- **Shows** how to do it, or that it's real: a **recorded step** (with a corner character if the video has a host).
- **Explains** how something works, what sits on what, an architecture: **`iso`** (or your own `kit.iso` scene) for layers and objects; **`flow`** for processes and data moving between parts.
- **Proves** with numbers: **`stats`** (counting up, the biggest last), only with numbers the person gave.
- **Lists** capabilities, steps or what you get: **`icons`** (stickers landing as each is named) or `capabilities` for columns.
- **Feels**: the brand, a welcome, a key moment, the close: the **character** (`showhow:character`) or **`kinetic`** type.
- **The real UI at rest**, a panel worth reading: a lifted **`ui`** scene; several panels and what each tells you: **`collage`**.
- **Cards** only for short statements: an intro, a chapter opener, a recap. Never a paragraph on a card.
- A command: **`terminal`**. Run the command for real first, in a scratch folder, and replay what it prints (its questions and defaults, its output); shorten long downloads, never invent output. A screen the person supplies: **`media`**. Anything else: **your own scene**.

**The tone sets everything else:**

| Tone | Pacing | Voice | Music | Motion | Palette |
|---|---|---|---|---|---|
| Warm / stakeholder | Calm, 2.2 words/s, a beat of air between ideas | Warm, reassuring (Sarah, George, Matilda) | Soft bed, low | Settles, eases out, few sounds | Brand colours, quiet backdrops (`gradient`, `mesh`, `grain`) |
| Playful | Bouncy, short lines | Bright, playful (Jessica, Laura) | Light, plucky | Pops, overshoot, the mascot acts | Full palette, `stickers`, `bokeh` |
| Technical | Even, precise; names things exactly | Clear educator (Alice, Eric) | Minimal or none | Diagrams build in order; no bounce | Restrained; `blueprint`, `grid` |
| Launch hype | Fast, `style: trailer`, `voice.speed: 1.1`, `pause: 0.3` | Confident (Sarah, Chris) | Energetic, `volume` 0.32, `duck: 3` | Snappy, kinetic type, short transitions | Loud accent, `sunburst`, `rays`, `stripes` |

**Present the plan for approval** before writing the script: audience, the one-sentence value, the beat table, tone, voice, music, palette, length and format, and the mascot if any (section 7). Ask only about what changes the video. When the person corrects a beat, apply the reason behind it to the rest of the plan, not just that beat.

**Then write the script in natural, human language for that audience**: how a person who knows the product would say it out loud to a colleague. Short sentences, concrete nouns, the product's own words for things. Not "Let's dive in", "seamlessly", "unlock", "empower", "In today's fast-paced world", "simply", "just", "easy", or a question followed by its own answer at every beat. Read each line aloud in your head; if nobody would say it, rewrite it.

## 3. Session

**A local app** (the person's dev server, a demo): add `serve: { command: "npm run dev", url: "http://localhost:3000" }` to the spec. probe and record start it in the spec's folder, wait until it answers, and stop it afterwards; if something already answers at that URL, they use it as is.

Public pages need no session: leave `profile` out (it defaults to the app's hostname). If the app keeps state in the browser (a canvas, a cart, a dismissed welcome screen), set `fresh: true` so every probe and recording starts from an empty profile; otherwise what a probe left behind shows up in the recording.

If the app needs sign-in, run `showhow login --profile <name> <app url> [other urls in the flow]` in the background and ask the person to sign in and close the window. Never type a password, read a one-time code, or automate sign-in. Every later command uses `profile: <name>` from the spec.

## 4. Discover the path

Write a spec with just `title`, `app`, `profile` (if signed in) and one step whose `do` is a `goto`, then explore:

1. `showhow probe <spec>`: read the ARIA snapshot and look at the screenshot (Read the png).
2. Pick the next action from what is actually there. Target by **role and accessible name**, exactly as the snapshot prints them (`{ role: link, name: Settings }`); fall back to `label`, `placeholder`, `text`, `testId`, then `css`.
3. Add it as a step, `probe --after <that step>`, repeat until the goal is on screen.

If Playwright MCP is available you may explore with it instead, but write every action you keep into the spec and re-verify with `probe`: the spec is what records.

Things that break discovery: links with `target=_blank` open a tab (follow it with a `waitForUrl` at the head of the next step). Menus open on hover or click: probe after opening them. Lazy content: `waitFor` it; a menu often opens before its items load (typing into its filter too early finds nothing), so `waitFor` an item (`{ role: option }`) first. Probe runs fast, so a race that passes in `probe` can still fail in `record`, and the reverse: re-run `probe` when a step fails once.

**Actions** (`do:`; `src/spec.ts` has the exact types). A target is `{ role, name }` (name is a case-insensitive substring unless `exact: true`), else `label`, `placeholder`, `text`, `testId`, `css`; `nth` picks a match other than the first.

| Action | Does |
|---|---|
| `goto: <url>` | Opens a page (off the clock at the head of a step) |
| `click: <target>` | Moves the pointer there and clicks, on the `sync` word |
| `hover: <target>` | Moves the pointer there (menus that open on hover) |
| `highlight: <target>`, `label:` | Rings it without clicking; the camera follows. Several in one step, each with its own `sync`, walk the ring across a screen |
| `highlight: <target>`, `style: circle \| underline \| arrow`, `color:`, `label:` | A hand-drawn callout instead of the ring: a loose loop, a quick double underline, or a swooping arrow, drawn on over 0.7 s from the `sync` word and riding the camera. `color` defaults to the accent; `label` is handwritten beside it. Use one per moment that matters (the field to fill, the number that changed), not on every highlight: the ring is the default |
| `type: <text>`, `into: <target>` | Types into the target, or into whatever has focus |
| `press: <key>` | A key or chord (`Enter`, `Escape`, `Shift+1`, `r`) |
| `drag: <target>`, `from:`, `to:` | Presses and drags: draw on a canvas, move a card, a slider. `from`/`to` are points in the target's box as fractions (`{ x: 0.25, y: 0.5 }`, default the centre); `to` may be another target |
| `scroll: <target>` | Scrolls it smoothly to the middle of the screen (do this before a far-down `click` or `highlight`, or the page jumps) |
| `wait: <s>`, `waitFor: <target>`, `waitForUrl: <glob>` | Off the clock at the head of a step; on it anywhere else |
| `lift: <target>`, `as:` | Copies an element for a scene (section 7) |

`sync` works on every action, keys and typing included: it starts on that word. The pointer moves to the centre of whatever it highlights, so tooltips and hover cards there will open: check the frames, and pick a target whose centre is calm if one covers what matters.

**Vertical (9:16).** `format: vertical` renders 1080×1920. **A vertical video is recorded for vertical, never cut from landscape footage.** The app is recorded at a narrow portrait viewport (440×541, shaped like the vertical window) unless the spec sets a portrait `viewport` (e.g. `{ width: 390, height: 844, scale: 3 }` for a phone), so the site uses its small-screen layout and each page fits the frame. Plan it as its own flow: probe the vertical spec and read that layout (menus behind a hamburger, filters in drawers, tables scrolling sideways, missing links), rewrite the steps for what is really there, and adjust the narration where the actions differ. The spec can `extends:` the landscape one and override those steps, or stand alone. Every page should fill the window and read without zooming.

## 5. Privacy and mock data

Everything on screen ends up in a video someone will post. Look at every probe screenshot for names, emails, phone numbers, account ids, chat history, API keys, internal URLs, customer data, and anything the brief said not to show (vendor names, unreleased screens). Then, in the spec:

```yaml
mock:
  text:                       # rewrite text anywhere it appears, even split across elements
    - { find: "Jane Doe", replace: "Alex Rivera" }
    - { find: "/[\\w.+-]+@[\\w-]+\\.[\\w.]+/", replace: "alex@example.com" }   # /regex/
  set:                        # pin one element's text or attribute
    - { selector: "img.avatar", attr: src, value: "https://i.pravatar.cc/80?img=5" }
  hide: [".billing-banner"]
  routes:                     # replace API responses: whole screens of believable fake data
    - { url: "**/api/agents", json: mocks/agents.json }
    - { url: "**/api/agents/:id", json: "mocks/agent-{id}.json" }        # :name captures, {name} picks the file
    - { url: "**/api/agents", method: POST, json: mocks/created.json }   # a "save" that never reaches the server
    - { url: "**/api/agents", json: mocks/agents-after.json, from: save } # only from step `save` on
    - { url: "**/api/auth/me", patch: { result: { user: { firstName: Alex } } } }  # real response, fields overridden
privacy:
  blur: ["nav .recent-chats"]  # last resort, when it can't be mocked
```

`json` routes never touch the network, reads or writes; only `patch` fetches the real response. A mocked endpoint with no fixture answers 404: it never falls through to real data. Fixture values may use `{{now-36m}}` / `{{date-3d}}` (relative to the recording, so "36 min ago" stays true), `{{params.id}}`, and `{{body.name}}` (the request's JSON). Writes are mocked only when `method` names them.

Prefer `routes`: `probe` writes `requests.json` with every JSON request the page made; copy one real response's **shape** into a fixture and fill it with fictional values, so the app renders mock data natively. Use `mock.text` for scattered strings (the signed-in name in the header). Re-probe and look at the screenshot: nothing real may remain.

## 6. Write the script

```yaml
title: Invite a teammate
app: https://app.example.com
profile: example
voice: { provider: elevenlabs, voice: XrExE9yKIg1WjnnlVkGX, language: en }
theme: { accent: "#6d5efc", background: "#0f1115" }
steps:
  - id: intro
    card: { kicker: Example, title: Connect Example to Claude, subtitle: About one minute. }
    say: In about a minute, Example will be one of Claude's tools.
  - id: settings
    title: Open Settings
    say: Start in Example and open Settings from the sidebar.
    do:
      - goto: https://app.example.com/
      - click: { role: link, name: Settings }
        sync: Settings
```

- **One step, one beat.** A step is a chapter, a guide heading and a screenshot; it is one row of the approved beat table.
- **Narration says what and why, in the app's own words.** Name controls exactly as labelled ("click **Add to Claude**"). Lead with the outcome when it isn't obvious. Two sentences at most per step.
- **`sync` the click to the word.** `sync: Settings` lands the cursor on Settings as the narrator says it.
- **Setup is off the clock.** A step's leading `goto` / `waitForUrl` / `waitFor` / `wait` run before it starts and are cut from the video, so loading is never on screen.
- **`highlight` instead of clicking** what must not be clicked. `label:` adds a tag to the ring.
- **Cards** for the intro, the outro, and steps that can't be recorded. An outro card with numbered `bullets` recaps the steps. `highlight:` paints title words in the accent; `image: <step id>` puts that step's key moment beside the text (default: the nearest recorded step; `false` for none). Card titles land word by word as the narration says them: a title in the narration's own words lands best.
- `zoom: 1` keeps the full screen; otherwise the camera follows targets on its own.
- **Chapters.** `chapter: Calls` on steps groups them; `card: { style: chapter, title: Calls }` makes a numbered section opener. Without `chapter`, every titled step is one.
- **Target what is visible.** Charts often carry an accessibility-only `table`; highlight the heading or the chart, not the hidden table.
- **Quote text with commas in `{ … }`.** In a YAML flow mapping an unquoted comma ends the value: `{ title: Who edited it, and why? }` becomes "Who edited it" plus a stray key. Quote it; the loader warns when it sees this.

**Voice.** ElevenLabs on **Eleven v3** (`eleven_v3`, the default), with one of ElevenLabs' **featured voices** (the stock library, `GET /v2/voices?voice_type=default`; never clone a real person's voice). Pick it for the tone and say which: Jessica (playful, bright, warm) `cgSgspJ2msm6clMCkdW9`, Matilda (knowledgeable, professional) `XrExE9yKIg1WjnnlVkGX`, Laura (enthusiastic, quirky) `FGY2WhTYpPnrIDTdsKH5`, Sarah (confident, reassuring) `EXAVITQu4vr4xnSDxMaL`, George (warm British storyteller) `JBFqnCBsd6RMkjVDRZzb`, Brian (deep, comforting) `nPczCjzI2devNBz1zQrb`, Will (relaxed optimist) `bIHbv24MWmeRgasZH58o`, Chris (charming, down-to-earth) `iP95p4xoKVk53GoZ742B`, Eric (smooth, trustworthy) `cjVigY5qzO86Huf0OWal`, Alice (clear British educator) `Xb7hH8MSUJpSbSDYk0k2`. v3 speaks other languages with the same voice (`language: es`) and reads audio tags (`say: "[excited] Meet Mossbit."`, `[whispers]`, `[laughs]`, `[curious]`…), kept out of captions and the guide; use them where a human narrator would.

**Several speakers.** A step's own `voice:` overrides the spec's (`voice: { voice: <id> }`; language and model are kept), one step per turn; YAML anchors keep the cast readable (`voice: &ana { voice: … }`, then `voice: *ana`). Give each speaker a clearly different voice and show who is talking: captions don't name the speaker.

**Matching a live agent.** Same voice id is not enough: set `model` and `settings` to what the product uses (e.g. `eleven_flash_v2_5`, `stability: 0.9`). For **Deepgram** Aura, `voice: { provider: deepgram, voice: <model, e.g. aura-2-celeste-es> }`: `showhow key deepgram --status` says whether a key is set; if not, give the person `node <root>/bin/showhow.js key deepgram` to run in their own terminal (same rules as the ElevenLabs key), or they set `DEEPGRAM_API_KEY`. Deepgram returns no word timings, so keep those lines short.

**Pace, music, pronunciation.** `voice.speed: 1.15` plays the cached audio faster at the same pitch, free; `pause: 0.3` shortens the silence after each line (default 0.6). `music: { prompt: "...", volume: 0.28 }` composes an instrumental bed with ElevenLabs Music (cached per prompt), or `music: { file: bed.mp3 }`; it ducks under the voice and the mix is normalised to -16 LUFS. Describe a steady bed (no build-ups, drops or vocals) unless the tone is launch hype. `voice.pronounce: { api.example.com: api dot example dot com }`: the script stays written, only the voice hears the spoken form.

**Other languages.** A translation is a small spec that `extends` the original and overrides by step id: `title`, `app`, `voice` (`language`, a native `voice`), each step's `title`/`say`/`card`, and per-action `sync`/`label` by position (`do: [{}, {}, { sync: servidor }]`). Objects merge key by key, lists **by position**, `null` deletes a key: an override can change a `goto` URL or a target's `name`, but cannot add or remove steps, actions or bullets. If a localized site needs a different path, make that translation a standalone spec. Narration lengths differ, so a translation is its own `make`.

**Every claim needs a source.** Separate what the product *does* from what you *suggest*:

- **How it works**: only what the app states or shows (UI text, help copy, empty states, public docs, behaviour you observed). Write these as plain facts.
- **Facts the person gives** ("we support 40 languages") and **machine-readable sources** (an MCP server's tool list, an OpenAPI file, a changelog) go under `facts:` with where they came from (`source: the person, 2026-10-23`); the guide lists them under *Sources*. Use them as given.
- **Suggestions** are your advice: in `guide:` put them in a labelled callout (`> **Suggestion:** …` / `> **Sugerencia:** …`); in narration, phrase them as advice ("a good habit is…").
- **Never claim outcomes** ("converts better", "most users") or numbers the person didn't give. Keep it about the product the person named.

**Video vs. written guide.** Narration stays short; a step's `guide:` (Markdown) goes only into `guide.md`: best practices, tables, examples, common mistakes.

**Several videos of one app.** Put `app`, `profile`, `mock`, `theme` and `music` in a base file without steps, and have each video `extends` it.

**Compression.** `render` writes a web-sized `<spec>.mp4` (x264 CRF 20, chapters kept) and keeps the master in `work/master.mp4`. For editing elsewhere: `--no-compress`, or `output: { compress: false }` (a number sets the CRF).

Show the person the step titles and narration before spending voice credits. Voice is cached per line, so later edits only regenerate what changed.

## 7. Motion graphics

Between recorded steps, scenes carry what a screen can't: the idea, the connection, the number, the real UI at rest, the host. They're HTML drawn frame by frame in the video's look, with sound on their beats. [/brag](https://github.com/latent-spaces/brag)'s rules apply: **show the real thing**, **specific not generic**, **readable** (≈0.3 s per word of settled text), **make it alive**. Every scene says one thing the narration is saying at that moment.

**Built-in scenes** (`scene: { html: "showhow:<name>", data: … }`; each file's header documents its data):

| Scene | For | Data (short) |
|---|---|---|
| `kinetic` | A hook, a chapter's thesis, a closing line | `lines: [{ text, accent, cue }]`, `sweep`, `kicker` |
| `ui` | A lifted piece of the real app, brought to life | `lift`, `items` (selector), `cues`, `draw` (SVG strokes), `marks: [{ text, cue, label }]`, `title` |
| `flow` | How things connect: inputs, core, outputs; or who calls whom, in order | `nodes: [{ id, label, sub, col, row, kind, cue }]`, `edges: [{ from, to, label }]`, `groups`, `packets: [{ from, to, cue, label? }]` (a dot or chip runs an edge on its cue), `focus` (the spoken node lights, the rest dim; on with packets). `mode: sequence` with `actors: [{ id, label }]`, `messages: [{ from, to, label, cue }]` draws lifelines and one arrow at a time |
| `iso` | What sits on what: an architecture, tiers, a stack; real UI as a layer | `layers: [{ label, sub, lift \| image, cue }]` (bottom first), `explode: { cue, gap }`, `grid` |
| `stats` | 2-4 numbers that count up | `items: [{ value, suffix, format: duration, label, sub, cue }]`, `note` |
| `chart` | One chart, large: bars that grow, a line that draws on, a donut that sweeps in; one bar, point or segment singled out | `kind: bar \| line \| donut`, `series: [{ label, value, cue }]` (line: `points: [{ x, y }]`, `second`), `unit`, `highlight: { label, cue }`, `note` |
| `icons` | 2-6 features or steps as animated sticker icons, each landing as it is named | `items: [{ icon, label, sub, motion, cue }]`, `columns` |
| `capabilities` | "What you can do with X", in columns | `columns: [{ title, badge, cue, items }]`, `footer` |
| `collage` | "What you learn here": 2-4 real panels, each labelled | `items: [{ lift, label, cue }]`, `title`, `retint: [fromHue, toHue]` |
| `character` | The mascot speaks the step: alone, beside a lifted panel it points at, or beside a wordmark | `mood`, `enter`, `exit`, `beside: { lift }`, `do: [{ act, cue, at }]`, `word`, `line`, `lineCue` |
| `media` | A screen or clip the person supplied | `src`, `blur`, `focus: { x, y, w, h, label, cue }` |
| `terminal` | A command run in a terminal: typed, answered, output streaming | `window`, `lines: [{ cmd \| ask+answer \| out+tone \| progress+seconds \| blank, cue }]`, `cps` |
| `particles` | A wordmark or logo that assembles from a cloud of dots on its cue (an opening, a reveal, a sign-off) | `text` \| `svg` (path `d`, `viewBox`) \| `image`, `cue`, `morphTo`, `morphCue`, `line`, `lineCue`, `color` |

`cue` is a word from that step's narration: the element lands when it's spoken. Use cues: they make a scene feel directed instead of slid in.

**Lift the real UI.** Add `{ lift: <target>, as: <name> }` to any recorded step (off the clock). It copies that element as shown (mocks applied), with computed styles, pseudo-elements, images and fonts inlined, into `capture/lifts/<name>.html`; `probe` writes lifts to `probe/lifts/` so you can design with them before recording. It's the strongest material you have. Pick panels that explain something on their own; `container: true` lifts the card around a heading. For the **customer's side** (a public page, a checkout, a widget), lift at the viewport it's used at: a small spec with `viewport: { width: 390, height: 844, scale: 3 }`, run `probe`, copy `probe/lifts/<name>.html` next to the spec and pass the path (`lift: lifts/x.html`). Don't fake what you can't record (a live call, a payment); show the moment around it.

**Screens you can't reach.** If a beat needs a screen you can't or shouldn't record (a mobile app, a plan this account lacks, a real payment or sent email), ask the person for it precisely (which screen, what state, at least 1600 px wide, saved in `shots/`), **look at it before using it**, blur anything private in `media`, and say what you blurred.

**The brand, in full** (`theme`): `background`/`background2`, `accent`, `text`, `font` and `headingFont`, `palette` (as `--palette-1…` in scenes), `fonts` (the @font-face file), `character` (the mascot, below). `probe` prints `brand:` and writes `fonts.css`: copy what's right into `theme` (and `theme.app` for scenes that match the product), check it against the screenshot. A light brand gets a light video: set `background` light and `text` dark and everything follows; `onAccent` picks text on the accent. Lifted panels keep the app's colours: `retint: [fromHue, toHue]` on `collage` (or `kit.retint(el, range)`) moves them to the accent. `render` and `showhow scene` warn about **colours outside the palette** and **text too faint to read**; fix the scene or, if the colour is meant, add it to `palette`. In your own scenes use the shared tones `var(--soft)`, `var(--muted)`, `var(--line)`, `var(--surface)` (mixed from the text colour), never greys mixed from white. Use photography the licence allows (credit it in `assets/CREDITS.md`) and real-looking marks for fictional brands; never a real brand's product or a real person's face for a fictional one.

### The mascot

A brand video should feel like the brand. If the brand has a **mascot or characters, use them**: draw them from the same source the product does (its SVGs, its illustration set) in your own scene, and make them act: enter with weight, react, speak the narration (`kit.lipsync`). See `examples/mossbit`.

If it has none and the tone welcomes one (playful, warm, a tutorial host), **derive one** with `theme.character`, our own rig:

```yaml
theme:
  character: { name: Pip, body: blob, eyes: oval, brows: true, accessory: sprout, arms: true, feet: true }
```

- **Body** echoes the logo's geometry: `round` (a round mark), `blob` (soft, organic), `pill` (tall, friendly), `drop` (a drop or a flame), `box` (square marks, tools).
- **Three or four shapes and a face**, nothing more: a body, an accessory, arms and feet. The body is the accent, the ink the text colour (or the background, whichever reads on the body); `colors: { body, accent, ink }` overrides.
- **One domain accessory**: `sprout` (growth, nature), `antenna` (signals, devices, AI), `headset` (support, calls, voice), or `none`.
- **Preview it** with `showhow character <spec>` (a sheet of every mood at rest and mid-gesture) and **get the person's approval** before it appears in a video.

Use it as a **host**, not a decoration. **At most one gesture per sentence**; between gestures it breathes, blinks and sways on its own.

- **The narrator, across the whole video (prefer this when a video has a mascot)**: `host: { corner: br, except: [scan] }` at the top of the spec (beside `theme`). The mascot stands in its corner on **every** step, recorded, scene and card: it drops in once at the start, stays through transitions (it is above them, never in the picture that moves), and waves and hops out at the end. It speaks the narrator's lines; on a step with its own `voice` (a customer, a real agent) it shuts its mouth and turns to listen. It points at highlights on recorded steps and idles over scenes. `except` leaves it out of steps where **someone else is the focus** (another character, a real person or agent speaking at length) or where **a scene features the mascot large**; it hops out before them and back in after. Scenes that draw it themselves (`showhow:character`, or a scene whose file or local scripts call `character(`) leave it out on their own; a scene that draws it any other way needs `except`. Per step, `character: { mood }` sets its face from there, `point: false` keeps it still, and `corner:` moves it (it hops out and back in, so switch corners at an exception when you can). Cards make room for it (the product shot moves up, or the text with `bl`). The layout check fails if it covers a highlight, card text or screenshot, or a scene's text or pictures: leave its corner free in your scenes, switch `corner`, or except the step.
- **A host beat**: `showhow:character`, e.g. `data: { mood: happy, beside: { lift: checklist }, do: [{ act: wave, cue: Hi }, { act: point, cue: checklist }, { act: proud, cue: release }] }`. Acts: `wave`, `point` (at the lift, or a selector in it with `at`), `nod`, `think`, `celebrate`, `shrug`, `listen` (turned in, mouth shut, while someone else talks), or a mood. Moods: `neutral`, `happy`, `curious`, `surprised`, `proud`. Entrances and exits: `drop`, `pop`, `slide`, `hop`.
- **Over a few recorded steps only** (no `host`): `character: { corner: br }` on a step stands it ~200 px tall in that bottom corner, feet just above the captions. Consecutive steps with `character` share one: it drops in when the run starts, idles (breathes, blinks, speaks the narration), points at each highlight as it lands (its `sync` word; arm and eyes on the ring wherever the camera shows it) then looks back at the viewer, and waves and hops out when the run ends. `point: false` keeps it from pointing; `mood:` sets its face from that step. **Give it a run of consecutive steps** (a section it guides, 2-4 steps), never scattered single steps: one-step appearances read as popping in and out at random. The steps should have highlights for it to point at. The layout check fails if its body covers the ring: switch `corner` to `bl` (a corner change starts a new run).
- **In your own scene**: `const c = kit.character(el); c.enter(tl, 'drop', 0.1); c.say(tl); c.do(tl, 'wave', at('hello')); c.point(tl, target.getBoundingClientRect(), at('here')); c.mood(tl, 'happy', t); c.exit(tl, 'hop', t)`.

### Transitions

Left alone, steps dissolve over page loads and onto or off cards and scenes, and cut from one scene to the next. A step's `transition:` sets how it comes in from the step before: `transition: push`, or `transition: { type: push, dir: up, duration: 0.6 }` (seconds, from the step's start; a step shorter than that shortens it). The step before is held as a still picture while it goes.
- `match` for continuity, between two scenes: `{ type: match, from: ".node.core", to: "#world > .nw:nth-of-type(2) > .node" }` flies the `from` element of the scene before (as it is left) onto the `to` element of this one, while the scenes cross; the landing element stays hidden until the box arrives. The box lands where `to` sits once the scene has settled (late in the step), so `to` should hold still in place by then and not move away after its entrance. Pick selectors with `showhow scene` and the scene's DOM.
- `push` for sequence (the next thing in a row): both frames slide together, the old one out ahead. `dir` is the way they travel: `left` (default), `right`, `up`, `down`.
- `wipe` for a chapter change: an accent panel sweeps across and the next step comes out behind it. `dir` is the panel's way (default `right`).
- `zoom` for going a level deeper: the old frame swells and fades, the new one settles up from 0.94.
- `cut` for energy: a hard cut, no dissolve (on a page load too).
- `fade`: a dissolve; between two scenes or cards, where the default cuts, a real crossfade.

Use one or two types in a video, not one of each: a transition carries meaning only when it repeats. The incoming step starts with its own entrance, so a push or wipe into a scene shows it building as it arrives.

### Backdrops

Cards and scenes sit on a backdrop. `aurora` (the default) is a starting point, not a style: pick one that fits the tone, per video (`theme.backdrop`) and, when a beat calls for it, per step (`backdrop:`). Built-ins, all in the theme's colours:
- calm fields: `gradient`, `mesh`, `grain`, `sky`, `solid`
- flowing: `aurora`, `waves`, `liquid`, `plasma`, `lava`
- light: `rays`, `spotlight`, `sunburst` (reveals), `bokeh`, `stars`
- structure: `grid`, `blueprint`, `topo`, `cells`, `dots`, `stripes`, `rings`, `scanlines`

Beyond them, anything that draws: `{ shader: brand/x.frag }` (write only `void main(){ … gl_FragColor = … }`; uniforms `t`, `res`, `bg`, `bg2`, `acc`, `c1`-`c4`; `n()`, `fbm()` noise; see `examples/mossbit/brand/dappled.frag`), `{ react: …, props }`, `{ hyperframes: …, vars }`, or `{ html: scenes/bg.html }`.

### Libraries: use their code, don't redraw it

Scenes and backdrops run on a **virtual clock**: showhow controls `requestAnimationFrame`, `performance.now`, `Date`, timers, CSS and Web Animations, and seeds `Math.random`, so a library's own code renders frame-exactly. Install components with `showhow add` into `vendor/` next to the spec:
- **React Bits** (https://reactbits.dev: backgrounds such as Silk, Iridescence, Threads, Beams, Galaxy, Hyperspeed; text animations such as SplitText, BlurText, ShinyText, CountUp). `showhow add reactbits:Silk`; use as `backdrop: { react: …, props }` or `scene: { react: …, props }`. Browse with `gh api repos/DavidHDev/react-bits/contents/src/content/Backgrounds --jq '.[].name'`.
- **HyperFrames** (https://hyperframes.heygen.com/catalog: transitions, kinetic type, lower thirds, callouts, charts, device mockups). Search with `npx hyperframes catalog <words> --json`, install with `showhow add hyperframes:<name>`, use as `scene: { hyperframes: …, vars }` or a backdrop. Blocks are 1920×1080; check one in vertical first.
- **motion.dev** (preloaded as `Motion`): springs and inertia; drive one from the timeline with `kit.motion(tl, controls, at)`.
- **GSAP 3** (preloaded, with DrawSVG, MotionPath, MorphSVG, SplitText, CustomEase): the timeline your own scenes return.
- **Any npm library**: `<script type="module">import * as THREE from 'https://esm.sh/three@0.170.0'</script>`, pinned.

Licenses travel with the code: React Bits is MIT + Commons Clause (use in the person's video; don't resell the component), HyperFrames Apache-2.0, motion.dev MIT. The built-in stickers (fun-isometric, Kelvin Adithya), `kit.iso` (anatomy) and the `iso` scene's technique (iart.ai) are MIT; their notices are in the source files. Say which components a video uses when you deliver it.

### Your own scenes

When no template fits (a before/after, a timeline, a state machine), write `scene: { html: scenes/x.html, data: … }` next to the spec:

```html
<script>
  window.showhowTimeline = async ({ data, duration, at, gsap, kit, theme }) => {
    const tl = gsap.timeline();          // build everything once; the render seeks it to each frame
    await kit.ready();                   // fonts and images loaded: measure layout after this
    tl.from('.title', { y: 30, opacity: 0, filter: 'blur(12px)', duration: 0.9, ease: 'expo.out' }, 0.2);
    tl.from('.row', { y: 18, opacity: 0, stagger: 0.09, ease: 'back.out(1.6)' }, at('ventas', 1.5));
    kit.sfx(at('ventas', 1.5), 'pop');   // pop tick select toggle slide reveal thud success drop hover, or a file
    return tl;
  };
  // A <video> in a scene: seek it every frame so it stays in sync (the stage awaits this).
  window.showhowFrame = async (t) => { video.currentTime = t; await new Promise((ok) => video.addEventListener('seeked', ok, { once: true })); };
</script>
```

The kit (`kit.…`):
- `lift(name)`: the lifted element; `asset(path)`: a file next to the spec; `retint(el, [fromHue, toHue])`
- `count(el, from, to)`, `typeOn(el, text)`: tweens for the timeline
- `lipsync(tl, ({ mouth, talking, blink }) => …)`: drive your own character's mouth from the narration
- `character(el, look?)`: the rig (section above); `characterMoods`, `characterActs`, `characterMoves` list its options
- `sticker(el, 'trophy', { motion: 'hop', at })`: an animated sticker icon; `stickerIcons`, `stickerMotions`
- `particles(el, { from, to, motion, at, duration, box })`: a word, SVG path or picture as dots that `assemble` from a seeded cloud, `morph` into `to` or `scatter`, shimmering while held; `from`/`to` are `'text'`, `{ text, font }`, `{ svgPath, viewBox }` or `{ image }`; create after `kit.ready()`, `await p.ready`, size `box` to `p.aspect()`
- `iso.draw(parts, { width, height, explode })` → `{ svg, anchors }`: a small isometric object from `slab` and `cylinder` parts, shaded and depth-sorted; it fits the object as posed, so the view pulls back as it explodes (`fit: 'exploded'` holds the frame)
- `burst(age, rise, fall)`, `settle(age, seconds, from, to)`, `smooth(a, b, x)`; eases `'EASY' 'POP' 'SNAP' 'OUT'`

Measure layout only after `await kit.ready()` and before creating `from()` tweens (they pose elements at their start state immediately). Tween `filter` with `fromTo` from an explicit start (from `none` it flashes black). When two steps use the same scene back to back, start the second where the first ended (a match move). Anything that moves on its own (a library's loop, CSS animations, `Math.random()`) runs on the virtual clock, the same on every render. `npm run determinism -- <spec> <step>` (in the showhow repo) draws a scene in order and shuffled and compares the frames.

### Motion that reads well

- Entrances ease out (`expo.out`, `back.out(1.6)`); exits ease in; camera moves are linear. Objects pop by scale (with overshoot), not by opacity alone.
- Stagger clearly shorter than the move it offsets (≈0.09 s for 0.5 s). Sequential things stagger; things that already exist arrive together. The focal element never waits.
- **Never frozen**: one slow continuous move per scene (a 3-5% push, a drift, an idle loop). `showhow scene` and `render` warn when a scene's foreground doesn't change for more than 2.5 s (0.6 s with `style: trailer`).
- **Fill the frame**: one idea, large. Content should take about half to two thirds of the safe area; `showhow scene` and `render` warn under 35%.
- Counters ease out and never pass their value; digits are tabular. Numbers build to a crescendo, the biggest last. At most 3 features.
- Sound: one quiet effect (0.15-0.3) per meaningful arrival, never on every word.
- Story arc for trailers and launches: the problem (~20%), how it works (~45%), the payoff; open on the problem or the promise, not the logo. Narration at ~2.3 words per second; about 6 words on screen per beat.
- One thing per place on screen; transitions short and of one type for the whole video; only the end card may hold still.

**Layout like a slide**: large type, inside the title-safe area and above the bottom 190 px (captions; in vertical, text 120 px from the top and above y = 1520). Your own scenes use `innerWidth`/`innerHeight` (or `@media (max-aspect-ratio: 1/1)`) so they work in both formats. `render` checks every scene settled and refuses to continue if text leaves the safe area, collides, is clipped, sits under the captions, or the scene shows nothing. **Check each scene alone first**: `showhow scene <spec> <step>` writes a sheet of eight stills across its narration (real word timings, real lifts), lists its sounds and runs the checks. Read the sheet: mid-motion frames matter as much as the settled one.

## 8. Make it, then look at it

`showhow make <spec>`. Then pull stills from every step (`ffmpeg -ss <t> -i <spec>.mp4 -frames:v 1`; `chapters.txt` has each step's start) and look at them. Check: the right thing is on screen when it is named, the camera is on the action, nothing private shows, captions don't cover the thing being clicked (if they do, change the step's `zoom`), cards are readable, each beat uses the tool the plan gave it. In vertical, every page fills the window and reads without zooming. Fix the spec, re-run.

If a target is not found during `record`, the UI differs from discovery (a modal, a new deploy, a slower load): `probe --after` the previous step and adjust.

## 9. Deliver

Everything is in `showhow-output/<spec name>/`:

- `<spec>.mp4`: 1920×1080 (or 1080×1920), narration, click and key sounds; named after the spec file, or `output: { name }`
- `<spec>.srt`, `<spec>.vtt`: word-timed captions
- `chapters.txt`: paste into a YouTube description (first at 0:00, each ≥ 10 s); chapters are also embedded in the MP4 and in `chapters.vtt`
- `guide.md` + `guide/*.png`: the written version, one screenshot per step with the target ringed
- `poster.jpg`: the intro card settled, beside the key moment; `poster:` in the spec overrides its text or image

Tell the person where they are, the length, and anything you did not show (mocked data, highlighted-not-clicked steps). **List every suggestion you wrote** (narration and guide) and every invented line (hook, tagline), so they can keep, change or cut each before sharing. Offer: another voice or language (translate the `say` lines, change `voice`, run `make`: the recording is re-paced to the new narration), a vertical cut, or re-recording after a UI change (`record` + `render`).
