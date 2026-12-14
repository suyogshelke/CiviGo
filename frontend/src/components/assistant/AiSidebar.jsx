import { useEffect, useMemo, useRef, useState } from 'react';
import { useAssistant } from '../../context/AssistantContext';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../context/ToastContext';
import useSpeechInput from '../../hooks/useSpeechInput';
import { CATEGORIES, PRIORITY_META, ROLES, STATUS_META, UPLOAD_RULES } from '../../utils/constants';
import { formatBytes, formatTicket } from '../../utils/formatters';
import { validateFile } from '../../utils/validators';

const SPEECH_LANGUAGES = [
  { code: 'en-IN', short: 'EN', label: 'English', placeholder: 'Describe issue, speak, or attach photo…' },
  { code: 'hi-IN', short: 'हिं', label: 'हिन्दी', placeholder: 'हिन्दी में बोलें या लिखें (या फ़ोटो जोड़ें)…' },
  { code: 'mr-IN', short: 'मर', label: 'मराठी', placeholder: 'मराठीत बोला किंवा लिहा (किंवा फोटो जोडा)…' },
];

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
    'माझ्या वॉर्ड मध्ये कचरा साचला आहे',
    'Track ticket #1',
    'How many photos can I upload?',
  ];
}

function ComplaintDraftCard({ draft, attachedFile, onApply }) {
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
        {attachedFile && (
          <span className="text-cyan"><i className="bi bi-image me-1" />Photo included</span>
        )}
      </div>

      <button
        type="button"
        className="btn btn-primary btn-sm w-100"
        onClick={() => onApply(draft, attachedFile)}
      >
        <i className="bi bi-magic" />
        <span>{attachedFile ? 'Auto-Fill Form & Attach Photo' : 'Auto-Fill Complaint Form'}</span>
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
  const toast = useToast();
  const {
    open, busy, mode, messages,
    openSidebar, closeSidebar, clearChat,
    sendMessage, applyDraft, openPath, openTicket,
  } = useAssistant();

  const [input, setInput] = useState('');
  const [speechLang, setSpeechLang] = useState('en-IN');
  const [photoFile, setPhotoFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const fileInputRef = useRef(null);

  const activeLang = useMemo(
    () => SPEECH_LANGUAGES.find((l) => l.code === speechLang) || SPEECH_LANGUAGES[0],
    [speechLang],
  );

  const handleVoiceResult = (spokenText) => {
    const clean = spokenText.trim();
    if (!clean) return;
    if (input.trim()) {
      setInput((prev) => `${prev.trim()} ${clean}`.slice(0, 600));
      return;
    }
    const fileToSend = photoFile;
    setPhotoFile(null);
    sendMessage(clean, fileToSend, { speechLang, inputSource: 'voice' });
  };

  const {
    supported: speechSupported,
    listening,
    interimTranscript,
    start: startVoice,
    stop: stopVoice,
  } = useSpeechInput({
    lang: speechLang,
    onResult: handleVoiceResult,
    onError: (msg) => toast.warning(msg),
  });

  useEffect(() => {
    if (!open && listening) stopVoice({ cancel: true });
  }, [open, listening, stopVoice]);

  const photoPreviewUrl = useMemo(() => (photoFile ? URL.createObjectURL(photoFile) : null), [photoFile]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => inputRef.current?.focus(), 180);
    }
  }, [open, messages.length, busy]);

  const attachPhoto = (file) => {
    if (!file) return;
    const problem = validateFile(file);
    if (problem) {
      toast.warning(problem);
      return;
    }
    setPhotoFile(file);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if ((!input.trim() && !photoFile) || busy) return;
    if (listening) stopVoice({ cancel: true });
    const text = input;
    const fileToSend = photoFile;
    setInput('');
    setPhotoFile(null);
    sendMessage(text, fileToSend, { speechLang, inputSource: 'text' });
  };

  const quickPrompts = getQuickPrompts(user?.role);

  return (
    <>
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

      {open && (
        <button
          type="button"
          className="cp-ai-backdrop"
          aria-label="Close AI Assistant"
          onClick={closeSidebar}
        />
      )}

      <aside
        className={`cp-ai-drawer glass-panel border-glow ${open ? 'open' : ''} ${dragging ? 'dragging' : ''}`}
        aria-hidden={!open}
        aria-label="CiviGo AI Assistant Sidebar"
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) attachPhoto(dropped);
        }}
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
                Voice (MR/HI/EN), Photo &amp; Text Copilot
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
                  {m.imagePreviewUrl && (
                    <img
                      src={m.imagePreviewUrl}
                      alt={m.imageName || 'Attached civic issue'}
                      className="cp-ai-msg-img mb-2"
                    />
                  )}
                  {m.inputSource === 'voice' && (
                    <div className="small opacity-75 mb-1 d-inline-flex align-items-center gap-1" style={{ fontSize: '0.68rem' }}>
                      <i className="bi bi-mic-fill" />
                      <span>Voice ({m.speechLang || 'auto'})</span>
                    </div>
                  )}
                  <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>

                  {m.action?.type === 'FILL_COMPLAINT' && (
                    <ComplaintDraftCard
                      draft={m.action.payload}
                      attachedFile={m.action.attachedFile || null}
                      onApply={applyDraft}
                    />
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
                <span className="small">Analyzing…</span>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form onSubmit={handleSubmit} className="p-3 border-top" style={{ borderColor: 'var(--cp-border)' }}>
          {/* Multilingual voice selector */}
          <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
            <div className="d-flex align-items-center gap-1">
              <span className="small" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.7rem' }}>
                <i className="bi bi-translate me-1 text-cyan" />Voice/Text:
              </span>
              {SPEECH_LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  className={`cp-ai-lang-pill ${speechLang === l.code ? 'active' : ''}`}
                  disabled={busy || listening}
                  onClick={() => setSpeechLang(l.code)}
                  title={`${l.label} (${l.code})`}
                >
                  {l.short}
                </button>
              ))}
            </div>
            <span className="small" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.68rem' }}>
              Auto-fills English
            </span>
          </div>

          {listening && (
            <div className="cp-ai-voice-bar d-flex align-items-center justify-content-between gap-2 p-2 rounded-3 mb-2">
              <div className="d-flex align-items-center gap-2 overflow-hidden">
                <span className="cp-ai-mic-dot" />
                <div className="small text-white text-truncate">
                  {interimTranscript
                    ? `“${interimTranscript}”`
                    : `Listening in ${activeLang.label}… speak your civic issue`}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline-light px-2 py-0.5 flex-shrink-0"
                onClick={() => stopVoice({ cancel: true })}
              >
                Cancel
              </button>
            </div>
          )}

          {photoFile && photoPreviewUrl && (
            <div className="cp-ai-photo-bar d-flex align-items-center gap-2 p-2 rounded-3 mb-2">
              <img
                src={photoPreviewUrl}
                alt={photoFile.name}
                className="rounded-2 flex-shrink-0"
                style={{ width: 42, height: 42, objectFit: 'cover' }}
              />
              <div className="flex-grow-1 overflow-hidden">
                <div className="small fw-semibold text-truncate text-white">{photoFile.name}</div>
                <div className="small" style={{ color: 'var(--cp-text-secondary)', fontSize: '0.72rem' }}>
                  {formatBytes(photoFile.size)} · Ready for AI photo analysis
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-light px-2 py-1"
                onClick={() => setPhotoFile(null)}
                aria-label="Remove attached photo"
              >
                <i className="bi bi-x" />
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept={UPLOAD_RULES.accept}
            hidden
            onChange={(e) => {
              attachPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <div className="input-group">
            <button
              type="button"
              className="btn btn-outline-light px-2.5"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              title="Attach issue photo (JPG, PNG, WebP)"
              aria-label="Attach issue photo"
            >
              <i className="bi bi-camera-fill text-cyan" />
            </button>
            <button
              type="button"
              className={`btn px-2.5 ${listening ? 'btn-danger cp-ai-mic-active' : 'btn-outline-light'}`}
              onClick={startVoice}
              disabled={busy}
              title={
                speechSupported
                  ? (listening ? 'Finish speaking & send' : `Speak in ${activeLang.label} (${activeLang.code})`)
                  : 'Browser microphone speech unavailable'
              }
              aria-label={listening ? 'Stop voice recording' : 'Speak complaint with microphone'}
            >
              <i className={`bi ${listening ? 'bi-stop-circle-fill' : 'bi-mic-fill text-cyan'}`} />
            </button>
            <input
              ref={inputRef}
              type="text"
              className="form-control"
              placeholder={photoFile ? 'Optional landmark or ward…' : activeLang.placeholder}
              value={interimTranscript ? `${input}${input ? ' ' : ''}${interimTranscript}` : input}
              maxLength={600}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
            />
            <button
              type="submit"
              className="btn btn-primary px-3"
              disabled={busy || (!input.trim() && !photoFile)}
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
