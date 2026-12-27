// Feature flags, read from the server environment at request time: changing one needs a restart, not a rebuild.
// A flag is on only when its variable is exactly "true"; anything else (or unset) leaves the feature off.

const on = (name: string) => process.env[name]?.trim().toLowerCase() === "true";

/** Document approvals: /approvals, /verify, signatures on the profile, the dashboard card and the sidebar item. */
export const docApprovalsEnabled = () => on("FEATURE_DOC_APPROVALS");

/** For server actions and helpers: refuses when document approvals are turned off. */
export function assertDocApprovals() {
  if (!docApprovalsEnabled()) throw new Error("Document approvals are turned off.");
}

/**
 * The AI assistant (Ask AI, Super Admins): on only when FEATURE_AI_ASSISTANT is "true" AND an Anthropic API key is
 * set. Off, nothing is shown and nothing is sent to Anthropic.
 */
export const aiAssistantEnabled = () => on("FEATURE_AI_ASSISTANT") && !!process.env.ANTHROPIC_API_KEY?.trim();

/** Questions one person may ask a day (Riyadh), counted from the audit log; AI_ASSISTANT_DAILY_LIMIT, default 100. */
export const aiAssistantDailyLimit = () => {
  const n = Number(process.env.AI_ASSISTANT_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 100;
};
