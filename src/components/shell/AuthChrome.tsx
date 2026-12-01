import type { CSSProperties, ReactNode } from "react";

/** Shared brand frame for login and setup (pre-auth). */
export function AuthChrome({
  companyName,
  accentColor,
  logoUrl,
  title,
  lede,
  children,
}: {
  companyName?: string;
  accentColor?: string;
  logoUrl?: string | null;
  title: string;
  lede: string;
  children: ReactNode;
}) {
  const accentStyle: CSSProperties | undefined = accentColor
    ? ({
        ["--hrify-accent"]: accentColor,
        ["--accent"]: accentColor,
      } as CSSProperties)
    : undefined;

  return (
    <div className="hrify-auth" style={accentStyle}>
      <main className="card hrify-auth-card">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="hrify-logo" src={logoUrl} alt="" width={48} height={48} />
        ) : null}
        <p className="hrify-wordmark">Hrify</p>
        {companyName ? <p className="hrify-auth-company">{companyName}</p> : null}
        <h1>{title}</h1>
        <p className="lede">{lede}</p>
        {children}
      </main>
    </div>
  );
}
