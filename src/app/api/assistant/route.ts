import { getServerSession } from "next-auth";
import { authOptions, isSuperAdmin, type SessionUser } from "@/lib/auth";
import { answer, MAX_QUESTION, MAX_TURNS, overDailyLimit, type AssistantEvent, type ChatTurn } from "@/lib/assistant/run";
import { aiAssistantDailyLimit, aiAssistantEnabled } from "@/lib/features";

export const dynamic = "force-dynamic";
// A question with several lookups can take a while; the answer streams as it is written.
export const maxDuration = 120;

/** The conversation from the browser: plain text turns, the last one the new question. */
function readTurns(body: unknown): ChatTurn[] | null {
  const turns = (body as { turns?: unknown })?.turns;
  if (!Array.isArray(turns) || !turns.length || turns.length > MAX_TURNS * 2) return null;
  const out: ChatTurn[] = [];
  for (const [i, t] of turns.entries()) {
    const role = (t as ChatTurn)?.role;
    const content = (t as ChatTurn)?.content;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim()) return null;
    if (role !== (i % 2 === 0 ? "user" : "assistant")) return null;
    if (content.length > (role === "user" ? MAX_QUESTION : 20_000)) return null;
    out.push({ role, content });
  }
  return out[out.length - 1].role === "user" ? out : null;
}

/** Ask AI: answers one question, streamed as lines of JSON. Super Admins only, while the feature flag is on. */
export async function POST(req: Request) {
  if (!aiAssistantEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Sign in again." }, { status: 401 });
  const me = session.user as SessionUser;
  if (!isSuperAdmin(me)) return Response.json({ error: "Ask AI is for Super Admins." }, { status: 403 });

  const turns = readTurns(await req.json().catch(() => null));
  if (!turns) return Response.json({ error: `Questions can be up to ${MAX_QUESTION} characters, and a conversation up to ${MAX_TURNS} questions. Start a new conversation.` }, { status: 400 });
  if (await overDailyLimit(me.id)) return Response.json({ error: `You've reached today's limit of ${aiAssistantDailyLimit()} questions. It resets at midnight (Riyadh).` }, { status: 429 });

  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (e: AssistantEvent) => {
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // The browser went away; the answer still finishes and is audited.
        }
      };
      await answer(me, turns, send);
      try {
        controller.close();
      } catch {}
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
