import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { timeAgo } from '../../utils/formatters';

const ICON_BY_TYPE = {
  SLA_BREACH: 'bi-exclamation-octagon-fill',
  SLA_WARNING: 'bi-alarm-fill',
  ESCALATION: 'bi-graph-up-arrow',
  ASSIGNED: 'bi-person-check-fill',
  STATUS_UPDATE: 'bi-arrow-repeat',
  REOPENED: 'bi-arrow-counterclockwise',
  CITIZEN_COMMENT: 'bi-chat-dots-fill',
};

const COLOR_BY_SEVERITY = {
  danger: 'text-danger bg-danger-subtle',
  warning: 'text-warning bg-warning-subtle',
  success: 'text-success bg-success-subtle',
  info: 'text-info bg-info-subtle',
};

export default function NotificationBell() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const containerRef = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!isAuthenticated) return;
    if (!silent) setLoading(true);
    try {
      const res = await api.notifications.list();
      setItems(res?.items || []);
      setUnreadCount(res?.unreadCount || 0);
    } catch {
      // Keep quiet on background poll errors
    } finally {
      if (!silent) setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setItems([]);
      setUnreadCount(0);
      setOpen(false);
      return undefined;
    }
    load({ silent: true });
    const timer = window.setInterval(() => load({ silent: true }), 60000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated, location.pathname, load]);

  useEffect(() => {
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    };
    const onEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, []);

  if (!isAuthenticated) return null;

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) load({ silent: items.length > 0 });
  };

  const handleItemClick = async (item) => {
    setOpen(false);
    if (!item.read) {
      setItems((prev) => prev.map((x) => (x.key === item.key ? { ...x, read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      try {
        const res = await api.notifications.markRead({ key: item.key });
        setItems(res?.items || []);
        setUnreadCount(res?.unreadCount || 0);
      } catch {
        // Ignore non-critical mark-read error on navigation
      }
    }
    if (item.link) navigate(item.link);
  };

  const handleMarkAll = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      const res = await api.notifications.markRead({ all: true });
      setItems(res?.items || []);
      setUnreadCount(res?.unreadCount || 0);
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="position-relative" ref={containerRef}>
      <button
        type="button"
        className="btn btn-light position-relative d-inline-flex align-items-center justify-content-center"
        style={{ width: 38, height: 38, padding: 0, borderRadius: 10 }}
        onClick={handleToggle}
        aria-label="Notifications"
        title="SLA alerts & notifications"
      >
        <i className={`bi ${unreadCount > 0 ? 'bi-bell-fill text-cyan' : 'bi-bell'}`} />
        {unreadCount > 0 && (
          <span className="cp-notif-badge">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="dropdown-menu show cp-notif-menu position-absolute end-0 mt-2 p-0 shadow-lg">
          <div className="d-flex align-items-center justify-content-between px-3 py-2.5 border-bottom" style={{ borderColor: 'var(--cp-border)' }}>
            <div className="d-flex align-items-center gap-2">
              <span className="fw-bold text-white small">Notifications</span>
              {unreadCount > 0 && (
                <span className="badge badge-glow" style={{ fontSize: '0.66rem' }}>
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-sm btn-link text-cyan text-decoration-none px-1.5 py-0"
                style={{ fontSize: '0.75rem' }}
                disabled={markingAll || unreadCount === 0}
                onClick={handleMarkAll}
              >
                Mark all read
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light px-1.5 py-0"
                onClick={() => load()}
                title="Refresh notifications"
                aria-label="Refresh notifications"
              >
                <i className={`bi bi-arrow-clockwise ${loading ? 'spin' : ''}`} style={{ fontSize: '0.8rem' }} />
              </button>
            </div>
          </div>

          <div className="cp-notif-list overflow-auto">
            {loading && items.length === 0 ? (
              <div className="p-4 text-center small text-muted">
                <span className="spinner-border spinner-border-sm text-cyan me-2" />
                Checking alerts…
              </div>
            ) : items.length === 0 ? (
              <div className="p-4 text-center small" style={{ color: 'var(--cp-text-secondary)' }}>
                <i className="bi bi-check2-circle fs-4 text-cyan d-block mb-1" />
                You&apos;re all caught up — no active alerts.
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`cp-notif-item w-100 text-start border-0 border-bottom d-flex align-items-start gap-2.5 p-3 ${item.read ? '' : 'unread'}`}
                  onClick={() => handleItemClick(item)}
                >
                  <div className={`cp-notif-icon flex-shrink-0 ${COLOR_BY_SEVERITY[item.severity] || COLOR_BY_SEVERITY.info}`}>
                    <i className={`bi ${ICON_BY_TYPE[item.type] || 'bi-bell-fill'}`} />
                  </div>
                  <div className="flex-grow-1 overflow-hidden">
                    <div className="d-flex align-items-center justify-content-between gap-2 mb-0.5">
                      <span className="fw-semibold text-white text-truncate" style={{ fontSize: '0.8rem' }}>
                        {item.title}
                      </span>
                      {!item.read && <span className="cp-notif-dot flex-shrink-0" />}
                    </div>
                    <div className="small mb-1" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.75rem', lineHeight: 1.35 }}>
                      {item.message}
                    </div>
                    <div className="text-muted" style={{ fontSize: '0.68rem' }}>
                      {timeAgo(item.createdAt)}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

