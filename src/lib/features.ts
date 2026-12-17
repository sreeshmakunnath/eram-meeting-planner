// Feature flags, read from the server environment at request time: changing one needs a restart, not a rebuild.
// A flag is on only when its variable is exactly "true"; anything else (or unset) leaves the feature off.

const on = (name: string) => process.env[name]?.trim().toLowerCase() === "true";

/** Document approvals: /approvals, /verify, signatures on the profile, the dashboard card and the sidebar item. */
export const docApprovalsEnabled = () => on("FEATURE_DOC_APPROVALS");

/** For server actions and helpers: refuses when document approvals are turned off. */
export function assertDocApprovals() {
  if (!docApprovalsEnabled()) throw new Error("Document approvals are turned off.");
}
