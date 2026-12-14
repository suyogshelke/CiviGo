import { createPortal } from 'react-dom';
import Modal from '../common/Modal';
import { APP_NAME, CITY, STATE, OPEN_STATUSES, PRIORITY_META, STATUS_META } from '../../utils/constants';
import { daysBetween, formatDate, formatDateTime, formatNumber, formatTicket } from '../../utils/formatters';

function DossierDocument({ analytics, complaints, officers, adminName }) {
  const generatedAt = new Date().toISOString();
  const deptRows = Object.entries(analytics.byDepartment || {}).map(([name, d]) => ({
    name,
    total: d.total,
    resolved: d.resolved,
    pending: Math.max(0, d.total - d.resolved),
    rate: d.total ? Math.round((d.resolved / d.total) * 100) : 0,
  }));

  const watchlist = (complaints || [])
    .filter((c) => OPEN_STATUSES.includes(c.status))
    .map((c) => {
      const age = daysBetween(c.createdAt);
      const sla = PRIORITY_META[c.priority]?.slaDays || 10;
      return { ...c, age, sla, overdue: Math.max(0, age - sla) };
    })
    .sort((a, b) => (b.overdue - a.overdue) || ((PRIORITY_META[b.priority]?.weight || 0) - (PRIORITY_META[a.priority]?.weight || 0)))
    .slice(0, 12);

  return (
    <div className="cp-print-dossier">
      {/* Branded Municipal Masthead */}
      <div className="d-flex justify-content-between align-items-start pb-3 mb-4 border-bottom border-2" style={{ borderColor: '#0284c7' }}>
        <div>
          <div className="d-flex align-items-center gap-2 mb-1">
            <span
              className="d-inline-flex align-items-center justify-content-center rounded-2 fw-bold"
              style={{ width: 32, height: 32, background: '#0b1120', color: '#38bdf8', fontSize: 16 }}
            >
              C
            </span>
            <div>
              <div className="fw-bold" style={{ fontSize: 18, color: '#0f172a', letterSpacing: '-0.02em' }}>
                {APP_NAME} · Municipal Operations Audit Dossier
              </div>
              <div style={{ fontSize: 12, color: '#475569' }}>
                {CITY}, {STATE} · Official SLA &amp; Civic Resolution Ledger
              </div>
            </div>
          </div>
        </div>
        <div className="text-end" style={{ fontSize: 11, color: '#475569' }}>
          <div><strong>Generated:</strong> {formatDateTime(generatedAt)}</div>
          <div><strong>Prepared By:</strong> {adminName || 'Municipal Administrator'}</div>
          <div><strong>Active Officers:</strong> {(officers || []).filter((o) => o.active !== false).length}</div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="row g-2 mb-4">
        {[
          { label: 'Total Tickets', val: formatNumber(analytics.totals.total), sub: `${analytics.totals.citizens} citizens` },
          { label: 'Resolved', val: formatNumber(analytics.totals.resolved), sub: `${analytics.totals.resolutionRate}% closure rate` },
          { label: 'Open Backlog', val: formatNumber(analytics.totals.pending), sub: `${analytics.totals.critical} critical open` },
          { label: 'Avg Turnaround', val: `${analytics.totals.avgResolutionDays}d`, sub: `${analytics.totals.avgRating} ★ citizen rating` },
        ].map((kpi) => (
          <div className="col-6 col-md-3" key={kpi.label}>
            <div className="p-2.5 rounded-3 border" style={{ background: '#f8fafc', borderColor: '#cbd5e1' }}>
              <div style={{ fontSize: 11, color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>{kpi.label}</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a' }}>{kpi.val}</div>
              <div style={{ fontSize: 11, color: '#475569' }}>{kpi.sub}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Department Performance Table */}
      <div className="mb-4 cp-print-avoid-break">
        <h6 className="fw-bold mb-2" style={{ color: '#0f172a', fontSize: 14 }}>
          1. Department Remediation Summary
        </h6>
        <table className="table table-sm table-bordered mb-0" style={{ fontSize: 12, color: '#0f172a', background: '#ffffff' }}>
          <thead style={{ background: '#f1f5f9' }}>
            <tr>
              <th>Department</th>
              <th className="text-end">Total</th>
              <th className="text-end">Resolved</th>
              <th className="text-end">Open</th>
              <th className="text-end">Resolution Rate</th>
            </tr>
          </thead>
          <tbody>
            {deptRows.map((d) => (
              <tr key={d.name}>
                <td className="fw-semibold">{d.name}</td>
                <td className="text-end">{d.total}</td>
                <td className="text-end text-success fw-semibold">{d.resolved}</td>
                <td className="text-end">{d.pending}</td>
                <td className="text-end fw-bold">{d.rate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Priority & SLA Watchlist */}
      <div className="mb-4 cp-print-avoid-break">
        <h6 className="fw-bold mb-2" style={{ color: '#0f172a', fontSize: 14 }}>
          2. Open Backlog &amp; SLA Watchlist (Top {watchlist.length})
        </h6>
        {watchlist.length === 0 ? (
          <p className="small text-muted mb-0">No open complaints pending remediation.</p>
        ) : (
          <table className="table table-sm table-bordered mb-0" style={{ fontSize: 11.5, color: '#0f172a', background: '#ffffff' }}>
            <thead style={{ background: '#f1f5f9' }}>
              <tr>
                <th>Ticket</th>
                <th>Title</th>
                <th>Department / Ward</th>
                <th>Priority</th>
                <th>Status</th>
                <th className="text-end">SLA Health</th>
              </tr>
            </thead>
            <tbody>
              {watchlist.map((c) => (
                <tr key={c.id}>
                  <td className="font-monospace fw-semibold">{formatTicket(c.id, c.createdAt)}</td>
                  <td>{c.title}</td>
                  <td>{c.departmentName}{c.wardName ? ` · ${c.wardName}` : ''}</td>
                  <td>{PRIORITY_META[c.priority]?.label || c.priority}</td>
                  <td>{STATUS_META[c.status]?.label || c.status}</td>
                  <td className={`text-end fw-semibold ${c.overdue > 0 ? 'text-danger' : 'text-success'}`}>
                    {c.overdue > 0 ? `${c.overdue}d overdue` : `${c.sla - c.age}d left`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer Verification */}
      <div className="d-flex justify-content-between align-items-center pt-3 border-top" style={{ borderColor: '#cbd5e1', fontSize: 11, color: '#64748b' }}>
        <span>Generated via {APP_NAME} Civic Operations Console · Printed {formatDate(generatedAt)}</span>
        <span>Official Audit Record · Page Layout A4</span>
      </div>
    </div>
  );
}

/** Branded print-to-PDF Audit Dossier preview modal + clean document.body print portal. */
export default function AuditDossierModal({ open, onClose, analytics, complaints, officers, adminName }) {
  const triggerPrint = () => {
    window.print();
  };

  return (
    <>
      <Modal
        open={open}
        title="Branded PDF Audit Dossier"
        onClose={onClose}
        size="modal-xl"
        footer={(
          <>
            <button type="button" className="btn btn-light" onClick={onClose}>Close</button>
            <button type="button" className="btn btn-primary fw-bold" onClick={triggerPrint}>
              <i className="bi bi-printer-fill me-2" />Print / Save as PDF
            </button>
          </>
        )}
      >
        <div className="rounded-3 p-3 p-md-4" style={{ background: '#ffffff', color: '#0f172a', maxHeight: '70vh', overflowY: 'auto' }}>
          <DossierDocument analytics={analytics} complaints={complaints} officers={officers} adminName={adminName} />
        </div>
      </Modal>

      {open && typeof document !== 'undefined' && createPortal(
        <div className="cp-print-only p-3">
          <DossierDocument analytics={analytics} complaints={complaints} officers={officers} adminName={adminName} />
        </div>,
        document.body,
      )}
    </>
  );
}

