"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import { BrandLogo } from "./BrandLogo";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: "home" },
  { href: "/admin/leads", label: "Leads", icon: "users" },
  { href: "/admin/bookings", label: "Bookings", icon: "calendar" },
  { href: "/admin/contacts", label: "Contacts", icon: "list" },
  { href: "/admin/contacts/import", label: "Import", icon: "upload" },
  { href: "/admin/lists", label: "Lists & segments", icon: "list" },
  { href: "/admin/campaigns", label: "Campaigns", icon: "send" },
  { href: "/admin/templates", label: "Templates", icon: "file" },
  { href: "/admin/suppression", label: "Suppression", icon: "ban" },
  { href: "/admin/content", label: "Website content", icon: "globe" },
  { href: "/admin/settings/applications", label: "Applications", icon: "layout", admin: true },
  { href: "/admin/settings", label: "Settings", icon: "settings", admin: true },
  { href: "/admin/audit", label: "Audit log", icon: "shield", admin: true },
];

export type SwitcherApp = { id: string; name: string; color: string; health: boolean };

export function Sidebar({ name, role, logout, apps, selectedId, select }: {
  name: string; role: string; logout: () => void;
  apps: SwitcherApp[]; selectedId: string | null; select: (fd: FormData) => void;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const active = (h: string) =>
    h === "/admin" ? path === h
      : h === "/admin/settings" ? path === h || (path.startsWith("/admin/settings/") && !path.startsWith("/admin/settings/applications"))
        : path === h || (path.startsWith(h + "/") && !(h === "/admin/contacts" && path.startsWith("/admin/contacts/import")));
  const current = apps.find((a) => a.id === selectedId);

  const switcher = (
    <form ref={formRef} action={select} className="px-3 pt-1">
      <input type="hidden" name="back" value={path} />
      <label className="mb-1 block px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400" htmlFor="app-switcher">Application</label>
      <div className="flex items-center gap-2 rounded-lg bg-white/10 px-2">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: current?.color ?? "conic-gradient(#3563f2,#15803d,#b45309,#7c3aed,#3563f2)" }} aria-hidden />
        <select id="app-switcher" name="app" defaultValue={selectedId ?? "all"} onChange={() => formRef.current?.requestSubmit()}
          className="w-full bg-transparent py-2 text-sm font-semibold text-white outline-none [&>option]:text-ink-900">
          <option value="all">All applications</option>
          {apps.map((a) => <option key={a.id} value={a.id}>{a.name}{a.health ? " · health" : ""}</option>)}
        </select>
      </div>
      <noscript><button className="mt-1 text-xs text-gray-300 underline">Switch</button></noscript>
    </form>
  );

  const nav = (
    <nav aria-label="CRM navigation" className="flex flex-col gap-0.5 p-3">
      {NAV.filter((n) => !n.admin || role === "ADMIN").map((n) => (
        <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} onClick={() => setOpen(false)}
          className={cn("avrix-rail-link flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium", active(n.href) ? "text-white" : "text-gray-300 hover:bg-white/10 hover:text-white")}>
          <Icon name={n.icon} className="h-4 w-4" />{n.label}
        </Link>
      ))}
    </nav>
  );
  return (
    <>
      <div className="flex items-center justify-between avrix-rail px-4 py-3 lg:hidden">
        <Link href="/admin"><BrandLogo reverse /></Link>
        <button type="button" className="avrix-mobile-menu flex items-center justify-center text-white" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open} aria-controls="crm-mobile-navigation"><Icon name={open ? "x" : "menu"} /></button>
      </div>
      {open && <div id="crm-mobile-navigation" className="avrix-rail pb-3 lg:hidden">{switcher}{nav}<Link href="/admin/account/security" onClick={() => setOpen(false)} className="mx-6 block rounded py-2 text-sm text-white">Account settings</Link><form action={logout} className="mx-6"><button className="py-2 text-sm text-white">Sign out</button></form></div>}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col avrix-rail lg:flex">
        <div className="px-5 py-5"><Link href="/admin"><BrandLogo reverse /></Link></div>
        {switcher}
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <div className="border-t border-white/10 p-4 text-sm">
          <Link href="/admin/account/security" className="block text-white hover:underline">{name}</Link>
          <p className="text-xs text-gray-400">{role === "ADMIN" ? "Administrator" : "Staff"}</p>
          <form action={logout}><button className="mt-3 flex items-center gap-2 text-xs text-gray-400 hover:text-white"><Icon name="logout" className="h-4 w-4" /> Sign out</button></form>
        </div>
      </aside>
    </>
  );
}
