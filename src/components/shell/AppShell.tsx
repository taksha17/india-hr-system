"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type CSSProperties, type ReactNode } from "react";
import { LogoutButton } from "@/app/logout-button";
import type { Role } from "@/lib/auth/rbac";
import { navItemsFor, type NavItem } from "./nav";

export type AppShellProps = {
  companyName: string;
  accentColor?: string;
  logoUrl?: string | null;
  user: { name: string; role: Role };
  children: ReactNode;
};

function groupItems(items: NavItem[]): { group: string; items: NavItem[] }[] {
  const order: string[] = [];
  const map = new Map<string, NavItem[]>();
  for (const item of items) {
    if (!map.has(item.group)) {
      order.push(item.group);
      map.set(item.group, []);
    }
    map.get(item.group)!.push(item);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}

function NavLinks({
  items,
  onNavigate,
}: {
  items: NavItem[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const groups = groupItems(items);

  return (
    <nav className="hrify-nav" aria-label="Primary">
      {groups.map(({ group, items: links }) => (
        <div key={group} className="hrify-nav-group">
          <p className="hrify-nav-label">{group}</p>
          <ul>
            {links.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={active ? "is-active" : undefined}
                    onClick={onNavigate}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell({
  companyName,
  accentColor,
  logoUrl,
  user,
  children,
}: AppShellProps) {
  const [open, setOpen] = useState(false);
  const items = navItemsFor(user.role);
  const accentStyle: CSSProperties | undefined = accentColor
    ? ({
        ["--hrify-accent"]: accentColor,
        ["--accent"]: accentColor,
      } as CSSProperties)
    : undefined;

  return (
    <div
      className={`hrify-shell${open ? " is-nav-open" : ""}`}
      style={accentStyle}
    >
      <aside className="hrify-sidebar" id="hrify-sidebar">
        <div className="hrify-brand">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="hrify-logo" src={logoUrl} alt="" width={36} height={36} />
          ) : null}
          <div>
            <Link href="/" className="hrify-wordmark" onClick={() => setOpen(false)}>
              Hrify
            </Link>
            <p className="hrify-company">{companyName}</p>
          </div>
        </div>
        <NavLinks items={items} onNavigate={() => setOpen(false)} />
      </aside>

      {open ? (
        <button
          type="button"
          className="hrify-backdrop"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      ) : null}

      <div className="hrify-main">
        <header className="hrify-topbar">
          <button
            type="button"
            className="hrify-menu-btn"
            aria-expanded={open}
            aria-controls="hrify-sidebar"
            onClick={() => setOpen((v) => !v)}
          >
            Menu
          </button>
          <div className="hrify-topbar-brand">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="hrify-logo-sm" src={logoUrl} alt="" width={24} height={24} />
            ) : null}
            <span className="hrify-wordmark-sm">Hrify</span>
            <span className="hrify-topbar-company">{companyName}</span>
          </div>
          <div className="hrify-user">
            <span className="who">
              {user.name} · {user.role}
            </span>
            <LogoutButton />
          </div>
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  );
}
