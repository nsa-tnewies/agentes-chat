import { describe, expect, test } from "bun:test";
import {
  audioTypeOf,
  looksLikeSpeechModel,
  maxSpeechCostNanoUsd,
  openAISpeech,
  openAISpeechVoices,
  ProviderError,
  speechCostNanoUsd,
  speechModelInfo,
} from "../src";

const ID = "0190a3b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b";
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);

describe("speech models", () => {
  test("an endpoint's model is a speech model when its id says so", () => {
    for (const id of ["tts-1", "gpt-4o-mini-tts", "kokoro", "voxtral-mini-tts-3-0", "speech-02"])
      expect(looksLikeSpeechModel(id)).toBe(true);
    for (const id of ["llama-4", "gpt-image-1", "whisper-1"]) expect(looksLikeSpeechModel(id)).toBe(false);
    expect(speechModelInfo(`custom:${ID}:kokoro`)).toEqual({ provider: "custom", label: "kokoro", apiModel: "kokoro" });
    expect(speechModelInfo(`custom:${ID}:llama-4`)).toBeUndefined();
    expect(speechModelInfo("tts-1")).toBeUndefined();
  });

  test("an endpoint is free unless its admin priced input tokens", () => {
    expect(maxSpeechCostNanoUsd("hello")).toBe(0);
    expect(maxSpeechCostNanoUsd("hello", { input: 10 })).toBe(50);
    expect(speechCostNanoUsd("hello world!", {}, { input: 10 })).toBe(30);
    expect(speechCostNanoUsd("hello", { costNanoUsd: 7.4 }, { input: 10 })).toBe(7);
  });

  test("a clip's type comes from its bytes", () => {
    expect(audioTypeOf(MP3)).toBe("audio/mpeg");
    expect(audioTypeOf(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe("audio/mpeg");
    expect(audioTypeOf(new TextEncoder().encode("RIFF\0\0\0\0WAVEfmt "))).toBe("audio/wav");
    expect(audioTypeOf(new TextEncoder().encode("OggS"))).toBe("audio/ogg");
    expect(audioTypeOf(new TextEncoder().encode('{"error":"no"}'))).toBeNull();
  });
});

describe("openAISpeech", () => {
  const fetchOf = (respond: (url: string, init: RequestInit) => Response) => {
    const seen: { url: string; init: RequestInit }[] = [];
    const http = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), init: init ?? {} });
      return respond(String(url), init ?? {});
    }) as typeof fetch;
    return { http, seen };
  };

  test("posts the OpenAI shape with the key and reads raw audio back", async () => {
    const { http, seen } = fetchOf(() => new Response(MP3, { headers: { "content-type": "audio/mpeg" } }));
    const out = await openAISpeech(http, "https://tts.example/v1/", "sk-1", {
      model: "kokoro",
      input: "Hi.",
      voice: "af_bella",
    });
    expect(out).toEqual({ audio: MP3, mediaType: "audio/mpeg" });
    expect(seen[0]?.url).toBe("https://tts.example/v1/audio/speech");
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      model: "kokoro",
      input: "Hi.",
      voice: "af_bella",
      response_format: "mp3",
    });
    expect((seen[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer sk-1");
  });

  test("an error answer is a ProviderError with its words; 429 and 5xx may be tried again", async () => {
    const refused = fetchOf(() => Response.json({ error: { message: "unknown voice" } }, { status: 400 }));
    const error = await openAISpeech(refused.http, "https://tts.example/v1", "k", {
      model: "m",
      input: "x",
      voice: "v",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).message).toContain("unknown voice");
    expect((error as ProviderError).retryable).toBe(false);
    const busy = fetchOf(() => new Response("slow down", { status: 429 }));
    const again = await openAISpeech(busy.http, "https://tts.example/v1", "k", {
      model: "m",
      input: "x",
      voice: "v",
    }).catch((e: unknown) => e);
    expect((again as ProviderError).retryable).toBe(true);
  });

  test("an answer that isn't audio is refused", async () => {
    const { http } = fetchOf(() => Response.json({ audio_data: "base64…" }));
    await expect(
      openAISpeech(http, "https://tts.example/v1", "k", { model: "m", input: "x", voice: "v" }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  test("voices: Kokoro's names, {id, name} rows, or none", async () => {
    const names = fetchOf(() => Response.json({ voices: ["af_bella", "bad id!", "am_adam"] }));
    expect(await openAISpeechVoices(names.http, "https://tts.example/v1", "k")).toEqual([
      { id: "af_bella", name: "af_bella" },
      { id: "am_adam", name: "am_adam" },
    ]);
    const rows = fetchOf(() => Response.json({ voices: [{ id: "v_1", name: "Margaret" }] }));
    expect(await openAISpeechVoices(rows.http, "https://tts.example/v1", "k")).toEqual([
      { id: "v_1", name: "Margaret" },
    ]);
    const none = fetchOf(() => new Response("not found", { status: 404 }));
    expect(await openAISpeechVoices(none.http, "https://tts.example/v1", "k")).toEqual([]);
  });
});

test("a speech model never thinks: an endpoint of voices offers no model to an agent", async () => {
  const { endpointModelId } = await import("../src/catalog");
  expect(endpointModelId("c1", [{ id: "voxtral-mini-tts-3-0", check: "failed" }])).toBeNull();
  expect(endpointModelId("c1", [{ id: "kokoro" }, { id: "llama-4", check: "failed" }])).toBe("custom:c1:llama-4");
});
