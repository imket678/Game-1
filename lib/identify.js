import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

export const CardSchema = z.object({
  is_card: z.boolean().describe("False if the photo does not show a trading card"),
  category: z.enum(["tcg", "sports", "other"]).describe("tcg = Pokemon, Magic, Yu-Gi-Oh!, One Piece, Lorcana and similar"),
  name: z.string().describe("Player or character, as printed, in English"),
  year: z.string().nullable(),
  set: z.string().nullable().describe("Set or product, e.g. Base Set, Panini Prizm"),
  number: z.string().nullable().describe("Card number exactly as printed, e.g. 4/102, 280, OP05-119"),
  variant: z.string().nullable().describe("Parallel, edition, finish or autograph, e.g. Silver Prizm, 1st Edition"),
  language: z.string().describe("e.g. English, Japanese"),
  slab: z
    .object({ grader: z.string(), grade: z.string(), cert: z.string().nullable() })
    .nullable()
    .describe("Read from the grading label; null when the card is not in a graded holder"),
  search_query: z.string(),
  must_include: z.array(z.string()),
  must_exclude: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  note: z.string().nullable().describe("One short sentence on what is uncertain, or null"),
});

const SYSTEM = `You identify trading cards from photos so their sold listings can be looked up. Accuracy of the exact printing matters: a parallel or edition can change the price a hundredfold.

Read the printed text first: name, card number, set symbol, copyright year, serial numbering, edition stamp, and the grading label if the card is slabbed. Use what you know of the set only to fill in what is not printed. If you cannot tell which version it is, choose the most common one, lower the confidence, and say what is uncertain in the note. Never invent a card number you cannot read or confidently infer.

search_query: marketplace search where EVERY word must appear in the seller's title, so use the fewest words that pin down the card. No grade, no grader, no punctuation other than in the number.
- TCG: name plus printed number. "Charizard 4/102", "Umbreon VMAX 215/203", "Luffy OP05-119".
- Sports: brand or product, player's name, and the parallel if any; add the year as a single four-digit number. "2018 Prizm Doncic Silver".

must_include: words an accurate title for this exact version has to contain that separate it from cheaper versions, such as "1st edition", "japanese", "silver", "auto". Lowercase, as sellers write them. Leave empty for a base version. Do not repeat the name.

must_exclude: words in titles of OTHER versions of this same card, such as "1st edition", "shadowless", "japanese", "reverse", "refractor", "auto", "celebrations". Lowercase. Never include a word that could describe this version.`;

export class IdentifyError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

let client;

export async function identify({ data, mediaType }) {
  client ??= new Anthropic({ timeout: 60_000, maxRetries: 1 });
  let res;
  try {
    res = await client.beta.messages.parse({
      model: process.env.CLAUDE_MODEL || "claude-opus-5-6",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: betaZodOutputFormat(CardSchema) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data } },
            { type: "text", text: "Identify this card." },
          ],
        },
      ],
    });
  } catch (err) {
    console.error("identify failed:", err.message);
    if (err instanceof Anthropic.AuthenticationError) throw new IdentifyError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.");
    if (err instanceof Anthropic.RateLimitError) throw new IdentifyError("The card reader is busy. Try again in a minute.", 429);
    if (err instanceof Anthropic.APIConnectionError) throw new IdentifyError("Couldn't reach the card reader. Try again.");
    if (err instanceof Anthropic.APIError && err.status) throw new IdentifyError(`The card reader refused the request (${err.status}). The server log has details.`);
    throw new IdentifyError("The card couldn't be read. Try another photo.");
  }
  if (res.stop_reason !== "end_turn" || !res.parsed_output) {
    throw new IdentifyError("The card couldn't be read. Try another photo.");
  }
  if (!res.parsed_output.is_card) {
    throw new IdentifyError("No trading card found in that photo. Fill the frame with the card and avoid glare.", 422);
  }
  return res.parsed_output;
}
