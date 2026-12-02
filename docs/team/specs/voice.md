# Voice: agent voices, read-aloud and voice mode

- Status: Draft for team review
- Date: 2026-12-02
- Branch: `feat/voice` (integration). Upstream-bound work goes on `upstream/<topic>` branches (see `TEAM.md`).

## Goal

**Voice mode:** a person sends a voice message to an agent, and the agent's reply is spoken back in that agent's own
voice, automatically. Underneath it:

- every agent has a voice;
- any agent message can be played aloud (read-aloud);
- the workspace chooses the speech service: OpenRouter's speech models (including Mistral Voxtral and Gemini), or
  its own OpenAI-format endpoint (a self-hosted Kokoro, Speaches or LocalAI, or a proxy in front of another service).

**Non-goals for now:**
- live calls (full duplex): there is no calls code, and a self-hosted server needs only Postgres;
- voice cloning inside the app;
- telling agents that a message was spoken. ADR 0100 requires an eval first.

## What exists today (upstream, 2026-12-02)

| Piece | Where | Notes |
|---|---|---|
| Voice messages, speech to text | ADR 0100, `packages/adapters/src/speech.ts`, `packages/engine/src/voice.ts` | Server-level `SpeechEngine` chain, server key, clips kept 90 days |
| Local speech helper | `tools/speech-helper`, `.github/workflows/speech-helper.yml` | Rust and sherpa-onnx, **speech to text only** |
| Audio files play inline | #1223 | The voice-message player plays any audio file |
| Images through the gateway | ADR 0197 | The template: catalog, provider method, gateway method, usage kind, tool |
| Video through the gateway | PR #1239 (open) | Same template. Its audit lists **"Speech out: Not yet"**, next after video |
| Speech output | none | No text-to-speech code anywhere |

Upstream's stated shape (#1239): speech out goes "through the Model Gateway like pictures: the agent's budget reserved
before the call, one usage row with its cost after", in **one PR per capability**.

## Design: three upstream PRs, one capability each

```mermaid
flowchart LR
  A["A: speech out<br/>gateway + generate_speech"] --> C["C: agent voices<br/>+ Play"]
  C --> D["D: voice mode<br/>(autoplay)"]
```

| PR | Capability | Migration |
|---|---|---|
| **A** `upstream/speech-out` | Speech out through the Model Gateway with one OpenAI-format speech call (OpenRouter and the workspace's own endpoint), and a `generate_speech` tool whose audio is a Drive file on the reply | `usage_kind` adds `speech` |
| **C** `upstream/agent-voices` | Each agent's voice, and Play on agent messages, made on demand sentence by sentence and shared by every listener | `agents.voice` (jsonb), table `message_speech` |
| **D** `upstream/voice-mode` | A reply to my voice message plays automatically on the device that sent it | none (`ChatPrefs` is jsonb) |

**Offered, built only if the maintainers want it:**
- a native Gemini adapter;
- a direct Mistral key, as a provider PR like #291 (Command Code).

**Later:**
- agents told that a message was spoken;
- streaming speech (Mistral's realtime WebSocket);
- ElevenLabs.

### A: speech out

- **`packages/providers/src/speech.ts`** (like `images.ts`):
  - `SPEECH_CATALOG`: OpenRouter's speech models, cost as reported; the workspace endpoint, free by default;
  - request and result types;
  - `maxSpeechCostNanoUsd`.
- **One OpenAI-format call:** `{model, input, voice, response_format}` in, raw audio out.
  - Used by `openrouter.ts` (`/api/v1/audio/speech`) and `custom.ts`. The custom endpoint goes through
    `bounded`, the net-guarded fetch (ADR 0210).
  - `types.ts` gains optional `generateSpeech?` and `listVoices?`; the fake in `fake.ts` gets both.
- **`engine/src/gateway.ts`:** `generateSpeech` and `availableSpeechModels`, copied from `generateImages`:
  - checks the workspace's standing and the person's limit (ADR 0141);
  - reserves budget at the worst case;
  - resolves the key for the speech model's provider;
  - writes one usage row of kind `speech`. A failure settles at what was billed.
- **`generate_speech` tool:** `engine/src/speech-tools.ts`, registered in the server and in `access.ts`.
  `GET …/speech/models` returns the models and their voices.
- **Client and i18n:** activity and work-line labels, `ToolCalls.tsx` on the web and the phone, and every locale
  file.
- **Docs:**
  - a new ADR, "Speech out through the Model Gateway", amending 0012 and 0018;
  - a `SELF_HOSTING.md` note that agents' text goes to the speech service.
- **Tests:** PGlite with the fake provider. Budget reserved, one `speech` row, failure settled, the custom endpoint
  guarded.

### C: agent voices and Play

- **`agents.voice` jsonb `{model, voice}`.** The voice is free text, so preset, saved and custom-endpoint voices
  all work. With none set, the workspace's first speech model and its default voice are used.
  - It follows the path of `mediaReplies`: server schemas, client types, web agent settings, phone agent edit.
  - The picker plays a sample.
- **`engine/src/speakable.ts`** (pure, unit-tested):
  - **Cleaning:** drops code blocks and tables; keeps link text; reduces bare URLs to their host; turns mentions
    into names; strips markdown and emoji; caps at about 2,500 characters, ending at a sentence.
  - **Segments:** the first one short (about a sentence), the rest under about 800 characters.
- **On demand, segment by segment:**
  - `POST …/messages/{id}/speech` returns the voice and the number of segments.
  - `GET …/messages/{id}/speech/{n}` makes segment *n* on its first request.
  - Each segment is cached in the blob store under sha256(text, model, voice, format) and recorded in
    `message_speech`, which keeps the voice-clip retention.
  - The client fetches *n+1* while *n* plays.
  - Only what is heard is paid for, and a second listener costs nothing.
  - Each segment is a small complete MP3, so no client needs streaming playback.
- **Who pays:** the message's agent's budget, with the listener as the person behind the call. Play is rate-limited
  per person. It is kept apart from `voice_clips`, whose fair-use minutes count people's recordings.
- **UI:**
  - Web: Play in the message's "…" menu and as a hover button, with an inline player that shows Preparing, then
    Speaking, then Replay.
  - Phone: the message's action sheet and an inline player, with the agent's name shown in Now Playing.

### D: voice mode

- **Setting:** `ChatPrefs.speakReplies` takes `off` (the default), `spoken` (replies to my voice messages) or
  `always` (in DMs with agents).
- **The trigger is on the client.** A reply that arrives to a take this device sent in the last ~10 minutes plays
  C's segments when:
  - the conversation is open;
  - the person is present (ADR 0084, 0228);
  - nothing else is recording or playing.

  Otherwise a Play badge shows. No server job, no new event, nothing spent on replies nobody hears.
- **Web:**
  - One audio element is unlocked inside the send gesture and reused through `claimPlayback`.
  - `play()` is called before any `await`.
  - `navigator.audioSession.type = "playback"` is set where the browser supports it.
  - If the browser refuses, a one-tap "Play reply" pill shows.
- **Phone:**
  - Silent-mode playback, and recording mode reset after the take so the reply doesn't come out of the earpiece.
  - Foreground only, and never from a push.
- **Several replies:** first in, first out, at most 3, dropping any older than 2 minutes. Typing, recording or Play
  stops the queue.

## Providers (checked 2026-12-02)

| Service | Request shape | Formats | Voices | Price | Source |
|---|---|---|---|---|---|
| OpenRouter `/api/v1/audio/speech` | OpenAI format, raw audio back, `X-Generation-Id` header | `mp3`, `pcm` (default), `wav` (Gemini only; Gemini has no `mp3`) | Per model, from `/api/v1/audio/speech/models` | Per model, reported by OpenRouter (Voxtral TTS about $16 per 1M characters, *unverified*) | openrouter.ai/docs/guides/overview/multimodal/tts |
| Mistral direct `/v1/audio/speech` | `voice_id` in, base64 `audio_data` JSON out (not OpenAI format) | mp3, wav, pcm, flac, opus | 36 Voxtral 3 presets, one language each *(unverified)*; saved and cloned voices | about $13 per 1M characters *(unverified)* | docs.mistral.ai/studio/audio/text-to-speech |
| Gemini TTS | Gemini API | WAV or PCM at 24 kHz *(unverified)* | Preset voices | $9 per 1M audio tokens, **$18 from 2027-01-01** | cloud.google.com/text-to-speech/pricing |
| OpenAI `/v1/audio/speech` | The reference format | | | **Every model shuts down 2027-01-06** (replacement only through Realtime) | developers.openai.com/api/docs/deprecations |
| Self-hosted (Kokoro-FastAPI, Speaches, LocalAI) | OpenAI format | mp3 and others | Model-specific; Kokoro and LocalAI list voices | Own compute | Each project's README |

OpenAI is left out of A, because it retires five weeks from now.

## Questions for the maintainers (the upstream issue)

1. May speech land before video (#1239), and is one OpenAI-format call (OpenRouter plus the workspace endpoint)
   enough for the first PR?
2. Do you want a native Gemini adapter, or a direct Mistral key?
3. Can Play's audio live in `message_speech` outside the Drive, made on demand by segment?
4. May Play be charged to the agent's budget, with the listener's own limit applied?
5. `agents.voice` as a free-text voice: acceptable?
6. Should voice mode be client-side, in `ChatPrefs`?
7. Which ADR numbers should we use?

## How we work on it

1. **Spec:** this file is reviewed in a PR into `feat/voice`.
2. **Upstream issue:** drafted from this spec on upstream's feature-request form, read by the team, then posted.
3. **Meanwhile, no-regret prep:**
   - live checks of the providers;
   - a prototype of `speakable.ts`;
   - an autoplay test page in Safari and on an iPhone.
4. **Building:** A, then C, then D, each on an `upstream/*` branch cut from a freshly synced `main`.
   - Commits are made by a person (the CLA check reads every author); agents review and track.
   - Each branch is merged into `feat/voice` with the `migration-ok` label and tested on a throwaway database.
5. **Production** stays on upstream images until the team decides.

## Verification

- **Every PR:** `bun run ci:local` passes. New tests cover the budget and usage row, shared segments, the cleaning
  rules, and the voice fallback.
- **A:**
  - live against a local Kokoro-FastAPI and OpenRouter;
  - `generate_speech` posts an MP3 that plays on the web and the phone;
  - Usage shows `speech`.
- **C:**
  - Play on a long reply starts within about 2 s;
  - code isn't read;
  - a second listener makes no new provider call.
- **D:**
  - A voice message to an agent in a DM, from desktop Chrome, Safari and an iPhone: the reply plays once, only on
    the sending device.
  - Typing stops it; two replies play in order; a refused autoplay shows the pill.
