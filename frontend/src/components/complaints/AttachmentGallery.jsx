import { useState } from 'react';
import Modal from '../common/Modal';
import { formatBytes } from '../../utils/formatters';

function resolveAttachmentSrc(att) {
  if (att.dataUrl) return att.dataUrl;
  const raw = att.url;
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) return raw;
  const apiBase = import.meta.env.VITE_API_BASE_URL || '/api';
  if (/^https?:\/\//i.test(apiBase) && raw.startsWith('/')) {
    try {
      return `${new URL(apiBase).origin}${raw}`;
    } catch {
      return raw;
    }
  }
  return raw;
}

/**
 * Thumbnail grid for complaint evidence. Supports both mock `dataUrl` uploads
 * and Django `url` attachments (relative `/api/files/...` or cloud HTTPS URLs).
 */
export default function AttachmentGallery({ attachments = [], emptyHint = 'No photos were attached.' }) {
  const [preview, setPreview] = useState(null);
  const [brokenIds, setBrokenIds] = useState({});
  if (!attachments.length) return <p className="text-muted small mb-0">{emptyHint}</p>;

  return (
    <>
      <div className="d-flex flex-wrap gap-2">
        {attachments.map((att) => {
          const src = resolveAttachmentSrc(att);
          const name = att.fileName || att.name || 'Attachment';
          const canShow = Boolean(src && !brokenIds[att.id]);
          return (
            <button
              key={att.id}
              type="button"
              className="border rounded-3 overflow-hidden p-0 bg-light position-relative"
              style={{ width: 104, height: 104 }}
              onClick={() => canShow && setPreview({ ...att, src, name })}
              title={name}
            >
              {canShow ? (
                <img
                  src={src}
                  alt={name}
                  className="w-100 h-100"
                  style={{ objectFit: 'cover' }}
                  onError={() => setBrokenIds((prev) => ({ ...prev, [att.id]: true }))}
                />
              ) : (
                <span className="d-flex flex-column align-items-center justify-content-center h-100 text-muted">
                  <i className="bi bi-image fs-3" />
                  <small style={{ fontSize: '0.6rem' }}>{formatBytes(att.size)}</small>
                </span>
              )}
              {att.resolution && (
                <span className="badge text-bg-success position-absolute top-0 start-0" style={{ fontSize: '0.55rem', borderRadius: '0 0 8px 0' }}>
                  Resolution
                </span>
              )}
            </button>
          );
        })}
      </div>
      <Modal open={Boolean(preview)} title={preview?.name} onClose={() => setPreview(null)} size="modal-lg">
        {preview?.src && <img src={preview.src} alt={preview.name} className="w-100 rounded" />}
      </Modal>
    </>
  );
}
