import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useToast } from '../../context/ToastContext';
import useApi from '../../hooks/useApi';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import PriorityBadge from '../../components/common/PriorityBadge';
import ComplaintFilters from '../../components/complaints/ComplaintFilters';
import { formatTicket, formatDate, truncate } from '../../utils/formatters';
import { OPEN_STATUSES, PRIORITY, PRIORITY_META } from '../../utils/constants';

export default function AllComplaints() {
  useDocumentTitle('All complaints');
  const navigate = useNavigate();
  const toast = useToast();
  const [filters, setFilters] = useState({});
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkOfficerId, setBulkOfficerId] = useState('');
  const [bulkPriority, setBulkPriority] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingToggle, setSavingToggle] = useState(false);

  const { data, loading, refetch } = useApi(() => api.complaints.list({}), []);
  const { data: officers, refetch: refetchOfficers } = useApi(() => api.users.list('OFFICER'), []);
  const { data: dispatchCfg, refetch: refetchSettings } = useApi(() => api.system.getDispatchSettings(), []);

  const rows = useMemo(() => {
    let r = data || [];
    if (filters.status) r = r.filter((c) => c.status === filters.status);
    if (filters.priority) r = r.filter((c) => c.priority === filters.priority);
    if (filters.category) r = r.filter((c) => c.category === filters.category);
    if (filters.ward) r = r.filter((c) => c.wardName === filters.ward);
    return r;
  }, [data, filters]);

  const activeOfficers = useMemo(
    () => (officers || [])
      .filter((o) => o.active !== false)
      .sort((a, b) => (a.openComplaintCount ?? 0) - (b.openComplaintCount ?? 0)),
    [officers],
  );

  const unassignedOpenIds = useMemo(
    () => (data || [])
      .filter((c) => OPEN_STATUSES.includes(c.status) && !c.assignedOfficerId)
      .map((c) => c.id),
    [data],
  );

  const autoDispatchEnabled = Boolean(dispatchCfg?.autoDispatchEnabled);

  const toggleAutoDispatch = async () => {
    if (savingToggle) return;
    setSavingToggle(true);
    try {
      const nextState = !autoDispatchEnabled;
      await api.system.setDispatchSettings({ autoDispatchEnabled: nextState });
      toast.success(`Auto-dispatch on new complaints turned ${nextState ? 'ON' : 'OFF'}.`);
      refetchSettings();
    } catch (err) {
      toast.error(err.message || 'Could not update auto-dispatch setting.');
    } finally {
      setSavingToggle(false);
    }
  };

  const runBulk = async (payload, verb) => {
    if (busy || !payload.ids?.length) return;
    setBusy(true);
    try {
      const res = await api.complaints.bulkAction(payload);
      const skippedMsg = res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : '';
      toast.success(`${verb}: updated ${res.updatedCount} ticket${res.updatedCount === 1 ? '' : 's'}${skippedMsg}.`);
      setSelectedIds([]);
      setBulkOfficerId('');
      setBulkPriority('');
      await Promise.all([refetch(), refetchOfficers()]);
    } catch (err) {
      toast.error(err.message || 'Bulk action failed.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'id', label: 'Ref', sortable: true, value: (r) => r.id, render: (r) => <span className="fw-semibold text-primary">{formatTicket(r.id, r.createdAt)}</span> },
    { key: 'title', label: 'Complaint', sortable: true, render: (r) => (
      <div><div className="fw-semibold">{truncate(r.title, 44)}</div><small className="text-muted">{r.categoryLabel}</small></div>
    ) },
    { key: 'departmentName', label: 'Department', sortable: true },
    { key: 'assignedOfficerName', label: 'Officer', sortable: true, render: (r) => r.assignedOfficerName || <span className="text-muted small">Unassigned</span> },
    { key: 'priority', label: 'Priority', sortable: true, value: (r) => PRIORITY_META[r.priority].weight, render: (r) => <PriorityBadge priority={r.priority} /> },
    { key: 'status', label: 'Status', sortable: true, render: (r) => <StatusBadge status={r.status} /> },
    { key: 'createdAt', label: 'Filed', sortable: true, value: (r) => new Date(r.createdAt).getTime(), render: (r) => formatDate(r.createdAt) },
    { key: 'action', label: '', render: () => <i className="bi bi-chevron-right text-muted" /> },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="All complaints"
        subtitle="Monitor, load-balance, bulk-assign, and manage every complaint in the system."
        actions={
          <div className="d-flex align-items-center gap-3 flex-wrap">
            <label className="form-check form-switch d-flex align-items-center gap-2 mb-0 px-3 py-1.5 rounded-3 glass-panel border-glow cursor-pointer">
              <input
                type="checkbox"
                className="form-check-input m-0 cursor-pointer"
                checked={autoDispatchEnabled}
                onChange={toggleAutoDispatch}
                disabled={savingToggle}
              />
              <span className="small text-white fw-semibold">
                Auto-Dispatch New Tickets: <span className={autoDispatchEnabled ? 'text-success' : 'text-muted'}>{autoDispatchEnabled ? 'ON' : 'OFF'}</span>
              </span>
            </label>
            <button
              type="button"
              className="btn btn-primary d-inline-flex align-items-center gap-2 shadow-lg"
              disabled={busy || unassignedOpenIds.length === 0}
              onClick={() => runBulk({ ids: unassignedOpenIds, action: 'AUTO_ASSIGN' }, 'Load-balanced dispatch')}
            >
              <i className="bi bi-lightning-charge-fill" />
              <span>Auto-Dispatch Unassigned ({unassignedOpenIds.length})</span>
            </button>
          </div>
        }
      />

      {selectedIds.length > 0 && (
        <div className="glass-panel border-glow rounded-4 p-3 mb-3 d-flex flex-wrap align-items-center gap-2.5 shadow-lg">
          <span className="badge badge-glow px-3 py-2 fw-bold">
            {selectedIds.length} selected
          </span>

          <button
            type="button"
            className="btn btn-sm btn-info text-dark fw-semibold d-inline-flex align-items-center gap-1"
            disabled={busy}
            onClick={() => runBulk({ ids: selectedIds, action: 'AUTO_ASSIGN' }, 'Auto-assigned')}
          >
            <i className="bi bi-lightning-charge-fill" />
            <span>Auto-Assign Least-Loaded</span>
          </button>

          <div className="input-group input-group-sm" style={{ width: 'auto', minWidth: 260 }}>
            <select
              className="form-select"
              value={bulkOfficerId}
              onChange={(e) => setBulkOfficerId(e.target.value)}
              disabled={busy}
            >
              <option value="">Assign to officer…</option>
              {activeOfficers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.fullName} — {o.departmentName || 'General'} ({o.openComplaintCount ?? 0} open)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !bulkOfficerId}
              onClick={() => runBulk({ ids: selectedIds, action: 'ASSIGN', officerId: Number(bulkOfficerId) }, 'Bulk assigned')}
            >
              Assign
            </button>
          </div>

          <div className="input-group input-group-sm" style={{ width: 'auto', minWidth: 200 }}>
            <select
              className="form-select"
              value={bulkPriority}
              onChange={(e) => setBulkPriority(e.target.value)}
              disabled={busy}
            >
              <option value="">Set priority…</option>
              {Object.values(PRIORITY).map((p) => (
                <option key={p} value={p}>{PRIORITY_META[p].label}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-outline-warning"
              disabled={busy || !bulkPriority}
              onClick={() => runBulk({ ids: selectedIds, action: 'PRIORITY', priority: bulkPriority }, 'Bulk priority')}
            >
              Apply
            </button>
          </div>

          <button
            type="button"
            className="btn btn-sm btn-link text-muted ms-auto text-decoration-none"
            onClick={() => setSelectedIds([])}
            disabled={busy}
          >
            <i className="bi bi-x-lg me-1" />Clear selection
          </button>
        </div>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        pageSize={25}
        searchable
        selectable
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        searchPlaceholder="Search all complaints…"
        onRowClick={(r) => navigate(`/admin/complaints/${r.id}`)}
        toolbar={<ComplaintFilters value={filters} onChange={setFilters} show={['status', 'priority', 'category', 'ward']} />}
        emptyTitle="No complaints match"
        emptyMessage="Adjust the filters to see more."
      />
    </>
  );
}
