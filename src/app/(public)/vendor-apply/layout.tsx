import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { vendorHelpEmail } from "@/lib/vendor-app-public";
import { Container, Icon } from "./ui";

export const metadata: Metadata = { title: "Vendor registration · ERAM", robots: { index: false } };

/** Public pages for vendors: no sidebar, no sign-in. Each page sets its own width (the start page has a full-width banner). */
export default function VendorApplyLayout({ children }: { children: React.ReactNode }) {
  const help = vendorHelpEmail();
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur">
        <Container className="flex items-center justify-between gap-4 py-2.5">
          <Link href="/vendor-apply" className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" aria-label="Vendor registration home">
            <Logo on="light" className="h-9" />
          </Link>
          <div className="flex items-center gap-5 text-sm">
            <span className="hidden font-semibold text-navy sm:inline">Vendor registration</span>
            {help && (
              <a href={`mailto:${help}`} className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:border-brand hover:text-brand">
                <Icon name="mail" className="h-4 w-4" />
                Need help?
              </a>
            )}
          </div>
        </Container>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-12 bg-navy text-sm text-white/75">
        <Container className="grid gap-6 py-8 md:grid-cols-3">
          <div>
            <Logo on="dark" className="h-9" />
            <p className="mt-3 max-w-xs text-xs leading-relaxed text-white/60">Supplier registration for ERAM Holdings and its business units.</p>
          </div>
          <div>
            <div className="mb-2 font-semibold text-white">Vendor registration</div>
            <ul className="space-y-1.5">
              <li>
                <Link href="/vendor-apply" className="hover:text-white hover:underline">
                  Start or continue an application
                </Link>
              </li>
              <li>
                <Link href="/vendor-apply#faq" className="hover:text-white hover:underline">
                  Frequently asked questions
                </Link>
              </li>
              <li>
                <Link href="/vendor-apply#privacy" className="hover:text-white hover:underline">
                  Privacy notice
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <div className="mb-2 font-semibold text-white">Contact</div>
            {help ? (
              <a href={`mailto:${help}`} className="inline-flex items-center gap-2 hover:text-white hover:underline">
                <Icon name="mail" className="h-4 w-4" />
                {help}
              </a>
            ) : (
              <p className="text-white/60">Reply to any email we send you about your application.</p>
            )}
          </div>
        </Container>
        <div className="border-t border-white/10">
          <Container className="py-3 text-xs text-white/50">© {new Date().getFullYear()} ERAM Holdings. All rights reserved.</Container>
        </div>
      </footer>
    </div>
  );
}
