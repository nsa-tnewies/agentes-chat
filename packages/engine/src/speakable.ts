/**
 * Text an agent wrote, made ready to be spoken (ADR "Speech out", agent voices and Play).
 *
 * `speakableText` turns a message's markdown into what a listener should hear: code blocks, tables and pictures
 * are left out, a link is read as its text, a bare address as its host, and emoji and markdown marks are dropped.
 * `speechSegments` cuts that text into the pieces speech is made in: a short first piece, so playback starts
 * quickly, then pieces of whole sentences. Both are pure and deterministic: the same text always gives the same
 * segments, which is what the cache of spoken segments is keyed by.
 */

/** Longest text spoken for one message: a listener who wants more opens the message. */
export const SPEAKABLE_MAX = 2_500;
/** The first segment is about one sentence, so the first audio arrives in about a second. */
export const FIRST_SEGMENT_MAX = 200;
export const SEGMENT_MAX = 800;

const FENCE = /^\s{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\s{0,3}\1[^\n]*(?=\n|$)|$)/gm;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const URL = /\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/giu;
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{20E3}\u{200D}]/gu;
/** A sentence ends at . ! ? … (also full-width and Arabic forms), maybe closed by quotes or brackets, before a space. */
const SENTENCE_END = /[.!?…。！？؟]+["'”’»)\]]*(?=\s|$)/gu;

const hostOf = (url: string) => {
  try {
    return new globalThis.URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** `text` without a high surrogate at its end (half of an emoji). */
const wholeEnd = (text: string) => {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text;
};

/** A line as it is heard: its list, quote or heading mark gone, ended so the voice pauses after it. */
function lineOf(line: string): string {
  const text = line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*(?:>\s?)+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .trim();
  if (!text) return "";
  return /[.!?…:;,。！？؟]["'”’»)\]]*$/u.test(text) ? text : `${text}.`;
}

/** The text of `markdown` a listener should hear, at most `max` characters, ending at a sentence. */
export function speakableText(markdown: string, max = SPEAKABLE_MAX): string {
  const blocks = markdown
    .replace(/\r\n?/g, "\n")
    .replace(FENCE, "\n")
    .split("\n")
    // A table and a rule line aren't read.
    .filter((line) => !TABLE_ROW.test(line) && !/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line))
    .join("\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, (_, url: string) => hostOf(url))
    .replace(URL, (url) => hostOf(url))
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/`([^`\n]*)`/g, "$1")
    // Bold, italics and strikethrough; a single `_` inside a word is left alone (`first_delivery`).
    .replace(/(\*\*|__|\*|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[\s(])_(?=\S)([^_\n]*?\S)_(?=[\s).,;:!?]|$)/g, "$1$2")
    // A mention is read as the handle.
    .replace(/(^|[^\p{L}\p{N}_])@(?=[\p{L}\p{N}_])/gu, "$1")
    .replace(EMOJI, "")
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").map(lineOf).filter(Boolean).join(" "))
    .map((block) => block.replace(/[ \t]+/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim())
    .filter((block) => /[\p{L}\p{N}]/u.test(block));
  return cutAtSentence(blocks.join("\n\n"), max);
}

/** `text` cut to at most `max` characters: at the last sentence end that fits, else at a word, with "…". */
function cutAtSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  let end = -1;
  for (const m of head.matchAll(SENTENCE_END)) end = m.index + m[0].length;
  if (end > max / 2) return head.slice(0, end).trim();
  const space = head.lastIndexOf(" ");
  return `${wholeEnd(head.slice(0, space > 0 ? space : max - 1).replace(/[\s,;:]+$/, ""))}…`;
}

/** `text` as sentences (paragraph breaks end one too), each trimmed. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\n\s*\n/)) {
    let from = 0;
    for (const m of paragraph.matchAll(SENTENCE_END)) {
      const end = m.index + m[0].length;
      out.push(paragraph.slice(from, end));
      from = end;
    }
    out.push(paragraph.slice(from));
  }
  return out.map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** `text` as its head of at most `max` characters, cut at a clause mark, else a word, else anywhere, and the rest. */
function cutHead(text: string, max: number): [string, string] {
  if (text.length <= max) return [text, ""];
  const window = text.slice(0, max + 1);
  let at = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "), window.lastIndexOf(" – "));
  at = at > max / 3 ? at + 1 : window.lastIndexOf(" ");
  const head = wholeEnd(text.slice(0, at > 0 ? at : max));
  return [head.trim(), text.slice(head.length).trim()];
}

/** A piece longer than `max` as pieces of at most `max`. */
function splitLong(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest) {
    const [head, tail] = cutHead(rest, max);
    out.push(head);
    rest = tail;
  }
  return out;
}

/**
 * Speakable `text` as the segments speech is made in: the first is its first sentence (cut at a clause or a word to
 * at most `firstMax`), and each next one packs whole sentences up to `max` characters.
 */
export function speechSegments(text: string, firstMax = FIRST_SEGMENT_MAX, max = SEGMENT_MAX): string[] {
  const sentences = sentencesOf(text);
  if (!sentences.length) return [];
  const [first, rest] = cutHead(sentences[0] as string, firstMax);
  const segments = [first];
  let current = "";
  for (const piece of [rest, ...sentences.slice(1)].filter(Boolean).flatMap((s) => splitLong(s, max))) {
    if (current && current.length + 1 + piece.length > max) {
      segments.push(current);
      current = piece;
    } else current = current ? `${current} ${piece}` : piece;
  }
  if (current) segments.push(current);
  return segments;
}
