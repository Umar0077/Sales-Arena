"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard, MonitorPlay, Users, Shield, BarChart3, Target, Gift, Trophy, PartyPopper, History,
  Palette, Webhook, ExternalLink, Menu, X, Award, Disc3, Activity, UserCog, LogOut, ShieldCheck, Scale,
} from "lucide-react";
import { adminApi, setCsrfToken } from "./admin-api";
import { AdminLiveSync, SaveStatusPill } from "./AdminLiveSync";
import { ArenaBackdrop } from "@/frontend/components/layout/ArenaBackdrop";
import { BrandLogo } from "@/frontend/components/brand/BrandLogo";
import { HydrationGate } from "@/frontend/components/common/HydrationGate";
import { PoweredBy, PoweredByBadge } from "@/frontend/components/brand/PoweredBy";
import { cn } from "@/shared/utils";

const ADMIN_NAV: Array<{ href: string; label: string; icon: typeof Shield; exact?: boolean; ownerOnly?: boolean }> = [
  { href: "/admin", label: "Overview Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/spin-management", label: "Spin Management", icon: Disc3 },
  { href: "/admin/system", label: "System Health", icon: Activity },
  { href: "/admin/programs", label: "Reward Programs", icon: Award },
  { href: "/admin/arena", label: "Live Arena Controls", icon: MonitorPlay },
  { href: "/admin/mascot-actions", label: "Mascot Actions", icon: PartyPopper },
  { href: "/admin/agents", label: "Agent Management", icon: Users },
  { href: "/admin/teams", label: "Team Management", icon: Shield },
  { href: "/admin/performance", label: "Sales & Performance", icon: BarChart3 },
  { href: "/admin/carriers", label: "Carrier Sales Weighting", icon: Scale },
  { href: "/admin/targets", label: "Target Management", icon: Target },
  { href: "/admin/rewards", label: "Spin & Rewards", icon: Gift },
  { href: "/admin/leaderboard", label: "Leaderboard Settings", icon: Trophy },
  { href: "/admin/celebrations", label: "Celebration Settings", icon: PartyPopper },
  { href: "/admin/spins", label: "Spin History", icon: History },
  { href: "/admin/settings", label: "Appearance & Sound", icon: Palette },
  { href: "/admin/integrations", label: "Integration Preview", icon: Webhook },
  { href: "/admin/ip-security", label: "IP Perimeter Security", icon: ShieldCheck, ownerOnly: true },
  { href: "/admin/account", label: "Account", icon: UserCog },
];

export interface ShellAdmin {
  email: string;
  displayName: string;
  role: string;
}

/** Admin Panel shell (rendered only for a signed-in admin by app/admin/(panel)/layout.tsx). */
export default function AdminShell({ children, admin, csrfToken }: { children: React.ReactNode; admin: ShellAdmin; csrfToken: string }) {
  setCsrfToken(csrfToken);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOut = async () => {
    setSigningOut(true);
    await adminApi("/api/admin/auth/logout", { method: "POST" });
    router.replace("/admin/login");
    router.refresh();
  };
  const current = ADMIN_NAV.find((l) => (l.exact ? pathname === l.href : pathname.startsWith(l.href))) ?? ADMIN_NAV[0];

  // Close the mobile drawer after navigating.
  useEffect(() => {
    const id = setTimeout(() => setOpen(false), 0);
    return () => clearTimeout(id);
  }, [pathname]);

  const nav = (
    <nav aria-label="Admin" className="flex flex-col gap-1 p-3">
      {ADMIN_NAV.filter((l) => !l.ownerOnly || admin.role === "owner").map((l, i) => {
        const active = l.href === current.href;
        const Icon = l.icon;
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
              active ? "mr-nav-active bg-surface-hover text-white ring-1 ring-primary/50" : "text-text-secondary hover:bg-white/[0.05] hover:text-white",
            )}
          >
            <span className={cn("w-5 text-right text-[11px] font-semibold tabular", active ? "text-secondary" : "text-text-muted")}>{i + 1}</span>
            <Icon className={cn("h-4 w-4 shrink-0", active ? "text-secondary" : "text-text-muted group-hover:text-white")} />
            <span className="truncate">{l.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="mr-admin min-h-screen">
      <ArenaBackdrop variant="console" />

      {/* Sidebar (desktop) */}
      <aside className="mr-sidebar fixed inset-y-0 left-0 z-40 hidden w-72 flex-col border-r border-primary/15 bg-[#0A1524]/95 backdrop-blur-xl lg:flex">
        <div className="flex h-16 items-center border-b border-white/[0.06] px-5">
          <BrandLogo size={36} subtitle="Admin Panel" />
        </div>
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <div className="space-y-3 border-t border-white/[0.06] p-4">
          <PoweredByBadge />
          <p className="text-[11px] leading-relaxed text-text-muted">
            Settings, rewards, spins and security rules are stored in PostgreSQL and apply to every screen.
          </p>
        </div>
      </aside>

      {/* Drawer (mobile) */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Admin navigation">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 overflow-y-auto border-r border-white/10 bg-background">
            <div className="flex h-16 items-center justify-between border-b border-white/[0.06] px-4">
              <BrandLogo size={32} subtitle="Admin Panel" />
              <button onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg text-text-secondary hover:text-white" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            {nav}
          </div>
        </div>
      )}

      {/* Mobile has no sidebar, so the badge floats instead. */}
      <PoweredBy className="lg:hidden" />

      <div className="lg:pl-72">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/[0.06] bg-background/75 px-4 backdrop-blur-xl lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setOpen(true)} className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 text-text-secondary hover:text-white lg:hidden" aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-text-muted">Admin Panel</p>
              <h1 className="truncate font-heading text-lg font-bold text-white">{current.label}</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <SaveStatusPill />
            {/* Opens a separate window (full page load), so prefetching "/" here was never used and only made this
                tab preload the Live Arena stylesheet ("preloaded but not used" console warning). */}
            <Link
              href="/"
              target="sales-arena-live"
              prefetch={false}
              className="inline-flex items-center gap-2 rounded-xl border border-secondary/30 bg-secondary/10 px-3.5 py-2 text-sm font-semibold text-secondary transition-colors hover:bg-secondary/20"
            >
              <ExternalLink className="h-4 w-4" />
              <span className="hidden sm:inline">Open Live Arena</span>
            </Link>
            <Link
              href="/admin/account"
              title={admin.email}
              className="hidden max-w-[14rem] truncate rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-medium text-text-secondary hover:text-white md:block"
              data-testid="admin-identity"
            >
              {admin.displayName || admin.email}
            </Link>
            <button
              onClick={signOut}
              disabled={signingOut}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-semibold text-text-secondary transition-colors hover:text-white disabled:opacity-50"
              data-testid="admin-logout"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">{signingOut ? "Signing out…" : "Sign out"}</span>
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl p-4 pb-20 lg:p-8 lg:pb-20">
          <AdminLiveSync />
          <HydrationGate>{children}</HydrationGate>
        </main>
      </div>
    </div>
  );
}
