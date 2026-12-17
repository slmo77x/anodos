import type { D1Database } from '@cloudflare/workers-types';

const dayMs = 86_400_000;
const utcDay = (date: Date) => date.toISOString().slice(0, 10);

export function recordDownload(db: D1Database, version: string, now: Date) {
  return db.prepare(`INSERT INTO download_requests (day, version, count) VALUES (?, ?, 1)
    ON CONFLICT(day, version) DO UPDATE SET count = download_requests.count + 1`)
    .bind(utcDay(now), version).run();
}

export async function readDownloadStats(db: D1Database, now = new Date()) {
  const today = utcDay(now);
  const days = Array.from({ length: 30 }, (_, index) => utcDay(new Date(now.getTime() - (29 - index) * dayMs)));
  const [versions, recent] = await db.batch<{ version: string; count: number } | { day: string; count: number }>([
    db.prepare('SELECT version, SUM(count) AS count FROM download_requests GROUP BY version ORDER BY version DESC'),
    db.prepare('SELECT day, SUM(count) AS count FROM download_requests WHERE day BETWEEN ? AND ? GROUP BY day')
      .bind(days[0], today),
  ]);
  if (!versions?.success || !recent?.success) throw new Error('Download totals are unavailable');
  const versionCounts = versions.results as { version: string; count: number }[];
  const dailyCounts = new Map((recent.results as { day: string; count: number }[]).map(({ day, count }) => [day, count]));
  const series = days.map(day => ({ day, count: dailyCounts.get(day) ?? 0 }));
  const sum = (rows: { count: number }[]) => rows.reduce((total, row) => total + row.count, 0);
  return {
    total: sum(versionCounts), today: dailyCounts.get(today) ?? 0, last7: sum(series.slice(-7)),
    last30: sum(series), series, versions: versionCounts, updatedAt: now.toISOString(),
  };
}

export type DownloadStats = Awaited<ReturnType<typeof readDownloadStats>>;
