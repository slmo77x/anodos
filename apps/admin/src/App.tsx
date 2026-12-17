import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  FileText,
  RefreshCw,
  Settings,
  Shield,
  Swords,
  Users,
} from 'lucide-react';

type AdminTab = 'health' | 'jobs' | 'users' | 'challenges' | 'reports' | 'audit' | 'config';

const DEFAULT_API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8787';

export function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API);
  const [token, setToken] = useState(() => sessionStorage.getItem('anodos_admin_token') ?? '');
  const [connected, setConnected] = useState(false);
  const [tab, setTab] = useState<AdminTab>('health');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [jobs, setJobs] = useState<Array<Record<string, unknown>>>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [challenges, setChallenges] = useState<Array<Record<string, unknown>>>([]);
  const [reports, setReports] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [configs, setConfigs] = useState<Array<{ key: string; value: unknown; updatedAt: string }>>([]);

  const adminFetch = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(`${apiUrl.replace(/\/+$/, '')}${path}`, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(init?.headers ?? {}),
        },
      });
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(json.error?.message ?? `HTTP ${res.status}`);
      }
      return json as T;
    },
    [apiUrl, token],
  );

  const loadCurrentTab = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      if (tab === 'health') {
        const data = await adminFetch<Record<string, unknown>>('/api/v1/admin/overview');
        setOverview(data);
        setConnected(true);
      } else if (tab === 'jobs') {
        const data = await adminFetch<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/sync-jobs');
        setJobs(data.items);
      } else if (tab === 'users') {
        const data = await adminFetch<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/users');
        setUsers(data.items);
      } else if (tab === 'challenges') {
        const data = await adminFetch<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/challenges');
        setChallenges(data.items);
      } else if (tab === 'reports') {
        const data = await adminFetch<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/reports');
        setReports(data.items);
      } else if (tab === 'audit') {
        const data = await adminFetch<{ items: Array<Record<string, unknown>> }>('/api/v1/admin/audit-logs');
        setAuditLogs(data.items);
      } else if (tab === 'config') {
        const data = await adminFetch<{ items: Array<{ key: string; value: unknown; updatedAt: string }> }>('/api/v1/admin/config');
        setConfigs(data.items);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin request failed');
      if (tab === 'health') setConnected(false);
    } finally {
      setLoading(false);
    }
  }, [adminFetch, tab, token]);

  useEffect(() => {
    if (connected) {
      void loadCurrentTab();
    }
  }, [connected, tab, loadCurrentTab]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    sessionStorage.setItem('anodos_admin_token', token);
    await loadCurrentTab();
  };

  if (!connected) {
    return (
      <div className="auth-box card">
        <div className="brand" style={{ borderBottom: 'none', padding: 0, marginBottom: 16 }}>
          <img src="/favicon.svg" width={40} height={40} alt="ANODOS" />
          <div>
            <h1>ANODOS OPS</h1>
            <span>Isolated RBAC Operations Console</span>
          </div>
        </div>
        <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 16 }}>
          Restricted exclusively to verified ANODOS administrators and moderators. Standard user tokens are rejected with HTTP 403.
        </p>
        <form onSubmit={handleSignIn} style={{ display: 'grid', gap: 12 }}>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>ANODOS API URL</label>
            <input className="input" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>Admin Session Bearer Token</label>
            <input
              className="input"
              type="password"
              placeholder="anodos_..."
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          {error ? <div className="pill pill-bad" style={{ padding: 10 }}>{error}</div> : null}
          <button className="btn btn-primary" type="submit" disabled={!token || loading}>
            {loading ? 'Verifying RBAC...' : 'Authenticate Admin Console'}
          </button>
        </form>
      </div>
    );
  }

  const metrics = (overview?.metrics as Record<string, number> | undefined) ?? {};

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.svg" width={34} height={34} alt="ANODOS" />
          <div>
            <h1>ANODOS</h1>
            <span>OPS CONSOLE</span>
          </div>
        </div>
        {(
          [
            ['health', 'System Health', Activity],
            ['jobs', 'Sync Jobs', RefreshCw],
            ['users', 'Users', Users],
            ['challenges', 'Challenges', Swords],
            ['reports', 'Abuse Reports', AlertTriangle],
            ['audit', 'Audit Logs', FileText],
            ['config', 'Service Config', Settings],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            className={`nav-btn ${tab === key ? 'active' : ''}`}
            onClick={() => setTab(key)}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}

        <button
          className="nav-btn"
          style={{ marginTop: 'auto', color: 'var(--crimson)' }}
          onClick={() => {
            sessionStorage.removeItem('anodos_admin_token');
            setToken('');
            setConnected(false);
          }}
        >
          <Shield size={16} />
          Lock Console
        </button>
      </aside>

      <main className="main">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <h2 style={{ fontSize: 22 }}>ANODOS Operations — {tab.toUpperCase()}</h2>
          <button className="btn" onClick={() => void loadCurrentTab()}>
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {error ? <div className="card" style={{ borderColor: 'var(--crimson)', color: 'var(--crimson)' }}>{error}</div> : null}

        {tab === 'health' && overview ? (
          <>
            <div className="grid-4">
              <div className="metric"><div className="metric-label">Total Users</div><div className="metric-val">{metrics.totalUsers ?? 0}</div></div>
              <div className="metric"><div className="metric-label">Active Challenges</div><div className="metric-val" style={{ color: 'var(--azure)' }}>{metrics.activeChallenges ?? 0}</div></div>
              <div className="metric"><div className="metric-label">Open Abuse Reports</div><div className="metric-val" style={{ color: 'var(--gold)' }}>{metrics.openAbuseReports ?? 0}</div></div>
              <div className="metric"><div className="metric-label">Failed Sync Jobs</div><div className="metric-val" style={{ color: 'var(--crimson)' }}>{metrics.failedSyncJobs ?? 0}</div></div>
              <div className="metric"><div className="metric-label">Cached CF Problems</div><div className="metric-val">{metrics.cachedCatalogProblems ?? 0}</div></div>
              <div className="metric"><div className="metric-label">OIDC Status</div><div className="metric-val" style={{ fontSize: 18 }}>{overview.oidcConfigured ? 'Configured' : 'Awaiting Secret'}</div></div>
            </div>
            <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong>Manual Codeforces Catalog Sync</strong>
                <div style={{ color: 'var(--muted)', fontSize: 12 }}>Triggers rate-limited problemset refresh into D1.</div>
              </div>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await adminFetch('/api/v1/admin/sync-jobs/catalog', { method: 'POST' });
                  void loadCurrentTab();
                }}
              >
                Trigger Catalog Sync
              </button>
            </div>
          </>
        ) : null}

        {tab === 'jobs' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Type</th><th>Target</th><th>Status</th><th>Items</th><th>Error</th><th>Created</th></tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={String(j.id)}>
                    <td>{String(j.job_type)}</td>
                    <td>{String(j.target_key)}</td>
                    <td><span className={`pill ${j.status === 'completed' ? 'pill-ok' : j.status === 'failed' ? 'pill-bad' : 'pill-warn'}`}>{String(j.status)}</span></td>
                    <td>{String(j.items_synced ?? 0)}</td>
                    <td style={{ color: 'var(--crimson)' }}>{String(j.error_message ?? '—')}</td>
                    <td>{String(j.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'users' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Handle</th><th>Role</th><th>Status</th><th>Rating</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={String(u.id)}>
                    <td><strong>{String(u.handle)}</strong></td>
                    <td>{String(u.role)}</td>
                    <td><span className={`pill ${u.status === 'active' ? 'pill-ok' : 'pill-bad'}`}>{String(u.status)}</span></td>
                    <td>{String(u.rating ?? 'Unrated')}</td>
                    <td>
                      <button
                        className={`btn ${u.status === 'active' ? 'btn-danger' : 'btn-primary'}`}
                        onClick={async () => {
                          await adminFetch(`/api/v1/admin/users/${String(u.id)}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ status: u.status === 'active' ? 'suspended' : 'active' }),
                          });
                          void loadCurrentTab();
                        }}
                      >
                        {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'challenges' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>ID</th><th>Status</th><th>Band</th><th>Problems</th><th>Duration</th><th>Action</th></tr>
              </thead>
              <tbody>
                {challenges.map((ch) => (
                  <tr key={String(ch.id)}>
                    <td>{String(ch.id).slice(0, 8)}</td>
                    <td><span className="pill pill-warn">{String(ch.status)}</span></td>
                    <td>{String(ch.difficulty_min)}–{String(ch.difficulty_max)}</td>
                    <td>{String(ch.problem_count)}</td>
                    <td>{String(ch.duration_minutes)}m</td>
                    <td>
                      {ch.status === 'active' || ch.status === 'pending' ? (
                        <button
                          className="btn btn-danger"
                          onClick={async () => {
                            await adminFetch(`/api/v1/admin/challenges/${String(ch.id)}/cancel`, {
                              method: 'POST',
                              body: JSON.stringify({ reason: 'Admin console moderation' }),
                            });
                            void loadCurrentTab();
                          }}
                        >
                          Cancel Match
                        </button>
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'reports' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Reporter</th><th>Target</th><th>Reason</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={String(r.id)}>
                    <td>{String(r.reporter_handle)}</td>
                    <td>{String(r.target_type)}:{String(r.target_id).slice(0, 8)}</td>
                    <td>{String(r.reason)} — {String(r.details)}</td>
                    <td><span className="pill pill-warn">{String(r.status)}</span></td>
                    <td>
                      {r.status === 'open' || r.status === 'reviewing' ? (
                        <button
                          className="btn btn-primary"
                          onClick={async () => {
                            await adminFetch(`/api/v1/admin/reports/${String(r.id)}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'resolved', resolutionNote: 'Reviewed via Admin Console' }),
                            });
                            void loadCurrentTab();
                          }}
                        >
                          Resolve
                        </button>
                      ) : 'Done'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'audit' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Time</th><th>Actor</th><th>Action</th><th>Resource</th></tr>
              </thead>
              <tbody>
                {auditLogs.map((al) => (
                  <tr key={String(al.id)}>
                    <td>{String(al.created_at)}</td>
                    <td>{String(al.actor_handle ?? 'system')}</td>
                    <td><code>{String(al.action)}</code></td>
                    <td>{String(al.resource_type)} {al.resource_id ? `(${String(al.resource_id).slice(0, 8)})` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'config' ? (
          <div className="card">
            <table className="table">
              <thead>
                <tr><th>Key</th><th>Value</th><th>Updated</th></tr>
              </thead>
              <tbody>
                {configs.map((cfg) => (
                  <tr key={cfg.key}>
                    <td><code>{cfg.key}</code></td>
                    <td><code>{JSON.stringify(cfg.value)}</code></td>
                    <td>{cfg.updatedAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </main>
    </div>
  );
}
