import { AuthChrome } from "@/components/shell/AuthChrome";
import { getInviteByToken, InviteError } from "@/lib/auth/invites";
import { getCompany } from "@/lib/company";
import { accentCssVar, companyDisplayName } from "@/lib/company/settings";
import { InviteAcceptForm } from "./invite-form";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

export default async function InviteAcceptPage({ params }: Props) {
  const { token } = await params;
  const company = await getCompany();

  let invite: Awaited<ReturnType<typeof getInviteByToken>> | null = null;
  let errorMessage: string | null = null;
  try {
    invite = await getInviteByToken(token);
  } catch (err) {
    if (err instanceof InviteError) {
      errorMessage =
        err.status === 410
          ? "This invite link has expired or was already used."
          : "This invite link is invalid.";
    } else {
      errorMessage = "Could not load invite.";
    }
  }

  return (
    <AuthChrome
      companyName={company ? companyDisplayName(company) : undefined}
      accentColor={company ? accentCssVar(company.accentColor) : undefined}
      logoUrl={company?.logoPath ? "/api/settings/company/logo" : null}
      title="Accept invite"
      lede={
        invite
          ? "Choose a password to finish creating your account."
          : "This invite cannot be used."
      }
    >
      {invite ? (
        <InviteAcceptForm
          token={token}
          email={invite.email}
          name={invite.name}
          role={invite.role}
        />
      ) : (
        <p className="error" role="alert">
          {errorMessage}
        </p>
      )}
    </AuthChrome>
  );
}
