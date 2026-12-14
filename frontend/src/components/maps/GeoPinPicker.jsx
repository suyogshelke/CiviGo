import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { DEFAULT_CITY_CENTER, WARD_COORDS } from '../../utils/constants';

function createPinIcon() {
  return L.divIcon({
    className: 'cp-map-pin-wrap',
    html: '<span class="cp-map-pin-pulse"></span><span class="cp-map-pin-core"><i class="bi bi-geo-alt-fill"></i></span>',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

/**
 * Interactive Leaflet / OpenStreetMap pin picker.
 * Click anywhere on the map or drag the pin to set exact complaint coordinates.
 */
export default function GeoPinPicker({ latitude, longitude, ward, onChange, onClear }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const hasCoords = latitude != null && longitude != null && !Number.isNaN(Number(latitude)) && !Number.isNaN(Number(longitude));

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;

    const initialCenter = hasCoords
      ? [Number(latitude), Number(longitude)]
      : (WARD_COORDS[ward] || DEFAULT_CITY_CENTER);

    const map = L.map(el, {
      center: initialCenter,
      zoom: hasCoords ? 16 : 13,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', (e) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      onChangeRef.current({ latitude: lat, longitude: lng });
    });

    mapRef.current = map;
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
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync draggable marker with latitude/longitude
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (hasCoords) {
      const pos = [Number(latitude), Number(longitude)];
      if (!markerRef.current) {
        const marker = L.marker(pos, { icon: createPinIcon(), draggable: true }).addTo(map);
        marker.on('dragend', () => {
          const ll = marker.getLatLng();
          onChangeRef.current({
            latitude: Number(ll.lat.toFixed(6)),
            longitude: Number(ll.lng.toFixed(6)),
          });
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLatLng(pos);
      }
      map.setView(pos, Math.max(map.getZoom(), 15), { animate: true });
    } else if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
  }, [hasCoords, latitude, longitude]);

  // Recenter smoothly when ward changes and no pin is placed yet
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasCoords || !ward || !WARD_COORDS[ward]) return;
    map.setView(WARD_COORDS[ward], 14, { animate: true });
  }, [ward, hasCoords]);

  const centerOnWard = () => {
    const map = mapRef.current;
    if (!map) return;
    const target = (ward && WARD_COORDS[ward]) || DEFAULT_CITY_CENTER;
    map.setView(target, 14, { animate: true });
  };

  return (
    <div className="cp-map-card rounded-3 overflow-hidden">
      <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom flex-wrap gap-2" style={{ borderColor: 'var(--cp-border)' }}>
        <div className="small d-flex align-items-center gap-2" style={{ color: 'var(--cp-text-secondary)' }}>
          <i className="bi bi-crosshair text-cyan" />
          <span>Click anywhere on the map or drag the pin to mark the exact issue spot.</span>
        </div>
        <div className="d-flex align-items-center gap-2">
          {ward && WARD_COORDS[ward] && (
            <button type="button" className="btn btn-sm btn-outline-light py-0 px-2" style={{ fontSize: '0.75rem' }} onClick={centerOnWard}>
              Center on {ward.split('—')[0].trim()}
            </button>
          )}
          {hasCoords && onClear && (
            <button type="button" className="btn btn-sm btn-outline-danger py-0 px-2" style={{ fontSize: '0.75rem' }} onClick={onClear}>
              Clear pin
            </button>
          )}
        </div>
      </div>
      <div ref={containerRef} className="cp-map-wrap" style={{ height: 260, width: '100%' }} />
    </div>
  );
}

