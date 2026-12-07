import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@agenteschat/db";
import { customModelId, ProviderError } from "@agenteschat/providers";
import {
  agentBudgetState,
  BudgetExceededError,
  createCredential,
  pickVoice,
  type SpeechCall,
  ValidationError,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

/** A workspace endpoint with a chat model and a speech model, priced or free. */
const endpoint = (fx: Fixture, prices?: { input: number; output: number; cacheRead: number; cacheWrite: number }) =>
  createCredential(
    fx.db,
    fx.keyWrapper,
    fx.owner.id,
    fx.org.id,
    {
      provider: "custom",
      label: "Voices",
      apiKey: "tts-key-1234567",
      endpoint: {
        style: "openai",
        baseURL: "https://tts.example/v1",
        models: [{ id: "llama-4" }, { id: "kokoro", ...(prices ? { prices } : {}) }],
      },
    },
    { net: { allowPrivate: true } },
  );

const say = (fx: Fixture, model: string, over: Partial<SpeechCall> = {}) =>
  fx.gateway.generateSpeech({
    orgId: fx.org.id,
    agentId: fx.agent.id,
    personId: null,
    ...over,
    request: { model, input: "The build is green.", voice: "af_bella" },
  });

const speechRows = (fx: Fixture) =>
  fx.db
    .select()
    .from(schema.usageRecords)
    .where(and(eq(schema.usageRecords.orgId, fx.org.id), eq(schema.usageRecords.kind, "speech")));

test("a workspace's speech models are its endpoints' models whose ids name one", async () => {
  f = await setup();
  expect(await f.gateway.availableSpeechModels(f.org.id)).toEqual([]);
  const key = await endpoint(f);
  expect(await f.gateway.availableSpeechModels(f.org.id)).toEqual([customModelId(key.id, "kokoro")]);
});

test("an agent's speech: the endpoint's key and address, its own model id, one speech row on the agent", async () => {
  f = await setup();
  const key = await endpoint(f);
  const model = customModelId(key.id, "kokoro");
  const out = await say(f, model, { personId: f.owner.id });
  expect(out.mediaType).toBe("audio/mpeg");
  expect(out.audio.byteLength).toBeGreaterThan(3);
  expect(out.costNanoUsd).toBe(0);
  const sent = f.provider.speechCalls.at(-1);
  expect(sent?.apiKey).toBe("tts-key-1234567");
  expect(sent?.endpoint).toEqual({ style: "openai", baseURL: "https://tts.example/v1" });
  expect(sent?.request).toEqual({ model: "kokoro", input: "The build is green.", voice: "af_bella" });
  const [row] = await speechRows(f);
  expect(row).toMatchObject({ agentId: f.agent.id, personId: f.owner.id, provider: "custom", model, costNanoUsd: 0 });
  expect(row?.id).toBe(out.usageRecordId);
});

test("a priced endpoint reserves every character, then settles about four a token", async () => {
  f = await setup({ budgetNanoUsd: 1_000 });
  const key = await endpoint(f, { input: 100, output: 0, cacheRead: 0, cacheWrite: 0 });
  const model = customModelId(key.id, "kokoro");
  // 19 characters at 100 each is more than 1,000 left: refused before any call.
  await expect(say(f, model)).rejects.toBeInstanceOf(BudgetExceededError);
  expect(f.provider.speechCalls).toHaveLength(0);
  await f.db.update(schema.agents).set({ monthlyBudgetNanoUsd: 10_000 }).where(eq(schema.agents.id, f.agent.id));
  const out = await say(f, model);
  expect(out.costNanoUsd).toBe(Math.ceil(19 / 4) * 100);
  const state = await agentBudgetState(f.db, f.org.id, f.agent.id);
  expect(state.spentNanoUsd).toBe(500);
  expect(state.reservedNanoUsd).toBe(0);
});

test("a failed call costs nothing and keeps nothing reserved", async () => {
  f = await setup();
  const key = await endpoint(f);
  f.provider.generateSpeech = async () => {
    throw new ProviderError("the speech endpoint answered 503", true, 503);
  };
  await expect(say(f, customModelId(key.id, "kokoro"))).rejects.toBeInstanceOf(ProviderError);
  expect(await speechRows(f)).toHaveLength(0);
  expect((await agentBudgetState(f.db, f.org.id, f.agent.id)).reservedNanoUsd).toBe(0);
});

test("a chat model, another workspace's endpoint or empty text is refused", async () => {
  f = await setup();
  const key = await endpoint(f);
  await expect(say(f, customModelId(key.id, "llama-4"))).rejects.toBeInstanceOf(ValidationError);
  await expect(say(f, customModelId("0190a3b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b", "kokoro"))).rejects.toBeInstanceOf(
    ValidationError,
  );
  await expect(
    f.gateway.generateSpeech({
      orgId: f.org.id,
      agentId: f.agent.id,
      personId: null,
      request: { model: customModelId(key.id, "kokoro"), input: "  ", voice: "v" },
    }),
  ).rejects.toBeInstanceOf(ValidationError);
  expect(f.provider.speechCalls).toHaveLength(0);
});

test("a voice is picked by id or name, else the endpoint's first, else alloy", () => {
  const voices = [
    { id: "v_1", name: "Margaret" },
    { id: "v_2", name: "Andrew" },
  ];
  expect(pickVoice("andrew", voices)).toBe("v_2");
  expect(pickVoice("v_1", voices)).toBe("v_1");
  expect(pickVoice("af_bella", voices)).toBe("af_bella");
  expect(pickVoice("", voices)).toBe("v_1");
  expect(pickVoice("", [])).toBe("alloy");
});

test('pickVoice reads "default" as no voice asked', () => {
  const voices = [
    { id: "a1", name: "Andrew" },
    { id: "b2", name: "Bea" },
  ];
  expect(pickVoice("default", voices)).toBe("a1");
  expect(pickVoice("Bea", voices)).toBe("b2");
});
