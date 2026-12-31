import { Db, one } from './db';

/** Call inside the transaction that creates the document; the row lock serialises concurrent callers. */
export async function nextNumber(db: Db, docType: string): Promise<string> {
  const row = await one<{ year: number; last_value: string; prefix: string; padding: number }>(db,
    `WITH seq AS (
       INSERT INTO document_sequences (doc_type, year, last_value)
       VALUES ($1, extract(year FROM now() AT TIME ZONE 'Asia/Kolkata')::int, 1)
       ON CONFLICT (doc_type, year) DO UPDATE SET last_value = document_sequences.last_value + 1
       RETURNING *)
     SELECT seq.year, seq.last_value, r.prefix, r.padding FROM seq JOIN numbering_rules r USING (doc_type)`,
    [docType]);
  return `${row!.prefix}-${row!.year}-${row!.last_value.padStart(row!.padding, '0')}`;
}
