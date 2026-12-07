import { type Endpoint, ProviderError } from "./types";

/**
 * Speech out (agents' voices): text an agent wrote, spoken by the workspace's speech AI. Like pictures (ADR 0197) it
 * goes through the Model Gateway: the agent's budget is reserved before the call and one usage row of kind `speech`
 * records it. Pure data and helpers, plus the one call every OpenAI-format speech API takes (`POST /audio/speech`:
 * a workspace's own endpoint, Kokoro-FastAPI, LiteLLM, OpenRouter). Only the Model Gateway calls a provider's
 * `generateSpeech`.
 */

/** Who speaks: providers of `PROVIDERS` with a speech API. A workspace's own endpoint for now. */
export type SpeechProviderId = "custom";

/** The longest text one call speaks, in characters (OpenAI's speech API takes 4096). */
export const MAX_SPEECH_INPUT_CHARS = 4000;
/** The largest clip a provider's answer may carry. */
export const MAX_SPEECH_BYTES = 25 * 1024 * 1024;
/** The voice a call without one asks for, when the endpoint lists none (OpenAI's and Kokoro-FastAPI's first). */
export const FALLBACK_VOICE = "alloy";

export interface SpeechModelInfo {
  provider: SpeechProviderId;
  /** What people read. */
  label: string;
  /** The id sent to the provider's API. */
  apiModel: string;
}

/** A workspace endpoint's speech model (ADR 0146): `custom:<credentialId>:<model>`. */
const CUSTOM_SPEECH_ID = /^custom:([0-9a-f-]{36}):(.+)$/;

/**
 * Whether an endpoint's model id names a speech model: endpoints don't say what a model makes, and their ids do
 * (`tts-1`, `gpt-4o-mini-tts`, `kokoro`, `voxtral-mini-tts-…`). Only these of an endpoint's models speak.
 */
export const looksLikeSpeechModel = (model: string) => /tts|speech|kokoro|orpheus|piper|sesame|chatterbox/i.test(model);

/** A workspace endpoint's speech model, or undefined for anything else. Its calls are free unless priced. */
export function speechModelInfo(model: string): SpeechModelInfo | undefined {
  const custom = CUSTOM_SPEECH_ID.exec(model);
  if (!custom?.[2] || !looksLikeSpeechModel(custom[2])) return undefined;
  return { provider: "custom", label: custom[2], apiModel: custom[2] };
}

export interface SpeechRequest {
  /** A workspace endpoint's `custom:` id (the gateway sends the provider's own). */
  model: string;
  /** The text to speak, at most `MAX_SPEECH_INPUT_CHARS`. */
  input: string;
  /** The provider's voice: a preset's name or a saved voice's id. */
  voice: string;
  signal?: AbortSignal;
}

export interface SpeechResult {
  /** An MP3 clip. */
  audio: Uint8Array;
  mediaType: string;
  /** The model that answered, when the provider says. */
  model?: string;
  /** What the provider says the call cost; absent: priced by the workspace. */
  costNanoUsd?: number;
}

/** What each speech call carries besides the request: the key, a workspace's own endpoint. */
export interface SpeechCallOptions {
  apiKey: string;
  endpoint?: Endpoint;
}

/** A voice an endpoint lists. */
export interface SpeechVoice {
  id: string;
  name: string;
}

/** Token prices a workspace's admin gave its endpoint model, in nano-USD per token. */
export interface SpeechEndpointPrices {
  input: number;
}

/**
 * The most a call may cost, reserved before it: a workspace endpoint is free unless its admin priced its input
 * tokens, then every character counts as a token at worst.
 */
export const maxSpeechCostNanoUsd = (input: string, endpoint?: SpeechEndpointPrices) =>
  endpoint ? input.length * endpoint.input : 0;

/** What a call cost, settled after it: the provider's reported cost, else about four characters a token. */
export function speechCostNanoUsd(
  input: string,
  result: Pick<SpeechResult, "costNanoUsd">,
  endpoint?: SpeechEndpointPrices,
) {
  if (typeof result.costNanoUsd === "number" && Number.isFinite(result.costNanoUsd))
    return Math.max(0, Math.round(result.costNanoUsd));
  return endpoint ? Math.ceil(input.length / 4) * endpoint.input : 0;
}

/** A clip's type from its first bytes (MP3, WAV, Ogg, FLAC), or null. */
export function audioTypeOf(bytes: Uint8Array): string | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0x49 && at(1) === 0x44 && at(2) === 0x33) return "audio/mpeg";
  if (at(0) === 0xff && (at(1) & 0xe0) === 0xe0) return "audio/mpeg";
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x41)
    return "audio/wav";
  if (at(0) === 0x4f && at(1) === 0x67 && at(2) === 0x67 && at(3) === 0x53) return "audio/ogg";
  if (at(0) === 0x66 && at(1) === 0x4c && at(2) === 0x61 && at(3) === 0x43) return "audio/flac";
  return null;
}

const retryableStatus = (status: number) => status === 408 || status === 429 || status >= 500;

/** The words of an error answer (`{error: {message}}`, `{detail}`, plain text), short. */
async function errorWords(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; detail?: unknown; message?: unknown };
    const said =
      (typeof body.error === "object" ? body.error?.message : body.error) ?? body.detail ?? body.message ?? text;
    return String(typeof said === "string" ? said : JSON.stringify(said))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
  } catch {
    return text.replace(/\s+/g, " ").trim().slice(0, 300);
  }
}

/**
 * One OpenAI-format speech call: `{model, input, voice, response_format: "mp3"}` to `<baseURL>/audio/speech`, raw
 * audio back. The clip's type is read from its bytes, never trusted from the answer.
 */
export async function openAISpeech(
  http: typeof fetch,
  baseURL: string,
  apiKey: string,
  request: SpeechRequest,
): Promise<SpeechResult> {
  let res: Response;
  try {
    res = await http(`${baseURL.replace(/\/+$/, "")}/audio/speech`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        input: request.input,
        voice: request.voice,
        response_format: "mp3",
      }),
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw new ProviderError("request aborted", false);
    throw new ProviderError(
      `could not reach the speech endpoint: ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
  if (!res.ok) {
    const said = await errorWords(res);
    throw new ProviderError(
      `the speech endpoint answered ${res.status}${said ? `: ${said}` : ""}`,
      retryableStatus(res.status),
      res.status,
      undefined,
      said || undefined,
    );
  }
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_SPEECH_BYTES) throw new ProviderError("the speech endpoint's clip is too large", false);
  const audio = new Uint8Array(await res.arrayBuffer());
  if (audio.byteLength > MAX_SPEECH_BYTES) throw new ProviderError("the speech endpoint's clip is too large", false);
  const mediaType = audioTypeOf(audio);
  if (!mediaType) throw new ProviderError("the speech endpoint sent no audio", true);
  return { audio, mediaType };
}

/**
 * The voices an endpoint lists at `<baseURL>/audio/voices` (Kokoro-FastAPI's `{voices: [...]}` of names or
 * `{id, name}`, or `{data: [...]}`); empty when it lists none. Outside data: at most 200, ids that look like one.
 */
export async function openAISpeechVoices(http: typeof fetch, baseURL: string, apiKey: string): Promise<SpeechVoice[]> {
  const res = await http(`${baseURL.replace(/\/+$/, "")}/audio/voices`, {
    headers: { authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res?.ok) return [];
  const body = (await res.json().catch(() => null)) as { voices?: unknown; data?: unknown } | null;
  const rows = Array.isArray(body?.voices) ? body.voices : Array.isArray(body?.data) ? body.data : [];
  const out: SpeechVoice[] = [];
  for (const row of rows) {
    const r =
      typeof row === "string" ? { id: row, name: row } : (row as { id?: unknown; name?: unknown; voice_id?: unknown });
    const id = [r?.id, (r as { voice_id?: unknown })?.voice_id].find((v): v is string => typeof v === "string");
    if (!id || !/^[\w.:@+-]{1,100}$/.test(id)) continue;
    const name = typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 80) : id;
    out.push({ id, name });
    if (out.length >= 200) break;
  }
  return out;
}
