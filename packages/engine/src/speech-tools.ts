import { FALLBACK_VOICE, MAX_SPEECH_INPUT_CHARS, ProviderError, type SpeechVoice } from "@agenteschat/providers";
import { type ArtifactDeps, createFileArtifact } from "./artifacts";
import { accountablePerson, runAuthorityById } from "./authority";
import { BudgetExceededError, PersonLimitError } from "./errors";
import type { ModelGateway } from "./gateway";
import { replyThreadOf } from "./runs";
import type { ToolDefinition, ToolOutput, ToolSource } from "./tools/types";

/**
 * `generate_speech` (speech out): text spoken by the workspace's speech AI, posted on the agent's reply as an MP3
 * that plays in the chat (a file in the Drive, like its pictures). Made through the Model Gateway while the agent
 * waits: its budget, the person behind its run, one usage row of kind `speech`. Offered only where the workspace has
 * a speech model.
 */

/** The most one call may take. */
export const SPEECH_CALL_TIMEOUT_MS = 120_000;
/** Voices named in the tool's description, at most. */
const VOICES_LISTED = 40;
const VOICES_TTL_MS = 5 * 60_000;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const refused = (content: string): ToolOutput => ({ content, isError: true });

/** A clip's file name from its text: `the-build-is-green.mp3`. */
function clipName(text: string): string {
  const slug =
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+/, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "speech";
  return `${slug}.mp3`;
}

/** The clip's title: its first words. */
const clipTitle = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 59).trimEnd()}…` : flat;
};

/** The voice asked for, by id or by name (any case), else the endpoint's first, else `FALLBACK_VOICE`. */
export function pickVoice(asked: string, voices: readonly SpeechVoice[]): string {
  // A model that fills every field writes "default" for the voice it was told to leave out.
  if (asked && !/^(default|auto|none)$/i.test(asked)) {
    const lower = asked.toLowerCase();
    return voices.find((v) => v.id === asked || v.name.toLowerCase() === lower)?.id ?? asked;
  }
  return voices[0]?.id ?? FALLBACK_VOICE;
}

export interface SpeechToolDeps {
  artifacts: ArtifactDeps;
  gateway: Pick<ModelGateway, "generateSpeech" | "availableSpeechModels" | "speechVoices">;
}

export function createSpeechToolSource(deps: SpeechToolDeps): ToolSource {
  const voiceCache = new Map<string, { at: number; voices: SpeechVoice[] }>();
  const voicesOf = async (orgId: string, model: string) => {
    const key = `${orgId}:${model}`;
    const hit = voiceCache.get(key);
    if (hit && Date.now() - hit.at < VOICES_TTL_MS) return hit.voices;
    const voices = await deps.gateway.speechVoices(orgId, model);
    voiceCache.set(key, { at: Date.now(), voices });
    return voices;
  };

  const generateSpeech = (models: string[], voices: SpeechVoice[]): ToolDefinition => ({
    name: "generate_speech",
    description: [
      "Speak text aloud with the workspace's speech AI: the clip goes on your reply as audio people play in the chat (an MP3 file in the Drive), paid from your budget. Use it when someone asks you to say something out loud, read something aloud, or send a voice message; write the text as it should be heard (no markdown, no code, no links).",
      voices.length
        ? `Voices here: leave voice out for the default (the first); name one only when a person asks for that voice: ${voices
            .slice(0, VOICES_LISTED)
            .map((v) => (v.name === v.id ? v.id : `${v.name} (${v.id})`))
            .join(", ")}.`
        : "This endpoint lists no voices: name one only when a person gives it.",
      `Models here: ${models.join(", ")} (the first is the default).`,
    ].join("\n"),
    scope: "drive:write",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", minLength: 1, maxLength: MAX_SPEECH_INPUT_CHARS },
        voice: {
          type: "string",
          minLength: 1,
          maxLength: 100,
          description: "Only when a person asks for a voice; left out, the default one speaks.",
        },
        model: { enum: models },
      },
      required: ["text"],
      additionalProperties: false,
    },
    describe: (input) => ({ title: "Speak", detail: str(input.text).slice(0, 200) }),
    async execute(input, ctx) {
      const text = str(input.text);
      if (!text) return refused("Say what to speak.");
      const model = str(input.model) || models[0];
      if (!model || !models.includes(model)) return refused(`Use one of: ${models.join(", ")}.`);
      const voice = pickVoice(str(input.voice), await voicesOf(ctx.orgId, model).catch(() => []));
      const actor = {
        type: "agent" as const,
        agentId: ctx.agentId,
        channelId: ctx.channelId,
        threadId: replyThreadOf(ctx),
        runId: ctx.runId,
      };
      const limit = AbortSignal.timeout(SPEECH_CALL_TIMEOUT_MS);
      const signal = ctx.signal ? AbortSignal.any([ctx.signal, limit]) : limit;
      try {
        const personId = accountablePerson(await runAuthorityById(ctx.db, ctx.orgId, ctx.runId));
        const out = await deps.gateway.generateSpeech({
          orgId: ctx.orgId,
          agentId: ctx.agentId,
          personId,
          runId: ctx.runId,
          request: { model, input: text, voice },
          signal,
        });
        const file = await createFileArtifact(deps.artifacts, actor, ctx.orgId, {
          title: clipTitle(text),
          name: clipName(text),
          bytes: out.audio,
          contentType: out.mediaType,
        });
        return {
          content: `Spoke it in the voice ${voice} with ${out.model}: the clip is on your reply, where people play it (file id ${file.id}). Don't repeat the text at length: people hear it.`,
          data: { artifacts: [{ id: file.id, version: file.version, title: file.title }] },
        };
      } catch (error) {
        if (error instanceof BudgetExceededError)
          return refused("Your budget for this month is spent: no clip was made.");
        if (error instanceof PersonLimitError)
          return refused("The person behind this run is over their limit: no clip.");
        const why =
          error instanceof ProviderError ? error.message : error instanceof Error ? error.message : String(error);
        return refused(`No clip was made: ${why}`);
      }
    },
  });

  return {
    name: "speech",
    async tools(ctx) {
      // Offered only where the workspace has a speech model: elsewhere it could only fail.
      const models = await deps.gateway.availableSpeechModels(ctx.orgId).catch(() => [] as string[]);
      const first = models[0];
      if (!first) return [];
      return [generateSpeech(models, await voicesOf(ctx.orgId, first).catch(() => []))];
    },
  };
}
