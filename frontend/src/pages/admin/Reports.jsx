import { useState } from 'react';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import useApi from '../../hooks/useApi';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { useToast } from '../../context/ToastContext';
import PageHeader from '../../components/common/PageHeader';
import StatCard from '../../components/common/StatCard';
import Loader from '../../components/common/Loader';
import AuditDossierModal from '../../components/admin/AuditDossierModal';
import { toCsv, downloadCsv } from '../../utils/csv';
import { formatTicket, formatDate, formatNumber } from '../../utils/formatters';
import { CATEGORIES, PRIORITY_META, STATUS_META } from '../../utils/constants';

const today = () => new Date().toISOString().slice(0, 10);

export default function Reports() {
  useDocumentTitle('Reports');
  const { user } = useAuth();
  const toast = useToast();
  const [dossierOpen, setDossierOpen] = useState(false);
  const { data: analytics, loading: la } = useApi(() => api.analytics.overview(), []);
  const { data: complaints, loading: lc } = useApi(() => api.complaints.list({}), []);
  const { data: officers, loading: lo } = useApi(() => api.users.list('OFFICER'), []);

  if (la || lc || lo || !analytics) return <Loader full />;

  const exportRegister = () => {
    const csv = toCsv(complaints, [
      { label: 'Reference', value: (r) => formatTicket(r.id, r.createdAt) },
      { label: 'Title', key: 'title' },
      { label: 'Category', value: (r) => r.categoryLabel },
      { label: 'Department', key: 'departmentName' },
      { label: 'Officer', value: (r) => r.assignedOfficerName || 'Unassigned' },
      { label: 'Priority', value: (r) => PRIORITY_META[r.priority].label },
      { label: 'Status', value: (r) => STATUS_META[r.status].label },
      { label: 'Ward', key: 'wardName' },
      { label: 'Landmark', key: 'landmark' },
      { label: 'Citizen', key: 'citizenName' },
      { label: 'Filed on', value: (r) => formatDate(r.createdAt) },
      { label: 'Resolved on', value: (r) => (r.resolvedAt ? formatDate(r.resolvedAt) : '') },
      { label: 'Rating', value: (r) => (r.feedback ? r.feedback.rating : '') },
    ]);
    downloadCsv(`civigo_complaints_${today()}.csv`, csv);
    toast.success('Complaint register exported.');
  };

  const exportDepartments = () => {
    const rows = Object.entries(analytics.byDepartment).map(([name, d]) => ({
      name, total: d.total, resolved: d.resolved,
      pending: d.total - d.resolved,
      rate: d.total ? Math.round((d.resolved / d.total) * 100) : 0,
    }));
    const csv = toCsv(rows, [
      { label: 'Department', key: 'name' },
      { label: 'Total complaints', key: 'total' },
      { label: 'Resolved', key: 'resolved' },
      { label: 'Pending', key: 'pending' },
      { label: 'Resolution rate (%)', key: 'rate' },
    ]);
    downloadCsv(`civigo_departments_${today()}.csv`, csv);
    toast.success('Department summary exported.');
  };

  const exportCategories = () => {
    const rows = Object.entries(analytics.byCategory)
      .map(([key, value]) => ({ category: CATEGORIES[key]?.label || key, value }))
      .sort((a, b) => b.value - a.value);
    const csv = toCsv(rows, [
      { label: 'Category', key: 'category' },
      { label: 'Complaints', key: 'value' },
    ]);
    downloadCsv(`civigo_categories_${today()}.csv`, csv);
    toast.success('Category summary exported.');
  };

  const exportOfficers = () => {
    const csv = toCsv(officers, [
      { label: 'Officer', key: 'fullName' },
      { label: 'Email', key: 'email' },
      { label: 'Department', key: 'departmentName' },
      { label: 'Designation', key: 'designation' },
      { label: 'Assigned complaints', value: (r) => r.assignedCount ?? 0 },
      { label: 'Status', value: (r) => (r.active ? 'Active' : 'Inactive') },
    ]);
    downloadCsv(`civigo_officers_${today()}.csv`, csv);
    toast.success('Officer performance exported.');
  };

  const reports = [
    { title: 'Complaint register', desc: 'Every complaint with category, department, officer, status, ward and rating.', icon: 'bi-card-list', count: `${complaints.length} records`, action: exportRegister },
    { title: 'Department summary', desc: 'Totals, resolved counts and resolution rate for each department.', icon: 'bi-building', count: `${Object.keys(analytics.byDepartment).length} departments`, action: exportDepartments },
    { title: 'Category summary', desc: 'Complaint volume broken down by civic issue category.', icon: 'bi-tags', count: `${Object.keys(analytics.byCategory).length} categories`, action: exportCategories },
    { title: 'Officer performance', desc: 'Workload and status for every field officer.', icon: 'bi-person-badge', count: `${officers.length} officers`, action: exportOfficers },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Reporting"
        title="Reports &amp; exports"
        subtitle="Download CSV extracts or generate a branded PDF Audit Dossier for municipal review meetings."
        actions={
          <button
            type="button"
            className="btn btn-primary fw-bold d-inline-flex align-items-center gap-2 shadow-lg"
            onClick={() => setDossierOpen(true)}
          >
            <i className="bi bi-file-earmark-pdf-fill" />
            <span>Preview &amp; Print PDF Audit Dossier</span>
          </button>
        }
      />

      <div className="row g-3 mb-4">
        <div className="col-6 col-lg-3"><StatCard label="Total complaints" value={formatNumber(analytics.totals.total)} icon="bi-card-list" variant="primary" /></div>
        <div className="col-6 col-lg-3"><StatCard label="Resolved" value={formatNumber(analytics.totals.resolved)} icon="bi-check2-circle" variant="success" /></div>
        <div className="col-6 col-lg-3"><StatCard label="Pending" value={formatNumber(analytics.totals.pending)} icon="bi-hourglass-split" variant="warning" /></div>
        <div className="col-6 col-lg-3"><StatCard label="Resolution rate" value={`${analytics.totals.resolutionRate}%`} icon="bi-graph-up-arrow" variant="info" /></div>
      </div>

      {/* Branded PDF Dossier Spotlight Card */}
      <div className="glass-panel border-glow rounded-4 p-4 mb-4 d-flex flex-wrap justify-content-between align-items-center gap-3 shadow-xl">
        <div className="d-flex align-items-start gap-3">
          <div className="stat-icon text-cyan"><i className="bi bi-file-earmark-pdf-fill" /></div>
          <div>
            <h6 className="fw-bold text-white mb-1">Executive Municipal PDF Audit Dossier</h6>
            <p className="small mb-0" style={{ color: 'var(--cp-text-muted)' }}>
              A4 print-ready summary containing citywide KPIs, department remediation rates, and the top overdue SLA watchlist.
            </p>
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setDossierOpen(true)}>
          <i className="bi bi-printer-fill me-2" />Open PDF Dossier
        </button>
      </div>

      <div className="row g-4">
        {reports.map((r) => (
          <div className="col-md-6" key={r.title}>
            <div className="card card-body p-4 h-100 hover-lift">
              <div className="d-flex align-items-start gap-3">
                <div className="stat-icon text-primary"><i className={`bi ${r.icon}`} /></div>
                <div className="flex-grow-1">
                  <h6 className="fw-bold mb-1">{r.title}</h6>
                  <p className="text-secondary small mb-2">{r.desc}</p>
                  <span className="badge badge-soft">{r.count}</span>
                </div>
              </div>
              <button className="btn btn-outline-primary mt-3 w-100" onClick={r.action}>
                <i className="bi bi-download me-2" />Export CSV
              </button>
            </div>
          </div>
        ))}
      </div>

      <AuditDossierModal
        open={dossierOpen}
        onClose={() => setDossierOpen(false)}
        analytics={analytics}
        complaints={complaints}
        officers={officers}
        adminName={user?.fullName}
      />
    </>
  );
}
