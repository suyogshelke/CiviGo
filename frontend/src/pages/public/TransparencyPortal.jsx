import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import useApi from '../../hooks/useApi';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import StatCard from '../../components/common/StatCard';
import Loader from '../../components/common/Loader';
import EmptyState from '../../components/common/EmptyState';
import PriorityBadge from '../../components/common/PriorityBadge';
import TrendChart from '../../components/charts/TrendChart';
import AttachmentGallery from '../../components/complaints/AttachmentGallery';
import { CATEGORIES, ROLES } from '../../utils/constants';
import { formatDate, formatNumber, formatTicket } from '../../utils/formatters';

function getComplianceVariant(rate) {
  if (rate >= 80) return 'success';
  if (rate >= 50) return 'warning';
  return 'danger';
}

function getHeatBadge(score) {
  if (score >= 75) return { label: 'Hotspot', variant: 'danger' };
  if (score >= 45) return { label: 'Elevated', variant: 'warning' };
  return { label: 'Moderate', variant: 'info' };
}

/** Public no-login civic accountability scorecard, ward heat rankings, and proof gallery. */
export default function TransparencyPortal() {
  useDocumentTitle('Public Civic Transparency Portal');
  const { user, isAuthenticated } = useAuth();
  const { data, loading, error, refetch } = useApi(() => api.analytics.transparency(), []);

  if (loading) return <Loader full label="Loading public municipal scorecard…" />;
  if (error || !data) {
    return (
      <div className="container py-5">
        <EmptyState
          icon="bi-bar-chart-line"
          title="Transparency feed unavailable"
          message="Could not reach the municipal scorecard right now. Please try again shortly."
          action={<button className="btn btn-primary" onClick={refetch}>Retry</button>}
        />
      </div>
    );
  }

  const { totals = {}, departmentScorecard = [], wardRankings = [], recentResolutions = [], trend = [] } = data;
  const reportTarget = isAuthenticated && user?.role === ROLES.CITIZEN ? '/citizen/submit' : '/register';

  return (
    <div className="container py-4 py-lg-5" style={{ maxWidth: 1180 }}>
      {/* Hero Banner */}
      <div className="glass-panel border-glow rounded-4 p-4 p-lg-5 mb-4 shadow-2xl">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div>
            <div className="d-inline-flex align-items-center gap-2 px-3 py-1 rounded-pill mb-2" style={{ background: 'rgba(56, 189, 248, 0.1)', border: '1px solid rgba(56, 189, 248, 0.25)' }}>
              <span className="live-dot" />
              <span className="cp-eyebrow text-cyan mb-0" style={{ fontSize: '0.7rem' }}>
                OPEN MUNICIPAL ACCOUNTABILITY
              </span>
            </div>
            <h1 className="fw-bold text-white mb-2" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              Public Civic Transparency Portal
            </h1>
            <p className="mb-0" style={{ color: 'var(--cp-text-muted)', maxWidth: 660 }}>
              Live citywide performance across {formatNumber(totals.total)} civic reports — inspect department SLA scorecards, ward heat rankings, and verified before/after field resolution proof without signing in.
            </p>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <Link to="/track" className="btn btn-outline-light d-inline-flex align-items-center gap-2">
              <i className="bi bi-search text-cyan" />
              <span>Track Ticket</span>
            </Link>
            <Link to={reportTarget} className="btn btn-primary fw-bold d-inline-flex align-items-center gap-2 shadow-lg">
              <i className="bi bi-megaphone-fill" />
              <span>Report Issue</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Citywide KPIs */}
      <div className="row g-3 mb-4">
        <div className="col-6 col-lg-3">
          <StatCard
            label="City Resolution Rate"
            value={`${totals.resolutionRate ?? 0}%`}
            icon="bi-check2-circle"
            variant="success"
            hint={`${formatNumber(totals.resolved)} of ${formatNumber(totals.total)} resolved`}
          />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard
            label="On-Time SLA Score"
            value={`${totals.slaComplianceRate ?? 0}%`}
            icon="bi-shield-check"
            variant={getComplianceVariant(totals.slaComplianceRate ?? 0)}
            hint="Resolved within priority target"
          />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard
            label="Avg Turnaround"
            value={`${totals.avgResolutionDays ?? '0.0'}d`}
            icon="bi-clock-history"
            variant="info"
            hint={`Citizen rating: ${totals.avgRating ?? '0.0'} ★`}
          />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard
            label="Citizen Upvotes"
            value={formatNumber(totals.totalUpvotes)}
            icon="bi-hand-thumbs-up"
            variant="primary"
            hint={`${formatNumber(totals.pending)} open (${formatNumber(totals.critical)} critical)`}
          />
        </div>
      </div>

      {/* Department SLA Scorecard + 6-Month Velocity */}
      <div className="row g-4 mb-4">
        <div className="col-lg-7">
          <div className="glass-panel border-glow rounded-4 p-4 h-100 shadow-xl">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div>
                <h5 className="fw-bold text-white mb-0" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
                  <i className="bi bi-building-check text-cyan me-2" />Department SLA Scorecards
                </h5>
                <small style={{ color: 'var(--cp-text-muted)' }}>
                  Ranked by on-time SLA compliance and closure velocity
                </small>
              </div>
              <span className="badge badge-soft">{departmentScorecard.length} Departments</span>
            </div>

            {departmentScorecard.length === 0 ? (
              <p className="small text-muted mb-0">No active departments available yet.</p>
            ) : (
              <div className="d-flex flex-column gap-3">
                {departmentScorecard.map((dept) => {
                  const slaVariant = getComplianceVariant(dept.slaComplianceRate);
                  return (
                    <div key={dept.id} className="glass-card p-3 rounded-3">
                      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-1.5">
                        <div>
                          <span className="fw-semibold text-white">{dept.name}</span>
                          <span className="badge badge-soft ms-2 font-monospace" style={{ fontSize: '0.68rem' }}>
                            {dept.code}
                          </span>
                        </div>
                        <div className="d-flex align-items-center gap-2 small">
                          {dept.avgRating && (
                            <span className="text-warning fw-semibold">
                              <i className="bi bi-star-fill me-1" />{dept.avgRating}
                            </span>
                          )}
                          <span className={`badge bg-${slaVariant}-subtle text-${slaVariant} fw-bold`}>
                            {dept.slaComplianceRate}% SLA Met
                          </span>
                        </div>
                      </div>
                      <div className="progress mb-2" style={{ height: 7 }}>
                        <div
                          className={`progress-bar bg-${slaVariant}`}
                          style={{ width: `${dept.slaComplianceRate}%` }}
                        />
                      </div>
                      <div className="d-flex flex-wrap justify-content-between gap-2 small" style={{ color: 'var(--cp-text-muted)', fontSize: '0.78rem' }}>
                        <span>Resolved: <strong className="text-white">{dept.resolved}/{dept.total}</strong> ({dept.resolutionRate}%)</span>
                        <span>Open Backlog: <strong className="text-white">{dept.open}</strong></span>
                        <span>Avg Time: <strong className="text-white">{dept.avgResolutionDays}d</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="col-lg-5 d-flex flex-column gap-4">
          <div className="glass-panel border-glow rounded-4 p-4 shadow-xl">
            <h5 className="fw-bold text-white mb-1" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              <i className="bi bi-graph-up text-cyan me-2" />6-Month Resolution Pulse
            </h5>
            <small className="d-block mb-3" style={{ color: 'var(--cp-text-muted)' }}>
              Monthly incoming civic reports vs verified closures
            </small>
            <TrendChart data={trend} height={240} />
          </div>

          <div className="glass-panel border-glow rounded-4 p-4 shadow-xl flex-grow-1">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div>
                <h5 className="fw-bold text-white mb-0" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
                  <i className="bi bi-fire text-warning me-2" />Ward-Wise Heat Rankings
                </h5>
                <small style={{ color: 'var(--cp-text-muted)' }}>
                  Ordered by open queue intensity &amp; community upvotes
                </small>
              </div>
            </div>

            {wardRankings.length === 0 ? (
              <p className="small text-muted mb-0">No ward telemetry recorded yet.</p>
            ) : (
              <div className="d-flex flex-column gap-2.5">
                {wardRankings.map((w, idx) => {
                  const heat = getHeatBadge(w.heatScore);
                  return (
                    <div key={w.ward} className="glass-card p-2.5 rounded-3">
                      <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
                        <div className="d-flex align-items-center gap-2 overflow-hidden">
                          <span className="badge bg-dark text-cyan font-monospace">#{idx + 1}</span>
                          <span className="small fw-semibold text-white text-truncate">{w.ward}</span>
                        </div>
                        <span className={`badge bg-${heat.variant}-subtle text-${heat.variant}`} style={{ fontSize: '0.68rem' }}>
                          {heat.label} · {w.open} open
                        </span>
                      </div>
                      <div className="progress mb-1.5" style={{ height: 5 }}>
                        <div className={`progress-bar bg-${heat.variant}`} style={{ width: `${w.heatScore}%` }} />
                      </div>
                      <div className="d-flex justify-content-between small" style={{ color: 'var(--cp-text-muted)', fontSize: '0.74rem' }}>
                        <span>{w.total} total ({w.resolutionRate}% resolved)</span>
                        <span>
                          {w.critical > 0 && <span className="text-danger fw-semibold me-2">{w.critical} critical</span>}
                          <i className="bi bi-hand-thumbs-up me-1 text-cyan" />{w.upvotes}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recently Resolved Before / After Proof Gallery */}
      <div className="glass-panel border-glow rounded-4 p-4 p-lg-5 shadow-xl">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
          <div>
            <h4 className="fw-bold text-white mb-1" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              <i className="bi bi-patch-check-fill text-success me-2" />Recently Resolved — Before &amp; After Verification
            </h4>
            <p className="small mb-0" style={{ color: 'var(--cp-text-muted)' }}>
              Recent civic fixes audited with reporter site evidence and field officer completion photos.
            </p>
          </div>
          <Link to="/track" className="btn btn-sm btn-outline-primary">
            Verify any ticket ID <i className="bi bi-arrow-right ms-1" />
          </Link>
        </div>

        {recentResolutions.length === 0 ? (
          <EmptyState
            icon="bi-camera"
            title="No resolved public showcases yet"
            message="Completed field repairs with photographic evidence will appear here automatically."
          />
        ) : (
          <div className="row g-4">
            {recentResolutions.map((item) => {
              const cat = CATEGORIES[item.category];
              return (
                <div className="col-md-6" key={item.id}>
                  <div className="glass-card rounded-4 p-3.5 h-100 d-flex flex-column">
                    <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                      <div>
                        <Link
                          to={`/track?id=${item.id}`}
                          className="small fw-bold font-monospace text-cyan text-decoration-none"
                        >
                          {formatTicket(item.id, item.createdAt)} <i className="bi bi-box-arrow-up-right ms-1" />
                        </Link>
                        <h6 className="fw-bold text-white mb-1 mt-0.5">{item.title}</h6>
                        <div className="small d-flex flex-wrap gap-2" style={{ color: 'var(--cp-text-muted)', fontSize: '0.78rem' }}>
                          <span><i className={`bi ${cat?.icon || 'bi-tag'} me-1`} />{item.categoryLabel}</span>
                          <span><i className="bi bi-building me-1" />{item.departmentName}</span>
                          {item.ward && <span><i className="bi bi-geo-alt me-1" />{item.ward}</span>}
                        </div>
                      </div>
                      <div className="d-flex flex-column align-items-end gap-1 flex-shrink-0">
                        <PriorityBadge priority={item.priority} />
                        {item.turnaroundDays != null && (
                          <span className="badge bg-success-subtle text-success" style={{ fontSize: '0.68rem' }}>
                            Fixed in {item.turnaroundDays}d
                          </span>
                        )}
                      </div>
                    </div>

                    {item.resolutionNote && (
                      <p className="small mb-3 px-2.5 py-2 rounded-3" style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', color: 'var(--cp-text)' }}>
                        <i className="bi bi-check2-all text-success me-1.5" />
                        {item.resolutionNote}
                      </p>
                    )}

                    <div className="row g-3 mt-auto">
                      <div className="col-sm-6">
                        <div className="small fw-semibold mb-1.5 text-warning" style={{ fontSize: '0.74rem' }}>
                          <i className="bi bi-exclamation-circle me-1" />Before (Reported)
                        </div>
                        <AttachmentGallery
                          attachments={item.beforePhotos}
                          emptyHint="No initial photo uploaded."
                        />
                      </div>
                      <div className="col-sm-6">
                        <div className="small fw-semibold mb-1.5 text-success" style={{ fontSize: '0.74rem' }}>
                          <i className="bi bi-patch-check me-1" />After (Field Proof)
                        </div>
                        <AttachmentGallery
                          attachments={item.afterPhotos}
                          emptyHint="Resolution verified on timeline."
                        />
                      </div>
                    </div>

                    <div className="d-flex justify-content-between align-items-center pt-2.5 mt-3 border-top small" style={{ borderColor: 'var(--cp-border)', color: 'var(--cp-text-muted)', fontSize: '0.75rem' }}>
                      <span>Resolved {formatDate(item.resolvedAt || item.createdAt)}</span>
                      <div className="d-flex align-items-center gap-3">
                        {item.upvoteCount > 0 && (
                          <span><i className="bi bi-hand-thumbs-up me-1 text-cyan" />{item.upvoteCount} supported</span>
                        )}
                        {item.rating && (
                          <span className="text-warning fw-semibold">
                            <i className="bi bi-star-fill me-1" />{item.rating}/5
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

