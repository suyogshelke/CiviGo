import { useEffect, useRef, useState } from 'react';
import { useAssistant } from '../../context/AssistantContext';
import { useAuth } from '../../auth/AuthContext';
import { CATEGORIES, PRIORITY_META, ROLES, STATUS_META } from '../../utils/constants';
import { formatTicket } from '../../utils/formatters';

function getQuickPrompts(role) {
  if (role === ROLES.OFFICER) {
    return [
      'Track ticket #1',
      'What are the SLA timelines?',
      'Open assigned complaints',
    ];
  }
  if (role === ROLES.ADMIN) {
    return [
      'Track ticket #3',
      'Open municipal analytics',
      'What are the SLA timelines?',
    ];
  }
  return [
    'Large pothole near Kothrud bus depot',
    'Water pipe leaking urgently in Erandwane',
    'Track ticket #1',
    'How many photos can I upload?',
  ];
}

function ComplaintDraftCard({ draft, onApply }) {
  const cat = CATEGORIES[draft.category];
  const pri = PRIORITY_META[draft.priority];

  return (
    <div className="cp-ai-action-card mt-2 p-2.5 rounded-3">
      <div className="d-flex align-items-center justify-content-between gap-2 mb-1.5">
        <span className="small fw-bold text-cyan d-inline-flex align-items-center gap-1">
          <i className={`bi ${cat?.icon || 'bi-file-earmark-text'}`} />
          <span>{cat?.label || draft.category}</span>
        </span>
        {pri && (
          <span className={`badge bg-${pri.variant}-subtle text-${pri.variant}`} style={{ fontSize: '0.68rem' }}>
            {pri.label} · {pri.slaDays}d SLA
          </span>
        )}
      </div>

      <div className="small fw-semibold text-white mb-1">{draft.title}</div>

      <div className="d-flex flex-wrap gap-2 small mb-2" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.75rem' }}>
        {cat?.department && (
          <span><i className="bi bi-building me-1" />{cat.department}</span>
        )}
        {draft.ward && (
          <span><i className="bi bi-geo-alt me-1" />{draft.ward}</span>
        )}
        {draft.landmark && (
          <span><i className="bi bi-signpost me-1" />{draft.landmark}</span>
        )}
      </div>

      <button
        type="button"
        className="btn btn-primary btn-sm w-100"
        onClick={() => onApply(draft)}
      >
        <i className="bi bi-magic" />
        <span>Auto-Fill Complaint Form</span>
      </button>
    </div>
  );
}

function TicketPreviewCard({ ticket, onOpen }) {
  const st = STATUS_META[ticket.status];
  const pri = PRIORITY_META[ticket.priority];

  return (
    <div className="cp-ai-action-card mt-2 p-2.5 rounded-3">
      <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
        <span className="small fw-bold font-monospace text-cyan">
          {formatTicket(ticket.id, ticket.createdAt)}
        </span>
        <div className="d-flex gap-1">
          {st && <span className={`badge bg-${st.variant}-subtle text-${st.variant}`} style={{ fontSize: '0.66rem' }}>{st.label}</span>}
          {pri && <span className={`badge bg-${pri.variant}-subtle text-${pri.variant}`} style={{ fontSize: '0.66rem' }}>{pri.label}</span>}
        </div>
      </div>
      <div className="small fw-semibold text-white mb-1">{ticket.title}</div>
      <div className="small mb-2" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.75rem' }}>
        {ticket.departmentName}{ticket.ward ? ` · ${ticket.ward}` : ''}
      </div>
      <button
        type="button"
        className="btn btn-outline-primary btn-sm w-100"
        onClick={() => onOpen(ticket)}
      >
        <i className="bi bi-box-arrow-up-right" />
        <span>Open Ticket Details</span>
      </button>
    </div>
  );
}

export default function AiSidebar() {
  const { user } = useAuth();
  const {
    open, busy, mode, messages,
    openSidebar, closeSidebar, clearChat,
    sendMessage, applyDraft, openPath, openTicket,
  } = useAssistant();

  const [input, setInput] = useState('');
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => inputRef.current?.focus(), 180);
    }
  }, [open, messages.length, busy]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || busy) return;
    const text = input;
    setInput('');
    sendMessage(text);
  };

  const quickPrompts = getQuickPrompts(user?.role);

  return (
    <>
      {/* Floating launcher button */}
      {!open && (
        <button
          type="button"
          className="cp-ai-fab btn btn-primary shadow-lg"
          onClick={openSidebar}
          aria-label="Open CiviGo AI Assistant"
        >
          <span className="badge-pulse-dot" />
          <i className="bi bi-stars" />
          <span>CiviGo AI</span>
        </button>
      )}

      {/* Mobile / tablet backdrop */}
      {open && (
        <button
          type="button"
          className="cp-ai-backdrop"
          aria-label="Close AI Assistant"
          onClick={closeSidebar}
        />
      )}

      {/* Compact right slide-over sidebar */}
      <aside
        className={`cp-ai-drawer glass-panel border-glow ${open ? 'open' : ''}`}
        aria-hidden={!open}
        aria-label="CiviGo AI Assistant Sidebar"
      >
        {/* Header */}
        <div className="cp-ai-header d-flex align-items-center justify-content-between px-3 py-3 border-bottom">
          <div className="d-flex align-items-center gap-2.5">
            <div className="cp-ai-avatar">
              <i className="bi bi-stars" />
            </div>
            <div>
              <div className="d-flex align-items-center gap-2">
                <span className="fw-bold text-white" style={{ fontSize: '0.95rem' }}>CiviGo AI</span>
                <span className="badge badge-glow" style={{ fontSize: '0.62rem' }}>
                  {mode === 'gemini' ? 'GEMINI' : 'SMART ASSIST'}
                </span>
              </div>
              <div className="small" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.72rem' }}>
                Complaint Copilot &amp; Guide
              </div>
            </div>
          </div>

          <div className="d-flex align-items-center gap-1">
            <button
              type="button"
              className="btn btn-sm btn-light px-2 py-1"
              onClick={clearChat}
              title="Reset conversation"
              aria-label="Reset conversation"
            >
              <i className="bi bi-arrow-counterclockwise" />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-light px-2 py-1"
              onClick={closeSidebar}
              title="Close assistant"
              aria-label="Close assistant"
            >
              <i className="bi bi-x-lg" />
            </button>
          </div>
        </div>

        {/* Quick prompts */}
        <div className="px-3 py-2 border-bottom d-flex flex-wrap gap-1.5" style={{ borderColor: 'var(--cp-border)' }}>
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="cp-ai-chip"
              disabled={busy}
              onClick={() => sendMessage(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Messages */}
        <div className="cp-ai-messages flex-grow-1 overflow-auto p-3 d-flex flex-column gap-3">
          {messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <div
                key={m.id}
                className={`d-flex flex-column ${isUser ? 'align-items-end' : 'align-items-start'}`}
              >
                <div className={`cp-ai-bubble ${isUser ? 'user' : 'assistant'}`}>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>

                  {m.action?.type === 'FILL_COMPLAINT' && (
                    <ComplaintDraftCard draft={m.action.payload} onApply={applyDraft} />
                  )}

                  {m.action?.type === 'SHOW_TICKET' && (
                    <TicketPreviewCard ticket={m.action.payload} onOpen={openTicket} />
                  )}

                  {m.action?.type === 'NAVIGATE' && m.action.payload?.path && (
                    <button
                      type="button"
                      className="btn btn-outline-primary btn-sm w-100 mt-2"
                      onClick={() => openPath(m.action.payload.path)}
                    >
                      <i className="bi bi-arrow-right-circle" />
                      <span>Go to {m.action.payload.path}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {busy && (
            <div className="d-flex align-items-start">
              <div className="cp-ai-bubble assistant d-flex align-items-center gap-2">
                <span className="spinner-border spinner-border-sm text-cyan" role="status" />
                <span className="small">Thinking…</span>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form onSubmit={handleSubmit} className="p-3 border-top" style={{ borderColor: 'var(--cp-border)' }}>
          <div className="input-group">
            <input
              ref={inputRef}
              type="text"
              className="form-control"
              placeholder="Describe an issue or ask for help…"
              value={input}
              maxLength={600}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
            />
            <button
              type="submit"
              className="btn btn-primary px-3"
              disabled={busy || !input.trim()}
              aria-label="Send message"
            >
              <i className="bi bi-send-fill" />
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}

