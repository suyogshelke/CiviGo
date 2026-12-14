import { useState } from 'react';
import { api, USE_MOCK } from '../../api';
import useApi from '../../hooks/useApi';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { useToast } from '../../context/ToastContext';
import PageHeader from '../../components/common/PageHeader';
import ConfirmModal from '../../components/common/ConfirmModal';
import PriorityBadge from '../../components/common/PriorityBadge';
import {
  APP_NAME, APP_TAGLINE, CITY, STATE, CATEGORY_KEYS, WARDS, PRIORITY, PRIORITY_META,
} from '../../utils/constants';

function statusBadgeClass(state) {
  if (['online', 'connected', 'configured'].includes(state)) return 'bg-success-subtle text-success';
  if (['fallback', 'console', 'ephemeral'].includes(state)) return 'bg-warning-subtle text-warning';
  return 'bg-danger-subtle text-danger';
}

export default function Settings() {
  useDocumentTitle('Settings & System Health');
  const toast = useToast();
  const { data: departments } = useApi(() => api.departments.list(), []);
  const { data: health, loading: healthLoading, refetch: refetchHealth } = useApi(() => api.system.getHealth(), []);

  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendingAlerts, setSendingAlerts] = useState(false);

  const resetData = async () => {
    setBusy(true);
    try {
      await api.system.reset();
      toast.success('Demo data restored to its original state. Reloading…');
      setTimeout(() => window.location.reload(), 900);
    } catch (err) {
      toast.error(err.message || 'Could not reset the demo data.');
      setBusy(false);
      setConfirm(false);
    }
  };

  const triggerSlaEmails = async () => {
    if (sendingAlerts) return;
    setSendingAlerts(true);
    try {
      const res = await api.system.sendSlaAlerts(false);
      if (res.breachedCount === 0) {
        toast.info('No overdue SLA complaints need email alerts right now.');
      } else {
        toast.success(
          `SLA check complete (${res.emailMode}): sent ${res.emailsSent} alert${res.emailsSent === 1 ? '' : 's'}, ${res.skippedCount} already notified.`,
        );
      }
      refetchHealth();
    } catch (err) {
      toast.error(err.message || 'Could not dispatch SLA email alerts.');
    } finally {
      setSendingAlerts(false);
    }
  };

  const info = [
    { label: 'Application', value: APP_NAME },
    { label: 'Version', value: '2.6.0' },
    { label: 'Jurisdiction', value: `${CITY}, ${STATE}` },
    { label: 'Backend Engine', value: USE_MOCK ? 'In-browser mock' : 'Django REST Framework' },
    { label: 'Departments', value: (departments || []).length || '—' },
    { label: 'Issue categories', value: CATEGORY_KEYS.length },
    { label: 'Wards covered', value: WARDS.length },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="System settings &amp; health"
        subtitle={APP_TAGLINE}
        actions={
          <div className="d-flex gap-2 flex-wrap">
            <button
              type="button"
              className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
              onClick={() => refetchHealth()}
              disabled={healthLoading}
            >
              <i className={`bi bi-arrow-clockwise ${healthLoading ? 'spin' : ''}`} />
              <span>Refresh Health</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm d-inline-flex align-items-center gap-2"
              onClick={triggerSlaEmails}
              disabled={sendingAlerts}
            >
              <i className="bi bi-envelope-exclamation-fill" />
              <span>{sendingAlerts ? 'Dispatching…' : 'Send SLA Breach Emails'}</span>
            </button>
          </div>
        }
      />

      {/* Live System Health Telemetry */}
      <div className="glass-panel border-glow rounded-4 p-4 mb-4 shadow-xl">
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
          <div>
            <h6 className="fw-bold text-white mb-0 d-flex align-items-center gap-2">
              <span className="live-dot" />
              <span>Live System Health</span>
            </h6>
            <small style={{ color: 'var(--cp-text-muted)' }}>
              Real-time runtime probe across Django API, Database, Gemini AI, Cloud Storage, and Email Delivery.
            </small>
          </div>
          {health && (
            <span className={`badge ${health.status === 'healthy' ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning'}`}>
              {health.status === 'healthy' ? 'ALL SYSTEMS OPERATIONAL' : 'DEGRADED'}
            </span>
          )}
        </div>

        {health ? (
          <div className="row g-3">
            <div className="col-md-6 col-xl-3">
              <div className="glass-card p-3 rounded-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-1.5">
                  <span className="small fw-bold text-white"><i className="bi bi-hdd-rack text-cyan me-1.5" />Django Backend</span>
                  <span className={`badge ${statusBadgeClass(health.django?.status)}`}>{health.django?.status}</span>
                </div>
                <div className="small" style={{ color: 'var(--cp-text-muted)' }}>
                  <div>Version: <strong className="text-white">{health.django?.version}</strong></div>
                  <div>Python: <strong className="text-white">{health.django?.pythonVersion}</strong></div>
                  <div>Auto-Dispatch: <strong className="text-white">{health.django?.autoDispatchEnabled ? 'Enabled' : 'Manual'}</strong></div>
                </div>
              </div>
            </div>

            <div className="col-md-6 col-xl-3">
              <div className="glass-card p-3 rounded-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-1.5">
                  <span className="small fw-bold text-white"><i className="bi bi-database-check text-cyan me-1.5" />Database</span>
                  <span className={`badge ${statusBadgeClass(health.database?.status)}`}>{health.database?.engine}</span>
                </div>
                <div className="small" style={{ color: 'var(--cp-text-muted)' }}>
                  <div>Ping Latency: <strong className="text-white">{health.database?.latencyMs != null ? `${health.database.latencyMs} ms` : '—'}</strong></div>
                  <div>Tickets: <strong className="text-white">{health.database?.counts?.complaints ?? 0}</strong></div>
                  <div>Users: <strong className="text-white">{health.database?.counts?.users ?? 0}</strong></div>
                </div>
              </div>
            </div>

            <div className="col-md-6 col-xl-3">
              <div className="glass-card p-3 rounded-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-1.5">
                  <span className="small fw-bold text-white"><i className="bi bi-stars text-cyan me-1.5" />Gemini AI</span>
                  <span className={`badge ${statusBadgeClass(health.gemini?.status)}`}>
                    {health.gemini?.configured ? 'Live Key Active' : 'Smart Fallback'}
                  </span>
                </div>
                <div className="small" style={{ color: 'var(--cp-text-muted)' }}>
                  <div>Model: <strong className="text-white font-monospace" style={{ fontSize: '0.76rem' }}>{health.gemini?.model}</strong></div>
                  <div>Voice &amp; Photo: <strong className="text-white">Ready</strong></div>
                  <div>Languages: <strong className="text-white">MR / HI / EN</strong></div>
                </div>
              </div>
            </div>

            <div className="col-md-6 col-xl-3">
              <div className="glass-card p-3 rounded-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-1.5">
                  <span className="small fw-bold text-white"><i className="bi bi-cloud-check text-cyan me-1.5" />Storage &amp; Mail</span>
                  <span className={`badge ${statusBadgeClass(health.storage?.status)}`}>
                    {health.storage?.persistent ? 'Cloud Persistent' : 'Local Disk'}
                  </span>
                </div>
                <div className="small" style={{ color: 'var(--cp-text-muted)' }}>
                  <div>Media: <strong className="text-white">{health.storage?.provider}</strong></div>
                  <div>Email: <strong className="text-white">{health.email?.provider}</strong></div>
                  <div>Overdue SLA: <strong className={health.email?.pendingSlaBreaches > 0 ? 'text-warning' : 'text-success'}>{health.email?.pendingSlaBreaches ?? 0} open</strong></div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <p className="small text-muted mb-0">Probing runtime health…</p>
        )}
      </div>

      <div className="row g-4">
        <div className="col-lg-6">
          <div className="card card-body p-4 h-100">
            <h6 className="fw-bold mb-3"><i className="bi bi-info-circle me-2 text-primary" />System information</h6>
            <dl className="row small mb-0">
              {info.map((row) => (
                <div className="col-12 d-flex justify-content-between py-2 border-bottom" key={row.label}>
                  <dt className="text-muted fw-normal mb-0">{row.label}</dt>
                  <dd className="fw-semibold mb-0">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <div className="col-lg-6">
          <div className="card card-body p-4 h-100">
            <h6 className="fw-bold mb-3"><i className="bi bi-stopwatch me-2 text-primary" />Service-level targets</h6>
            <p className="text-secondary small">Target resolution windows applied to each priority level.</p>
            <div className="table-responsive">
              <table className="table align-middle mb-0">
                <thead><tr><th>Priority</th><th className="text-center">SLA target</th></tr></thead>
                <tbody>
                  {Object.values(PRIORITY).map((p) => (
                    <tr key={p}>
                      <td><PriorityBadge priority={p} /></td>
                      <td className="text-center fw-semibold">{PRIORITY_META[p].slaDays} days</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="col-12">
          <div className="card card-body p-4">
            <h6 className="fw-bold mb-2"><i className="bi bi-hdd-network me-2 text-primary" />Django API &amp; Environment Wiring</h6>
            <p className="text-secondary small mb-2">
              {USE_MOCK
                ? 'The app is currently running against the built-in browser mock backend for offline demos. Set '
                : 'The app is connected to the live Django REST API (PostgreSQL on Render / SQLite locally). Toggle '}
              <code>VITE_USE_MOCK_API</code> in <code>frontend/.env</code>
              {USE_MOCK ? ' to ' : ' to '}<code>{USE_MOCK ? 'false' : 'true'}</code>
              {USE_MOCK ? ' and start Django (`python manage.py runserver`) to switch to the live database.' : ' for offline demo mode.'}
            </p>
            <span className={`badge ${USE_MOCK ? 'bg-info-subtle text-info' : 'bg-success-subtle text-success'}`}>
              <i className={`bi ${USE_MOCK ? 'bi-cpu' : 'bi-check-circle'} me-1`} />
              {USE_MOCK ? 'Mock sandbox active' : 'Live Django API connected'}
            </span>
          </div>
        </div>

        {USE_MOCK && (
          <div className="col-12">
            <div className="card card-body p-4 border-danger-subtle">
              <h6 className="fw-bold text-danger mb-2"><i className="bi bi-exclamation-octagon me-2" />Danger zone</h6>
              <div className="d-flex justify-content-between align-items-center flex-wrap gap-3">
                <p className="text-secondary small mb-0" style={{ maxWidth: 560 }}>
                  Restore all demo data — complaints, officers, citizens and departments — to the original seeded state.
                  This clears any changes you made during this session and cannot be undone.
                </p>
                <button className="btn btn-outline-danger" onClick={() => setConfirm(true)} disabled={busy}>
                  <i className="bi bi-arrow-counterclockwise me-2" />Reset demo data
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal
        open={confirm}
        title="Reset all demo data?"
        message="Every complaint, account and department will be restored to the original seeded demo state. This cannot be undone."
        confirmLabel="Reset everything"
        variant="danger"
        busy={busy}
        onConfirm={resetData}
        onCancel={() => !busy && setConfirm(false)}
      />
    </>
  );
}
