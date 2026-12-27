// The AI assistant's question-and-answer loop: Claude reads the question, asks for lookups (src/lib/assistant/tools.ts),
// we run them as the person asking, and the answer streams back. Read-only; nothing is stored but an audit row.
import Anthropic from "@anthropic-ai/sdk";
import { and, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { aiAssistantDailyLimit } from "@/lib/features";
import { riyadh, todayRiyadh } from "@/lib/meetings";
import { ASSISTANT_TOOLS, checkInput, runTool, TOOL_STATUS } from "./tools";

const MODEL = "claude-opus-5-5";
/** Lookup rounds one question may take before we stop it. */
const MAX_ROUNDS = 8;
/** Longest tool result sent back to Claude, in characters. */
const MAX_RESULT = 30_000;

export const MAX_QUESTION = 2000;
export const MAX_TURNS = 20;

/** Fixed, so it stays in the prompt cache with the tools: nothing that changes per request goes here. */
const SYSTEM = `You are the assistant inside ERAM Business Plus, ERAM's business development app. You answer questions from ERAM staff about clients, contacts, bids (tenders, RFQs, RFPs) and contracts.

How to answer:
- Use the lookup tools for every fact. Answer only from what they return; never guess names, numbers, dates or values. If the tools find nothing, say so plainly and suggest what to search instead.
- Amounts are US dollars. Write them like $1.2M or $350,000.
- Link every client, bid or contract you name with the link the tool gave, in Markdown: [Client name](/clients/12).
- For totals, counts and pipeline questions, use bid_summary rather than adding up a list yourself. When a list was cut off at 50 rows, say how many there are in total.
- Dates in tool results are YYYY-MM-DD. "This month", "next quarter" and similar are relative to today's date, which you are given in each conversation.
- Keep answers short: a sentence or two, then a short list or table when there are several items.
- You can only read. If asked to change, add or delete something, say that has to be done in the app, and link the page.
- Confidential bids are not available to you. If a question seems to be about one, say that confidential bids are not included.`;

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type AssistantEvent = { type: "status"; text: string } | { type: "text"; text: string } | { type: "error"; text: string } | { type: "done" };

/** Questions asked today (Riyadh) by this person. */
export async function questionsToday(userId: number) {
  const a = schema.auditLogs;
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(a)
    .where(and(eq(a.userId, userId), eq(a.action, "AI_QUESTION"), gte(a.createdAt, riyadh(todayRiyadh(), "00:00"))));
  return n;
}

export const overDailyLimit = async (userId: number) => (await questionsToday(userId)) >= aiAssistantDailyLimit();

/** Friendly words for an API failure; the details go to the server log. */
function failureText(err: unknown) {
  if (err instanceof Anthropic.RateLimitError) return "The AI service is busy right now. Please try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return "The AI service key isn't working. Ask the person who manages the app to check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the AI service. Please try again.";
  if (err instanceof Anthropic.APIError && (err.status === 529 || (err.status ?? 0) >= 500)) return "The AI service is having trouble right now. Please try again shortly.";
  if (err instanceof Anthropic.APIError && /credit/i.test(err.message)) return "The AI service account has run out of credit.";
  return "Something went wrong while answering. Please try again.";
}

/**
 * Answers the last question of a conversation, calling `send` with status lines, answer text as it is written,
 * and a final done or error. The caller has already checked the feature flag, the person's access and the limit.
 */
export async function answer(me: SessionUser, turns: ChatTurn[], send: (e: AssistantEvent) => void) {
  const client = new Anthropic();
  const question = turns[turns.length - 1].content;
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...turns.map((t) => ({ role: t.role, content: t.content })),
    // Per-request facts as an operator note after the question, so the cached system prompt and tools stay unchanged.
    { role: "system", content: `Today is ${todayRiyadh()} (Riyadh time). The person asking is ${me.name}.` },
  ];
  const used: string[] = [];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let wroteText = false;
  let finished = false;
  let retries = 0;

  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        system: SYSTEM,
        tools: ASSISTANT_TOOLS,
        messages,
      });
      let gap = wroteText;
      stream.on("text", (delta) => {
        if (gap) {
          send({ type: "text", text: "\n\n" });
          gap = false;
        }
        wroteText = true;
        send({ type: "text", text: delta });
      });

      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await stream.finalMessage();
        retries = 0;
      } catch (err) {
        // A tool input that couldn't be parsed, or a dropped connection: re-issue the turn, twice at most.
        if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
        round--;
        continue;
      }
      usage.input += message.usage.input_tokens;
      usage.output += message.usage.output_tokens;
      usage.cacheRead += message.usage.cache_read_input_tokens ?? 0;

      if (message.stop_reason === "refusal") {
        send({ type: "error", text: "The AI declined to answer that one. Try asking it a different way." });
        finished = true;
        break;
      }
      const calls = message.content.filter((x): x is Anthropic.Beta.BetaToolUseBlock => x.type === "tool_use");
      if (!calls.length) {
        if (message.stop_reason === "max_tokens") send({ type: "text", text: "\n\n(The answer was cut off because it ran too long. Ask for a narrower list.)" });
        finished = true;
        break;
      }
      if (message.stop_reason === "max_tokens") throw new Error("tool input cut off at max_tokens");

      messages.push({ role: "assistant", content: message.content });
      for (const name of new Set(calls.map((x) => x.name))) send({ type: "status", text: `${TOOL_STATUS[name] ?? "Looking things up"}…` });
      const results = await Promise.all(
        calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          used.push(call.name);
          const bad = checkInput(call.name, call.input);
          if (bad) return { type: "tool_result", tool_use_id: call.id, is_error: true, content: bad };
          try {
            const out = JSON.stringify(await runTool(me, call.name, call.input as Record<string, string | number>));
            return { type: "tool_result", tool_use_id: call.id, content: out.length > MAX_RESULT ? `${out.slice(0, MAX_RESULT)}… (cut off: narrow the search)` : out };
          } catch (e) {
            console.error("assistant tool failed", call.name, e);
            return { type: "tool_result", tool_use_id: call.id, is_error: true, content: "That lookup failed. Try a different search." };
          }
        }),
      );
      // Every result of the round in one message, so Claude keeps making parallel lookups.
      messages.push({ role: "user", content: results });
    }
    if (!finished) send({ type: "error", text: "That question needed too many lookups. Try asking something narrower." });
    send({ type: "done" });
  } catch (err) {
    console.error("assistant failed", err);
    send({ type: "error", text: failureText(err) });
  } finally {
    await audit(me.id, "AI_QUESTION", "assistant", null, { question: question.slice(0, 500), tools: used, model: MODEL, tokens: usage });
  }
}
