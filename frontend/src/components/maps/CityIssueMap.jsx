import { useCallback, useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import {
  DEFAULT_CITY_CENTER, OPEN_STATUSES, PRIORITY_META, STATUS_META,
} from '../../utils/constants';
import { formatTicket } from '../../utils/formatters';

const PRIORITY_COLORS = {
  CRITICAL: '#ef4444',
  HIGH: '#f59e0b',
  MEDIUM: '#38bdf8',
  LOW: '#10b981',
};

const PRIORITY_ORDER = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeMarkerIcon(complaint) {
  const isClosed = !OPEN_STATUSES.includes(complaint.status);
  const color = isClosed ? '#64748b' : (PRIORITY_COLORS[complaint.priority] || '#38bdf8');
  const pulseClass = !isClosed && complaint.priority === 'CRITICAL' ? 'critical' : '';
  return L.divIcon({
    className: 'cp-issue-marker-wrap',
    html: `<span class="cp-issue-marker ${pulseClass}" style="--pin-color:${color}"></span>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function makeClusterIcon(count, topPriority) {
  const color = PRIORITY_COLORS[topPriority] || '#38bdf8';
  return L.divIcon({
    className: 'cp-issue-cluster-wrap',
    html: `<span class="cp-issue-cluster" style="--pin-color:${color}">${count}</span>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
}

function buildPopupElement(c, onOpenComplaint) {
  const ref = formatTicket(c.id, c.createdAt);
  const st = STATUS_META[c.status]?.label || c.status;
  const pri = PRIORITY_META[c.priority]?.label || c.priority;
  const priColor = PRIORITY_COLORS[c.priority] || '#38bdf8';
  const upvotes = c.upvoteCount ?? 0;

  const wrapper = document.createElement('div');
  wrapper.className = 'cp-map-popup';
  wrapper.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
      <span style="font-family:monospace;font-weight:700;color:#0284c7;font-size:12px;">${escapeHtml(ref)}</span>
      <span style="font-size:11px;font-weight:700;color:${priColor};">${escapeHtml(pri)} · ${escapeHtml(st)}</span>
    </div>
    <div style="font-weight:700;font-size:13px;margin-bottom:4px;line-height:1.3;">${escapeHtml(c.title)}</div>
    <div style="font-size:12px;color:#475569;margin-bottom:8px;">
      ${escapeHtml(c.wardName)}${c.landmark ? ` · ${escapeHtml(c.landmark)}` : ''}${upvotes > 0 ? ` · 👍 ${upvotes}` : ''}
    </div>
  `;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-primary btn-sm w-100';
  btn.textContent = 'Open Ticket →';
  btn.addEventListener('click', () => onOpenComplaint(c));
  wrapper.appendChild(btn);
  return wrapper;
}

/**
 * Clustered Leaflet map displaying geo-tagged complaints colored by priority
 * and status, with pixel-grid cluster counts and ticket click-through popups.
 */
export default function CityIssueMap({ complaints = [], onOpenComplaint, height = 520 }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const onOpenRef = useRef(onOpenComplaint);
  onOpenRef.current = onOpenComplaint;

  const geoComplaints = useMemo(
    () =>
      complaints.filter(
        (c) =>
          c.latitude != null &&
          c.longitude != null &&
          !Number.isNaN(Number(c.latitude)) &&
          !Number.isNaN(Number(c.longitude)),
      ),
    [complaints],
  );

  const renderClusters = useCallback(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    if (!geoComplaints.length) return;

    const zoom = map.getZoom();
    // At high zoom (>= 16), show individual markers without clustering
    if (zoom >= 16) {
      geoComplaints.forEach((c) => {
        const marker = L.marker([Number(c.latitude), Number(c.longitude)], {
          icon: makeMarkerIcon(c),
        });
        marker.bindPopup(() => buildPopupElement(c, (item) => onOpenRef.current?.(item)));
        marker.addTo(group);
      });
      return;
    }

    const cellPx = 52;
    const buckets = new Map();

    geoComplaints.forEach((c) => {
      const lat = Number(c.latitude);
      const lng = Number(c.longitude);
      const pt = map.latLngToLayerPoint([lat, lng]);
      const key = `${Math.floor(pt.x / cellPx)}:${Math.floor(pt.y / cellPx)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(c);
    });

    buckets.forEach((items) => {
      if (items.length === 1) {
        const c = items[0];
        const marker = L.marker([Number(c.latitude), Number(c.longitude)], {
          icon: makeMarkerIcon(c),
        });
        marker.bindPopup(() => buildPopupElement(c, (item) => onOpenRef.current?.(item)));
        marker.addTo(group);
        return;
      }

      const avgLat = items.reduce((sum, x) => sum + Number(x.latitude), 0) / items.length;
      const avgLng = items.reduce((sum, x) => sum + Number(x.longitude), 0) / items.length;
      const topPriority = items.reduce(
        (best, cur) =>
          (PRIORITY_ORDER[cur.priority] || 0) > (PRIORITY_ORDER[best] || 0) ? cur.priority : best,
        'LOW',
      );

      const clusterMarker = L.marker([avgLat, avgLng], {
        icon: makeClusterIcon(items.length, topPriority),
      });
      clusterMarker.on('click', () => {
        map.setView([avgLat, avgLng], Math.min(18, zoom + 2), { animate: true });
      });
      clusterMarker.bindTooltip(`${items.length} complaints (${topPriority} highest) — click to zoom`);
      clusterMarker.addTo(group);
    });
  }, [geoComplaints]);

  const fitBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!geoComplaints.length) {
      map.setView(DEFAULT_CITY_CENTER, 12, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(
      geoComplaints.map((c) => [Number(c.latitude), Number(c.longitude)]),
    );
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  }, [geoComplaints]);

  // Mount Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;

    const map = L.map(el, {
      center: DEFAULT_CITY_CENTER,
      zoom: 12,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;
    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 150);
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => map.invalidateSize())
      : null;
    if (observer) observer.observe(el);

    return () => {
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Re-attach zoom/move clustering listener and fit bounds when filtered complaints change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    map.on('zoomend moveend', renderClusters);
    fitBounds();
    renderClusters();
    return () => {
      map.off('zoomend moveend', renderClusters);
    };
  }, [fitBounds, renderClusters]);

  return (
    <div className="glass-panel border-glow overflow-hidden">
      <div className="d-flex justify-content-between align-items-center px-3 py-2.5 border-bottom flex-wrap gap-2" style={{ borderColor: 'var(--cp-border)' }}>
        <div className="d-flex align-items-center gap-3 flex-wrap small">
          <span className="fw-semibold text-white">
            <i className="bi bi-pin-map-fill text-cyan me-1.5" />
            {geoComplaints.length} geo-tagged {geoComplaints.length === 1 ? 'ticket' : 'tickets'}
          </span>
          <div className="d-flex align-items-center gap-2 flex-wrap" style={{ fontSize: '0.75rem', color: 'var(--cp-text-secondary)' }}>
            {Object.entries(PRIORITY_COLORS).map(([key, color]) => (
              <span key={key} className="d-inline-flex align-items-center gap-1">
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: color, display: 'inline-block' }} />
                <span>{PRIORITY_META[key]?.label}</span>
              </span>
            ))}
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-outline-light" onClick={fitBounds}>
          <i className="bi bi-arrows-fullscreen me-1" />Fit All Pins
        </button>
      </div>
      <div ref={containerRef} className="cp-map-wrap" style={{ height, width: '100%' }} />
    </div>
  );
}

