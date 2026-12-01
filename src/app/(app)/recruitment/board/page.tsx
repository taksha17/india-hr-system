import Link from "next/link";
import { can, type Role } from "@/lib/auth/rbac";
import { getCurrentUser } from "@/lib/auth/session";
import { listBoard, type Stage } from "@/lib/recruitment/pipeline";
import { BoardActions } from "./board-actions";

export const dynamic = "force-dynamic";

const COLUMN_STAGES: Stage[] = ["applied", "screening", "interview", "offer", "hired", "rejected"];

export default async function RecruitmentBoardPage() {
  const user = (await getCurrentUser())!;
  const role = user.role as Role;
  if (!can(role, "recruitment:manage")) {
    return (
      <section>
        <h1>Pipeline</h1>
        <p className="lede">You don&apos;t have access to the recruitment board.</p>
      </section>
    );
  }

  const cards = await listBoard({ id: user.id, role });
  const byStage = Object.fromEntries(COLUMN_STAGES.map((s) => [s, cards.filter((c) => c.stage === s)])) as Record<
    Stage,
    typeof cards
  >;

  return (
    <section>
      <div className="row">
        <h1>Pipeline</h1>
        <Link href="/recruitment">Openings</Link>
      </div>
      <p className="lede">Move candidates through screening, interview, offer and hire.</p>

      {cards.length === 0 ? (
        <div className="empty">
          <h2>No applications yet</h2>
          <p>
            Publish an opening on <Link href="/recruitment">Recruitment</Link>; applications appear here when candidates apply.
          </p>
        </div>
      ) : (
        <div className="board-grid">
          {COLUMN_STAGES.map((stage) => (
            <div key={stage} className="board-column">
              <h2>
                {stage} <span>({byStage[stage].length})</span>
              </h2>
              <ul>
                {byStage[stage].map((c) => (
                  <li key={c.id}>
                    <strong>{c.name}</strong>
                    <div>{c.openingTitle}</div>
                    <div className="muted">{c.email}</div>
                    <BoardActions applicationId={c.id} stage={c.stage} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
