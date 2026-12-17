import { notFound } from "next/navigation";
import { docApprovalsEnabled } from "@/lib/features";

/** The whole section is hidden while the document approvals feature flag is off. */
export default function Layout({ children }: { children: React.ReactNode }) {
  if (!docApprovalsEnabled()) notFound();
  return children;
}
