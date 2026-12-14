import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../context/ToastContext';
import useDebounce from '../../hooks/useDebounce';
import StatusBadge from '../common/StatusBadge';
import PriorityBadge from '../common/PriorityBadge';
import { NEARBY_RADIUS_KM, UPVOTE_THRESHOLDS } from '../../utils/constants';
import { formatTicket, timeAgo } from '../../utils/formatters';

function getNextEscalationHint(priority, count) {
  if (priority === 'CRITICAL') return `${count} upvotes · Critical priority`;
  if (count < UPVOTE_THRESHOLDS.HIGH && ['LOW', 'MEDIUM'].includes(priority)) {
    return `${count}/${UPVOTE_THRESHOLDS.HIGH} to High`;
  }
  if (count < UPVOTE_THRESHOLDS.CRITICAL) {
    return `${count}/${UPVOTE_THRESHOLDS.CRITICAL} to Critical`;
  }
  return `${count} upvotes`;
}

/**
 * Queries open complaints matching the selected ward+category or GPS coords
 * and lets citizens upvote ("Me Too") instead of submitting a duplicate ticket.
 */
export default function NearbyDuplicatesPanel({ ward, category, latitude, longitude }) {
  const { user } = useAuth();
  const toast = useToast();
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const queryKey = JSON.stringify({
    ward: ward || '',
    category: category || '',
    lat: latitude ? Number(latitude).toFixed(4) : '',
    lng: longitude ? Number(longitude).toFixed(4) : '',
  });
  const debouncedKey = useDebounce(queryKey, 300);

  useEffect(() => {
    const parsed = JSON.parse(debouncedKey);
    const hasWardCat = Boolean(parsed.ward && parsed.category);
    const hasGps = Boolean(parsed.lat && parsed.lng);

    if (!hasWardCat && !hasGps) {
      setMatches([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    api.complaints
      .nearby({
        ward: parsed.ward || undefined,
        category: parsed.category || undefined,
        lat: parsed.lat || undefined,
        lng: parsed.lng || undefined,
        radiusKm: NEARBY_RADIUS_KM,
        limit: 4,
      })
      .then((rows) => {
        if (!cancelled) setMatches(rows || []);
      })
      .catch(() => {
        if (!cancelled) setMatches([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedKey]);

  const handleUpvote = async (c) => {
    if (busyId) return;
    setBusyId(c.id);
    try {
      const updated = await api.complaints.upvote(c.id);
      setMatches((prev) => prev.map((item) => (item.id === c.id ? { ...item, ...updated } : item)));
      if (updated.escalated) {
        toast.success(`Upvoted! Ticket auto-escalated to ${updated.priority} priority.`);
      } else if (updated.upvoted) {
        toast.success('Upvoted existing issue ("Me Too") — no duplicate needed!');
      } else {
        toast.info('Removed your upvote.');
      }
    } catch (err) {
      toast.error(err.message || 'Could not update upvote.');
    } finally {
      setBusyId(null);
    }
  };

  if (!loading && matches.length === 0) return null;

  return (
    <div
      className="glass-card p-3.5 rounded-3"
      style={{
        background: 'rgba(245, 158, 11, 0.08)',
        border: '1px solid rgba(245, 158, 11, 0.35)',
      }}
    >
      <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
        <div className="d-flex align-items-center gap-2">
          <i className="bi bi-exclamation-diamond-fill text-warning" />
          <span className="fw-bold text-white small">
            Similar Open Issues Nearby ({matches.length})
          </span>
        </div>
        {loading && <span className="spinner-border spinner-border-sm text-cyan" role="status" />}
      </div>
      <p className="small mb-2.5" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.8rem' }}>
        Before filing a duplicate, upvote (&ldquo;Me Too&rdquo;) an existing open ticket. Issues auto-escalate to <strong>High</strong> at {UPVOTE_THRESHOLDS.HIGH} and <strong>Critical</strong> at {UPVOTE_THRESHOLDS.CRITICAL} upvotes.
      </p>

      <div className="d-flex flex-column gap-2">
        {matches.map((c) => {
          const isOwn = c.citizenId === user?.id;
          const count = c.upvoteCount ?? 0;
          return (
            <div
              key={c.id}
              className="p-2.5 rounded-3 d-flex justify-content-between align-items-center gap-3 flex-wrap"
              style={{
                background: 'var(--cp-card)',
                border: '1px solid var(--cp-border)',
              }}
            >
              <div className="flex-grow-1 overflow-hidden" style={{ minWidth: 220 }}>
                <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                  <span className="font-monospace text-cyan fw-bold" style={{ fontSize: '0.75rem' }}>
                    {formatTicket(c.id, c.createdAt)}
                  </span>
                  <StatusBadge status={c.status} />
                  <PriorityBadge priority={c.priority} subtle />
                  {c.distanceKm != null && (
                    <span className="badge badge-soft" style={{ fontSize: '0.68rem' }}>
                      <i className="bi bi-pin-map me-1 text-cyan" />
                      {c.distanceKm} km away
                    </span>
                  )}
                </div>
                <div className="fw-semibold text-white small text-truncate">{c.title}</div>
                <div className="small" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.74rem' }}>
                  {c.wardName}{c.landmark ? ` · ${c.landmark}` : ''} · {timeAgo(c.createdAt)} · {getNextEscalationHint(c.priority, count)}
                </div>
              </div>

              <div className="d-flex align-items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  className={`btn btn-sm ${c.hasUpvoted ? 'btn-primary' : 'btn-outline-primary'}`}
                  disabled={busyId === c.id || isOwn}
                  onClick={() => handleUpvote(c)}
                  title={isOwn ? 'You reported this complaint' : 'Upvote this issue instead of filing a duplicate'}
                >
                  <i className={`bi ${c.hasUpvoted ? 'bi-hand-thumbs-up-fill' : 'bi-hand-thumbs-up'}`} />
                  <span>{isOwn ? 'Yours' : c.hasUpvoted ? 'Upvoted' : 'Me Too'} ({count})</span>
                </button>
                <Link to={`/citizen/complaints/${c.id}`} className="btn btn-sm btn-outline-light">
                  View
                </Link>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
