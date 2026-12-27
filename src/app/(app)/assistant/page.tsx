import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth";
import { MAX_QUESTION, questionsToday } from "@/lib/assistant/run";
import { aiAssistantDailyLimit } from "@/lib/features";
import { Chat } from "./chat";

export const dynamic = "force-dynamic";

/** Ask AI: questions about clients, contacts, bids and contracts, answered from the app's own records. */
export default async function AssistantPage() {
  const me = await requireSuperAdmin();
  const limit = aiAssistantDailyLimit();
  const left = Math.max(0, limit - (await questionsToday(me.id)));
  return (
    <div>
      <PageHeader title="Ask AI" subtitle="Questions about clients, contacts, bids and contracts, answered from the records in this app. Confidential bids are not included." />
      <Chat maxQuestion={MAX_QUESTION} left={left} limit={limit} />
    </div>
  );
}
