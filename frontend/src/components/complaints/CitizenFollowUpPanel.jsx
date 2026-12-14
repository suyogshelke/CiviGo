import { useState } from 'react';
import { api } from '../../api';
import { useToast } from '../../context/ToastContext';
import ImageUploader from './ImageUploader';
import { OPEN_STATUSES, STATUS } from '../../utils/constants';

const MODE_CONFIG = {
  reopen: {
    icon: 'bi-arrow-counterclockwise text-warning',
    title: 'Issue Still Unresolved? Reopen Ticket',
    description:
      'If the reported issue has returned or the municipal repair is incomplete, describe what is still wrong and attach updated photos to move this ticket back to In Progress.',
    label: 'Reason for Reopening',
    placeholder: 'Explain why the fix is incomplete or the issue has recurred…',
    submitLabel: 'Reopen Issue',
    submittingLabel: 'Reopening…',
    buttonClass: 'btn btn-warning text-dark fw-bold px-4 py-2.5 shadow-lg',
    action: (id, payload) => api.complaints.reopen(id, payload),
    validate: (remark) => (remark.trim() ? null : 'Please describe why this issue needs to be reopened.'),
    successMessage: 'Ticket reopened and returned to In Progress. The assigned officer has been notified.',
    errorMessage: 'Unable to reopen the ticket right now.',
  },
  comment: {
    icon: 'bi-chat-dots-fill text-cyan',
    title: 'Add Follow-Up Remark or Photos',
    description:
      'Share updates, clarifications, or new evidence photos directly with the assigned municipal officer while this ticket is active.',
    label: 'Follow-Up Remark',
    placeholder: 'Add details, landmark clarifications, or status updates…',
    submitLabel: 'Send Follow-Up',
    submittingLabel: 'Sending…',
    buttonClass: 'btn btn-primary fw-bold px-4 py-2.5 shadow-lg',
    action: (id, payload) => api.complaints.comment(id, payload),
    validate: (remark, files) =>
      remark.trim() || files.length > 0 ? null : 'Enter a follow-up remark or attach at least one photo.',
    successMessage: 'Follow-up posted to the timeline and sent to the officer.',
    errorMessage: 'Could not post your follow-up remark.',
  },
};

/** Citizen follow-up remark/evidence composer on open tickets, and Reopen flow on resolved tickets. */
export default function CitizenFollowUpPanel({ complaint, onUpdated }) {
  const toast = useToast();
  const [remark, setRemark] = useState('');
  const [files, setFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  if (!complaint) return null;

  const isResolved = complaint.status === STATUS.RESOLVED;
  const isOpen = OPEN_STATUSES.includes(complaint.status);
  if (!isResolved && !isOpen) return null;

  const mode = isResolved ? 'reopen' : 'comment';
  const cfg = MODE_CONFIG[mode];

  const handleSubmit = async (e) => {
    e.preventDefault();
    const validationError = cfg.validate(remark, files);
    if (validationError) {
      toast.warning(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const updated = await cfg.action(complaint.id, {
        remark: remark.trim(),
        files: files.length ? files : undefined,
      });
      toast.success(cfg.successMessage);
      setRemark('');
      setFiles([]);
      await onUpdated?.(updated);
    } catch (err) {
      toast.error(err.message || cfg.errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="glass-panel border-glow rounded-4 p-4 p-md-5 mb-4 shadow-2xl">
      <h5 className="fw-bold text-white mb-1 d-flex align-items-center gap-2" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
        <i className={`bi ${cfg.icon}`} />
        <span>{cfg.title}</span>
      </h5>
      <p className="small mb-3" style={{ color: 'var(--cp-text-muted)' }}>
        {cfg.description}
      </p>

      <form onSubmit={handleSubmit}>
        <label className="form-label small fw-semibold text-white">
          {cfg.label}
          {isResolved && <span className="text-warning ms-1">*</span>}
        </label>
        <textarea
          className="form-control mb-3"
          rows={3}
          placeholder={cfg.placeholder}
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
          disabled={submitting}
        />

        <div className="mb-3">
          <label className="form-label small fw-semibold text-white d-block">
            Attach Updated Photos <span className="fw-normal" style={{ color: 'var(--cp-text-muted)' }}>(optional)</span>
          </label>
          <ImageUploader files={files} onChange={setFiles} />
        </div>

        <button type="submit" className={cfg.buttonClass} disabled={submitting}>
          {submitting ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" />
              {cfg.submittingLabel}
            </>
          ) : (
            cfg.submitLabel
          )}
        </button>
      </form>
    </div>
  );
}
