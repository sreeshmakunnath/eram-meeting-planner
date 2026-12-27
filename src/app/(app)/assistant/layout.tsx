import { notFound } from "next/navigation";
import { aiAssistantEnabled } from "@/lib/features";

/** Ask AI is hidden while its feature flag is off (or no API key is set). */
export default function Layout({ children }: { children: React.ReactNode }) {
  if (!aiAssistantEnabled()) notFound();
  return children;
}
