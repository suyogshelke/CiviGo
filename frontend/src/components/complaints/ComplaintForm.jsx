import { useEffect, useRef, useState } from 'react';
import { CATEGORIES, CATEGORY_KEYS, PRIORITY, PRIORITY_META, WARDS } from '../../utils/constants';
import { validateComplaint, hasErrors } from '../../utils/validators';
import { useToast } from '../../context/ToastContext';
import ImageUploader from './ImageUploader';
import NearbyDuplicatesPanel from './NearbyDuplicatesPanel';
import GeoPinPicker from '../maps/GeoPinPicker';

const EMPTY = {
  title: '', category: '', description: '', ward: '', landmark: '',
  pincode: '', priority: PRIORITY.MEDIUM, latitude: null, longitude: null,
};

/** The citizen complaint submission form, with live validation and AI prefill support. */
export default function ComplaintForm({ onSubmit, submitting, initialValues = null, initialFiles = [], draftVersion = 0 }) {
  const toast = useToast();
  const [form, setForm] = useState(() => (initialValues ? { ...EMPTY, ...initialValues } : EMPTY));
  const [files, setFiles] = useState(() => (initialFiles?.length ? initialFiles : []));
  const [errors, setErrors] = useState({});
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState(null);
  const mapSectionRef = useRef(null);

  useEffect(() => {
    if (!initialValues || draftVersion === 0) return;
    setForm((prev) => ({
      ...EMPTY,
      ...initialValues,
      latitude: prev.latitude,
      longitude: prev.longitude,
    }));
    if (initialFiles?.length) {
      setFiles(initialFiles);
    }
    setErrors({});
  }, [initialValues, initialFiles, draftVersion]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const routedDept = form.category ? CATEGORIES[form.category].department : null;

  const useMyLocation = () => {
    setGeoNotice(null);
    const focusMap = () => mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    if (!navigator.geolocation) {
      const msg = 'Browser geolocation is not supported here — click directly on the map below to drop your pin.';
      setGeoNotice(msg);
      toast.warning(msg);
      focusMap();
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setLocating(false);
        setGeoNotice(null);
        toast.success('Location acquired and pinned on the map.');
        focusMap();
      },
      (err) => {
        setLocating(false);
        const reason = err?.code === 1
          ? 'Location permission was blocked in your browser.'
          : 'Your PC/browser could not determine GPS coordinates.';
        const msg = `${reason} Click anywhere on the map below to drop a pin manually.`;
        setGeoNotice(msg);
        toast.warning(msg);
        focusMap();
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  };

  const submit = (e) => {
    e.preventDefault();
    const found = validateComplaint(form);
    setErrors(found);
    if (hasErrors(found)) {
      document.querySelector('.is-invalid')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    onSubmit({ ...form, files });
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="row g-3">
        <div className="col-12">
          <label className="form-label">Issue title <span className="text-danger">*</span></label>
          <input
            className={`form-control ${errors.title ? 'is-invalid' : ''}`}
            placeholder="e.g. Large pothole near the school gate causing traffic"
            value={form.title}
            maxLength={120}
            onChange={(e) => set({ title: e.target.value })}
          />
          <div className="d-flex justify-content-between">
            <div className="invalid-feedback">{errors.title}</div>
            <small className="text-muted ms-auto">{form.title.length}/120</small>
          </div>
        </div>

        <div className="col-md-6">
          <label className="form-label">Category <span className="text-danger">*</span></label>
          <select className={`form-select ${errors.category ? 'is-invalid' : ''}`} value={form.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">Select the type of issue…</option>
            {CATEGORY_KEYS.map((c) => <option key={c} value={c}>{CATEGORIES[c].label}</option>)}
          </select>
          <div className="invalid-feedback">{errors.category}</div>
          {routedDept && <small className="form-text"><i className="bi bi-signpost-2 me-1" />Routes to the <strong>{routedDept}</strong> department</small>}
        </div>

        <div className="col-md-6">
          <label className="form-label">Priority <span className="text-danger">*</span></label>
          <select className={`form-select ${errors.priority ? 'is-invalid' : ''}`} value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
            {Object.values(PRIORITY).map((p) => <option key={p} value={p}>{PRIORITY_META[p].label} — resolve within {PRIORITY_META[p].slaDays} days</option>)}
          </select>
          <div className="invalid-feedback">{errors.priority}</div>
        </div>

        <div className="col-12">
          <label className="form-label">Description <span className="text-danger">*</span></label>
          <textarea
            className={`form-control ${errors.description ? 'is-invalid' : ''}`}
            rows={4}
            placeholder="Describe the issue, how long it has persisted, and how it affects the area…"
            value={form.description}
            maxLength={2000}
            onChange={(e) => set({ description: e.target.value })}
          />
          <div className="d-flex justify-content-between">
            <div className="invalid-feedback">{errors.description}</div>
            <small className="text-muted ms-auto">{form.description.length}/2000</small>
          </div>
        </div>

        <div className="col-md-5">
          <label className="form-label">Ward <span className="text-danger">*</span></label>
          <select className={`form-select ${errors.ward ? 'is-invalid' : ''}`} value={form.ward} onChange={(e) => set({ ward: e.target.value })}>
            <option value="">Select ward…</option>
            {WARDS.map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
          <div className="invalid-feedback">{errors.ward}</div>
        </div>

        <div className="col-md-4">
          <label className="form-label">Nearby landmark <span className="text-danger">*</span></label>
          <input className={`form-control ${errors.landmark ? 'is-invalid' : ''}`} placeholder="e.g. opposite City Mall" value={form.landmark} onChange={(e) => set({ landmark: e.target.value })} />
          <div className="invalid-feedback">{errors.landmark}</div>
        </div>

        <div className="col-md-3">
          <label className="form-label">PIN code</label>
          <input className={`form-control ${errors.pincode ? 'is-invalid' : ''}`} placeholder="411038" maxLength={6} value={form.pincode} onChange={(e) => set({ pincode: e.target.value.replace(/\D/g, '') })} />
          <div className="invalid-feedback">{errors.pincode}</div>
        </div>

        <div className="col-12" ref={mapSectionRef}>
          <div className="d-flex align-items-center gap-2 flex-wrap mb-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-light d-inline-flex align-items-center gap-1.5"
              onClick={useMyLocation}
              disabled={locating}
            >
              {locating ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-geo-alt text-cyan" />}
              <span>{locating ? 'Locating…' : 'Acquire Current Geo-Coordinates'}</span>
            </button>
            {form.latitude != null && form.longitude != null && (
              <>
                <span className="badge badge-glow d-inline-flex align-items-center gap-1">
                  <i className="bi bi-pin-map text-cyan" />
                  <span>{Number(form.latitude).toFixed(4)}, {Number(form.longitude).toFixed(4)}</span>
                </span>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${form.latitude}&mlon=${form.longitude}#map=17/${form.latitude}/${form.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm btn-outline-primary py-0 px-2"
                  style={{ fontSize: '0.75rem' }}
                >
                  <i className="bi bi-box-arrow-up-right me-1" />Open in OpenStreetMap
                </a>
              </>
            )}
          </div>
          {geoNotice && (
            <div className="alert alert-warning py-2 px-3 small mb-2 d-flex align-items-center gap-2">
              <i className="bi bi-info-circle-fill flex-shrink-0" />
              <span>{geoNotice}</span>
            </div>
          )}
          <GeoPinPicker
            latitude={form.latitude}
            longitude={form.longitude}
            ward={form.ward}
            onChange={({ latitude, longitude }) => {
              setGeoNotice(null);
              set({ latitude, longitude });
            }}
            onClear={() => set({ latitude: null, longitude: null })}
          />
        </div>

        <div className="col-12">
          <NearbyDuplicatesPanel
            ward={form.ward}
            category={form.category}
            latitude={form.latitude}
            longitude={form.longitude}
          />
        </div>

        <div className="col-12">
          <label className="form-label small fw-semibold text-white">
            Photo Evidence <span className="text-muted fw-normal">(optional but recommended)</span>
          </label>
          <ImageUploader files={files} onChange={setFiles} />
        </div>

        <div className="col-12 d-flex justify-content-end gap-3 pt-3 border-top" style={{ borderColor: 'rgba(255, 255, 255, 0.08)' }}>
          <button
            type="button"
            className="btn btn-outline-light px-4"
            onClick={() => { setForm(EMPTY); setFiles([]); setErrors({}); }}
            disabled={submitting}
          >
            Clear Form
          </button>
          <button
            type="submit"
            className="btn btn-primary px-5 py-2.5 fw-bold d-inline-flex align-items-center gap-2 shadow-lg"
            disabled={submitting}
          >
            {submitting ? (
              <>
                <span className="spinner-border spinner-border-sm" role="status" />
                <span>Submitting Issue…</span>
              </>
            ) : (
              <>
                <span>Submit to Dispatch</span>
                <i className="bi bi-send-fill" />
              </>
            )}
          </button>
        </div>

      </div>
    </form>
  );
}
