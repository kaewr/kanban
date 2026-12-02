// PostgREST returns at most `max_rows` (1000 locally and on Supabase cloud by default) per request,
// silently. Reads that can grow past that go through fetchAll(), one page at a time.

/** Rows per request; must not exceed the API's max_rows. */
export const PAGE_SIZE = 1000;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/**
 * Reads every row by calling `page(from, to)` (inclusive range, like `.range()`) until a short page.
 * The query must be ordered by something unique (add the primary key last), or rows can repeat or be
 * skipped between pages. Any failing page fails the whole read: never half the data.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ data: T[]; error: null } | { data: null; error: { message: string } }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < PAGE_SIZE) return { data: rows, error: null };
  }
}
