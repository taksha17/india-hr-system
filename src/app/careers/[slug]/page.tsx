import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublicOpening } from "@/lib/recruitment/openings";
import { ApplyForm } from "./apply-form";

export const dynamic = "force-dynamic";

export default async function CareerDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const opening = await getPublicOpening(slug);
  if (!opening) notFound();

  return (
    <main className="page">
      <p>
        <Link href="/careers">← All openings</Link>
      </p>
      <h1>{opening.title}</h1>
      <p className="lede">
        {opening.location}
        {opening.salaryRange ? ` · ${opening.salaryRange}` : ""}
      </p>
      <div className="prose">{opening.description}</div>
      <h2>Apply</h2>
      {opening.status === "open" ? (
        <ApplyForm slug={opening.slug} />
      ) : (
        <p className="lede">This opening is closed and no longer accepts applications.</p>
      )}
    </main>
  );
}
