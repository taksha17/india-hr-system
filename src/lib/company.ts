import { getDb, schema } from "@/lib/db/client";
import type { Company } from "@/lib/db/schema";

/** The single company for this install, or null before setup has run. */
export async function getCompany(): Promise<Company | null> {
  const [company] = await getDb().select().from(schema.companies).limit(1);
  return company ?? null;
}
