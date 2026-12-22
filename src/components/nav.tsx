"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import { Logo } from "./logo";

type Item = { href: string; label: string; soon?: string; badge?: number };
type Section = { key: string; title?: string; items: Item[] };

export function Sidebar({
  name,
  role,
  unread: initialUnread = 0,
  vendorApps: initialVendorApps = 0,
  approvals: initialApprovals = 0,
  docApprovals = false,
}: {
  name: string;
  role: "SUPER_ADMIN" | "ADMIN" | "USER";
  unread?: number;
  /** Vendor applications waiting for me: new ones in my units (Admins) and open ones assigned to me. */
  vendorApps?: number;
  approvals?: number;
  /** The document approvals feature flag (FEATURE_DOC_APPROVALS). */
  docApprovals?: boolean;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]); // close the phone menu after navigating

  // The layout isn't re-rendered between pages, so refresh the unread badge on each page change and every minute.
  const [unread, setUnread] = useState(initialUnread);
  const [vendorApps, setVendorApps] = useState(initialVendorApps);
  const [approvals, setApprovals] = useState(initialApprovals);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/notifications/unread", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!live || !d) return;
          setUnread(d.count);
          setVendorApps(d.vendorApps ?? 0);
          setApprovals(d.approvals ?? 0);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [path]);
  const notUser = role !== "USER";
  const sections: Section[] = [
    {
      key: "top",
      items: [
        { href: "/", label: "Dashboard" },
        { href: "/notifications", label: "Notifications", badge: unread },
        ...(docApprovals ? [{ href: "/approvals", label: "Document approvals", badge: approvals }] : []),
      ],
    },
    {
      key: "bd",
      title: "Business development",
      items: [
        { href: "/clients", label: "Clients" },
        { href: "/bids", label: "Bids" },
        { href: "/contracts", label: "Contracts" },
        {
          href: "/reports/vendor-registrations",
          label: "Client vendor registrations",
        },
        ...(notUser ? [{ href: "/bids/dashboard", label: "Bids dashboard" }] : []),
      ],
    },
    {
      key: "suppliers",
      title: "Suppliers",
      items: [
        {
          href: "/vendor-applications",
          label: "Vendor applications",
          badge: vendorApps,
        },
        { href: "/vendors", label: "Vendors" },
        ...(notUser
          ? [
              { href: "/vendors/emails", label: "Vendor emails" },
              { href: "/vendors/dashboard", label: "Suppliers dashboard" },
            ]
          : []),
      ],
    },
    {
      key: "planner",
      title: "Planner",
      items: [
        { href: "/meetings", label: "Meetings" },
        { href: "/meetings/calendar", label: "Calendar" },
        { href: "/tasks", label: "Tasks" },
        { href: "/log", label: "Daily log" },
        { href: "/groups", label: "Groups" },
      ],
    },
    {
      key: "reports",
      title: "Reports",
      items: [
        { href: "/reports/client-status", label: "Client status" },
        { href: "/reports/target-schedule", label: "BD tracker" },
        { href: "/reports/tasks", label: "Task report" },
        { href: "/people", label: "People" },
      ],
    },
    // Targets are set by the Super Admin; unit Admins enter their unit's monthly revenue and documents.
    ...(notUser
      ? [
          {
            key: "targets",
            title: "Targets & revenue",
            items: [
              ...(role === "SUPER_ADMIN" ? [{ href: "/targets", label: "Targets" }] : []),
              { href: "/revenue", label: "Revenue" },
              ...(role === "SUPER_ADMIN" ? [{ href: "/targets/analysis", label: "Revenue analysis" }] : []),
            ],
          },
        ]
      : []),
    ...(notUser
      ? [
          {
            key: "admin",
            title: "Administration",
            items: [
              { href: "/admin/users", label: "Users" },
              // Business units, masters and the audit log belong to the parent company (Super Admin)
              ...(role === "SUPER_ADMIN"
                ? [
                    { href: "/admin/masters", label: "Branches & BUs" },
                    { href: "/admin/audit", label: "Audit log" },
                    { href: "/admin/storage", label: "File storage" },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];
  // The most specific link wins, so /bids/dashboard lights "Bids dashboard" and not "Bids".
  const active = sections
    .flatMap((x) => x.items.map((i) => i.href))
    .filter((h) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`)))
    .sort((x, y) => y.length - x.length)[0];
  const isActive = (href: string) => href === active;

  // Sections fold away; the choice is remembered on this device. The section with the current page stays open.
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => {
    try {
      setFolded(JSON.parse(localStorage.getItem("nav-folded") ?? "[]"));
    } catch {}
  }, []);
  const toggle = (key: string) =>
    setFolded((f) => {
      const next = f.includes(key) ? f.filter((k) => k !== key) : [...f, key];
      localStorage.setItem("nav-folded", JSON.stringify(next));
      return next;
    });
  const link = (i: Item) =>
    i.soon ? (
      <span key={i.href} className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-white/40">
        {i.label}
        <span className="rounded bg-white/10 px-1.5 text-[10px] uppercase tracking-wide">{i.soon}</span>
      </span>
    ) : (
      <Link
        key={i.href}
        href={i.href}
        aria-current={isActive(i.href) ? "page" : undefined}
        className={`flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium ${isActive(i.href) ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
      >
        {i.label}
        {!!i.badge && (
          <span
            className="min-w-[1.25rem] rounded-full bg-red-500 px-1.5 text-center text-[11px] font-bold leading-5 text-white"
            aria-label={`${i.badge} ${i.href === "/approvals" ? "waiting for you" : "unread"}`}
          >
            {i.badge > 99 ? "99+" : i.badge}
          </span>
        )}
      </Link>
    );

  return (
    <aside className="flex w-full flex-col bg-navy text-white md:min-h-screen md:w-60 md:shrink-0 print:hidden">
      <div className="flex items-center justify-between px-5 py-4 md:py-5">
        <div className="flex flex-col items-start gap-2">
          <Logo on="dark" className="h-11" />
          <div className="text-lg font-bold">Business Plus</div>
        </div>
        <div className="flex items-center gap-2 md:hidden">
          {unread > 0 && (
            <Link
              href="/notifications"
              className="rounded-full bg-red-500 px-2 text-xs font-bold leading-6 text-white"
              aria-label={`${unread} unread notifications`}
            >
              {unread > 99 ? "99+" : unread}
            </Link>
          )}
          <button onClick={() => setOpen(!open)} className="rounded-md border border-white/20 px-3 py-1.5 text-sm" aria-expanded={open}>
            {open ? "Close" : "Menu"}
          </button>
        </div>
      </div>
      <nav className={`flex-1 px-3 pb-3 ${open ? "block" : "hidden"} md:block`}>
        {sections.map((sec) => {
          if (!sec.title) return <div key={sec.key}>{sec.items.map(link)}</div>;
          const here = sec.items.some((i) => isActive(i.href));
          const shown = here || !folded.includes(sec.key);
          const badge = sec.items.reduce((n, i) => n + (i.badge ?? 0), 0);
          return (
            <div key={sec.key} className="pt-3">
              <button
                type="button"
                onClick={() => toggle(sec.key)}
                disabled={here}
                aria-expanded={shown}
                className="flex w-full items-center justify-between rounded-md px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-white/50 hover:text-white/80 disabled:cursor-default disabled:hover:text-white/50"
              >
                <span className="flex items-center gap-2">
                  {sec.title}
                  {!shown && badge > 0 && <span className="rounded-full bg-red-500 px-1.5 text-[10px] leading-4 text-white">{badge > 99 ? "99+" : badge}</span>}
                </span>
                {!here && (
                  <svg viewBox="0 0 20 20" fill="currentColor" className={`h-3.5 w-3.5 transition-transform ${shown ? "" : "-rotate-90"}`} aria-hidden>
                    <path
                      fillRule="evenodd"
                      d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
              </button>
              {shown && <div className="mt-1 space-y-1">{sec.items.map(link)}</div>}
            </div>
          );
        })}
      </nav>
      <div className={`border-t border-white/10 px-5 py-4 text-sm ${open ? "block" : "hidden"} md:block`}>
        <Link href="/profile" className="block font-semibold hover:underline">
          {name}
        </Link>
        <div className="text-xs text-white/60">{role === "SUPER_ADMIN" ? "Super Admin" : role === "ADMIN" ? "Admin" : "User"}</div>
        <button onClick={() => signOut({ callbackUrl: "/login" })} className="mt-3 text-xs text-white/70 hover:text-white">
          Sign out
        </button>
      </div>
    </aside>
  );
}
