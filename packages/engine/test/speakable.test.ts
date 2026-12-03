import { describe, expect, test } from "bun:test";
import { FIRST_SEGMENT_MAX, SEGMENT_MAX, sentencesOf, speakableText, speechSegments } from "../src/speakable";

describe("speakableText", () => {
  test("leaves out code blocks, tables, pictures and rules", () => {
    const md = [
      "Here is the fix.",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "| a | b |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "![chart](https://example.com/c.png)",
      "",
      "---",
      "",
      "It works now.",
    ].join("\n");
    expect(speakableText(md)).toBe("Here is the fix.\n\nIt works now.");
  });

  test("an unclosed code block is left out to the end", () => {
    expect(speakableText("Start.\n\n```\nhalf a block")).toBe("Start.");
  });

  test("reads a link as its text and a bare address as its host", () => {
    expect(speakableText("See [the spec](https://example.com/spec) and https://www.github.com/a/b/pull/8.")).toBe(
      "See the spec and github.com.",
    );
    expect(speakableText("Docs: <https://docs.example.org/x>")).toBe("Docs: docs.example.org.");
  });

  test("drops markdown marks, emoji and the @ of a mention, keeps inline code and snake_case", () => {
    expect(speakableText("**Done** 🎉 — _really_ ~~maybe~~ `voice.md` for @forge, see first_delivery 👍🏽")).toBe(
      "Done — really maybe voice.md for forge, see first_delivery.",
    );
  });

  test("lists and headings end with a pause", () => {
    expect(speakableText("## Summary\n- one\n- two!\n1. three\n- [x] four")).toBe("Summary. one. two! three. four.");
  });

  test("a quote is read without its mark", () => {
    expect(speakableText("> She said yes")).toBe("She said yes.");
  });

  test("nothing to say is empty", () => {
    expect(speakableText("```\ncode\n```\n\n🎉🎉")).toBe("");
  });

  test("a long text ends at a sentence under the limit", () => {
    const text = speakableText("A short one. ".repeat(300));
    expect(text.length).toBeLessThanOrEqual(2_500);
    expect(text.endsWith("one.")).toBe(true);
  });

  test("a long text with no sentence end is cut at a word with an ellipsis", () => {
    const text = speakableText("word ".repeat(1_000), 100);
    expect(text.length).toBeLessThanOrEqual(100);
    expect(text).toMatch(/word…$/);
  });

  test("a cut never leaves half of an emoji", () => {
    const text = speakableText(`${"a".repeat(98)}\u{1D11E}\u{1D11E} tail`, 100);
    expect(/[\u{D800}-\u{DFFF}]/u.test(text.replace(/\u{1D11E}/gu, ""))).toBe(false);
  });
});

describe("speechSegments", () => {
  test("the first segment is the first sentence; the rest pack whole sentences", () => {
    const text = `Done. ${"This is a longer middle sentence. ".repeat(40)}End.`;
    const segments = speechSegments(text);
    expect(segments[0]).toBe("Done.");
    for (const s of segments.slice(1)) {
      expect(s.length).toBeLessThanOrEqual(SEGMENT_MAX);
      expect(s).toMatch(/\.$/);
    }
    expect(segments.join(" ")).toBe(text.replace(/\s+/g, " ").trim());
  });

  test("a long first sentence is cut at a clause, else a word, under the first limit", () => {
    const long = `${"word ".repeat(30)}and more, ${"tail ".repeat(30)}end.`;
    const [first, second] = speechSegments(long);
    expect((first as string).length).toBeLessThanOrEqual(FIRST_SEGMENT_MAX);
    expect(first).toMatch(/,$/);
    expect(second?.startsWith("tail")).toBe(true);
  });

  test("no segment is longer than its limit, even with no spaces", () => {
    const segments = speechSegments("x".repeat(2_000));
    expect(segments[0]?.length).toBe(FIRST_SEGMENT_MAX);
    for (const s of segments) expect(s.length).toBeLessThanOrEqual(SEGMENT_MAX);
    expect(segments.join("")).toBe("x".repeat(2_000));
  });

  test("paragraphs end sentences, and the same text gives the same segments", () => {
    const text = "First line without a stop\n\nSecond. Third?";
    expect(sentencesOf(text)).toEqual(["First line without a stop", "Second.", "Third?"]);
    expect(speechSegments(text)).toEqual(speechSegments(text));
  });

  test("other scripts' sentence ends count", () => {
    expect(sentencesOf("Olá! Tudo bem? Sim。 好的！ نعم؟ ok")).toEqual(["Olá!", "Tudo bem?", "Sim。", "好的！", "نعم؟", "ok"]);
  });

  test("empty text has no segments", () => {
    expect(speechSegments("")).toEqual([]);
  });
});
