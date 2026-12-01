import type { ReactNode } from "react";

/** Shared brand frame for login and setup (pre-auth). */
export function AuthChrome({
  companyName,
  title,
  lede,
  children,
}: {
  companyName?: string;
  title: string;
  lede: string;
  children: ReactNode;
}) {
  return (
    <div className="hrify-auth">
      <main className="card hrify-auth-card">
        <p className="hrify-wordmark">Hrify</p>
        {companyName ? <p className="hrify-auth-company">{companyName}</p> : null}
        <h1>{title}</h1>
        <p className="lede">{lede}</p>
        {children}
      </main>
    </div>
  );
}
