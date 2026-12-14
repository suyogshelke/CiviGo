import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import useApi from '../../hooks/useApi';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import PageHeader from '../../components/common/PageHeader';
import Loader from '../../components/common/Loader';
import ComplaintFilters from '../../components/complaints/ComplaintFilters';
import CityIssueMap from '../../components/maps/CityIssueMap';
import { OPEN_STATUSES, ROLES } from '../../utils/constants';

export default function CityMapPage() {
  useDocumentTitle('Issue Map');
  const { user } = useAuth();
  const navigate = useNavigate();
  const isOfficer = user?.role === ROLES.OFFICER;

  const [filters, setFilters] = useState({});
  const [openOnly, setOpenOnly] = useState(true);

  const { data: complaints, loading } = useApi(
    () => api.complaints.list(isOfficer ? { assignedOfficerId: user.id } : {}),
    [isOfficer, user?.id],
  );

  const filtered = useMemo(() => {
    let rows = complaints || [];
    if (openOnly) rows = rows.filter((c) => OPEN_STATUSES.includes(c.status));
    if (filters.status) rows = rows.filter((c) => c.status === filters.status);
    if (filters.priority) rows = rows.filter((c) => c.priority === filters.priority);
    if (filters.category) rows = rows.filter((c) => c.category === filters.category);
    if (filters.ward) rows = rows.filter((c) => c.wardName === filters.ward);
    return rows;
  }, [complaints, filters, openOnly]);

  const unpinnedCount = useMemo(
    () => filtered.filter((c) => c.latitude == null || c.longitude == null).length,
    [filtered],
  );

  const handleOpenComplaint = (c) => {
    navigate(isOfficer ? `/officer/complaints/${c.id}` : `/admin/complaints/${c.id}`);
  };

  return (
    <>
      <PageHeader
        eyebrow={isOfficer ? 'FIELD SPATIAL DISPATCH' : 'CITY SPATIAL TELEMETRY'}
        title={isOfficer ? 'Assigned Issue Map' : 'City Issue Map'}
        subtitle={
          isOfficer
            ? 'Visualize your assigned civic tickets geographically with cluster counts and SLA priorities.'
            : 'Monitor clustered municipal complaints across Pune wards color-coded by priority and status.'
        }
        actions={
          <div className="form-check form-switch d-flex align-items-center gap-2 m-0">
            <input
              id="openOnlySwitch"
              className="form-check-input"
              type="checkbox"
              checked={openOnly}
              onChange={(e) => setOpenOnly(e.target.checked)}
            />
            <label htmlFor="openOnlySwitch" className="form-check-label small fw-semibold text-white">
              Open issues only
            </label>
          </div>
        }
      />

      <div className="glass-panel p-3 mb-4 d-flex justify-content-between align-items-center flex-wrap gap-3">
        <ComplaintFilters
          value={filters}
          onChange={setFilters}
          show={isOfficer ? ['status', 'priority', 'category'] : ['status', 'priority', 'category', 'ward']}
        />
        <div className="small" style={{ color: 'var(--cp-text-secondary)' }}>
          Showing <strong>{filtered.length}</strong> tickets
          {unpinnedCount > 0 ? ` (${unpinnedCount} without GPS coordinates)` : ''}
        </div>
      </div>

      {loading ? (
        <Loader full label="Loading spatial complaint map…" />
      ) : (
        <CityIssueMap complaints={filtered} onOpenComplaint={handleOpenComplaint} />
      )}
    </>
  );
}

