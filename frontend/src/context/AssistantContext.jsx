import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useToast } from './ToastContext';
import { CATEGORY_KEYS, PRIORITY, ROLES, WARDS } from '../utils/constants';

const AssistantContext = createContext(null);

function makeWelcomeMessage(user) {
  const name = user?.fullName ? `, ${user.fullName.split(' ')[0]}` : '';
  if (user?.role === ROLES.OFFICER) {
    return {
      id: 'welcome',
      role: 'assistant',
      text: `Hi${name}! I'm CiviGo AI. Ask me to look up any ticket (e.g. "#1"), explain SLA timelines, or help navigate your field workspace.`,
    };
  }
  if (user?.role === ROLES.ADMIN) {
    return {
      id: 'welcome',
      role: 'assistant',
      text: `Hi${name}! I'm CiviGo AI. Ask me about ticket statuses (e.g. "#1"), SLA rules, or jump straight to analytics and reports.`,
    };
  }
  return {
    id: 'welcome',
    role: 'assistant',
    text: `Hi${name}! Describe any civic issue (pothole, garbage, water leak, streetlight, drainage) and I will categorize it and auto-fill the complaint form for you.`,
  };
}

export function AssistantProvider({ children }) {
  const { user, isAuthenticated } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null);
  const [messages, setMessages] = useState(() => [makeWelcomeMessage(user)]);
  const [draftComplaint, setDraftComplaint] = useState(null);
  const [draftVersion, setDraftVersion] = useState(0);

  const openSidebar = useCallback(() => setOpen(true), []);
  const closeSidebar = useCallback(() => setOpen(false), []);
  const toggleSidebar = useCallback(() => setOpen((o) => !o), []);

  const clearChat = useCallback(() => {
    setMessages([makeWelcomeMessage(user)]);
    setMode(null);
  }, [user]);

  const clearDraft = useCallback(() => {
    setDraftComplaint(null);
  }, []);

  const applyDraft = useCallback((payload) => {
    if (!payload) return;
    setDraftComplaint(payload);
    setDraftVersion((v) => v + 1);

    if (user?.role === ROLES.CITIZEN) {
      setOpen(false);
      if (location.pathname !== '/citizen/submit') {
        navigate('/citizen/submit');
      }
      toast.success('AI complaint draft loaded into the form. Review details and submit!');
      return;
    }

    if (!isAuthenticated) {
      setOpen(false);
      navigate('/login', { state: { from: { pathname: '/citizen/submit' } } });
      toast.info('Draft saved! Sign in as a Citizen to auto-fill and submit your complaint.');
      return;
    }

    toast.warning('Only Citizen accounts can submit new complaints.');
  }, [isAuthenticated, location.pathname, navigate, toast, user?.role]);

  const openPath = useCallback((path) => {
    if (!path) return;
    setOpen(false);
    navigate(path);
  }, [navigate]);

  const openTicket = useCallback((ticket) => {
    if (!ticket?.id) return;
    setOpen(false);
    if (user?.role === ROLES.CITIZEN) navigate(`/citizen/complaints/${ticket.id}`);
    else if (user?.role === ROLES.OFFICER) navigate(`/officer/complaints/${ticket.id}`);
    else if (user?.role === ROLES.ADMIN) navigate(`/admin/complaints/${ticket.id}`);
    else navigate(`/track?id=${ticket.id}`);
  }, [navigate, user?.role]);

  const sendMessage = useCallback(async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text || busy) return;

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };

    const historyPayload = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setBusy(true);

    try {
      const res = await api.assistant.chat({
        message: text,
        history: historyPayload,
        context: {
          currentPath: location.pathname,
          role: user?.role || 'PUBLIC',
          userWard: user?.ward || '',
          userPincode: user?.pincode || '',
          categories: CATEGORY_KEYS,
          wards: WARDS,
          priorities: Object.values(PRIORITY),
        },
      });

      if (res.mode) setMode(res.mode);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          action: res.action || null,
          mode: res.mode || null,
        },
      ]);
    } catch (err) {
      toast.error(err.message || 'Assistant is temporarily unavailable.');
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: 'Sorry, I could not process that right now. Please try again in a moment.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  }, [busy, location.pathname, messages, toast, user?.pincode, user?.role, user?.ward]);

  const value = useMemo(() => ({
    open,
    busy,
    mode,
    messages,
    draftComplaint,
    draftVersion,
    openSidebar,
    closeSidebar,
    toggleSidebar,
    clearChat,
    clearDraft,
    sendMessage,
    applyDraft,
    openPath,
    openTicket,
  }), [
    open, busy, mode, messages, draftComplaint, draftVersion,
    openSidebar, closeSidebar, toggleSidebar, clearChat, clearDraft,
    sendMessage, applyDraft, openPath, openTicket,
  ]);

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant() {
  const ctx = useContext(AssistantContext);
  if (!ctx) throw new Error('useAssistant must be used within an AssistantProvider');
  return ctx;
}

