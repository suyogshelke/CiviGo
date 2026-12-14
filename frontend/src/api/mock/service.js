/**
 * Mock backend service — the in-browser stand-in for the Spring Boot API.
 *
 * Every function here has a one-to-one counterpart on the real backend and
 * returns the same DTO shape, so switching VITE_USE_MOCK_API to false is the
 * only change needed to run against Java + MySQL.
 */

import { getDb, persist, nextId, resetDb } from './db';
import { delay, MockApiError, signFakeToken, sanitiseUser, fileToDataUrl } from './helpers';
import {
  STATUS, STATUS_META, ROLES, CATEGORIES, PRIORITY, PRIORITY_META, UPVOTE_THRESHOLDS, canTransition, isOpenStatus,
} from '../../utils/constants';
import { daysBetween, formatTicket } from '../../utils/formatters';
import { getCurrentUser } from '../../auth/session';
import { runAssistantFallback } from './assistantFallback';

/* ------------------------------------------------------------------- auth */

async function login({ email, password }) {
  await delay();
  const user = getDb().users.find((u) => u.email.toLowerCase() === (email || '').toLowerCase());
  if (!user || user.password !== password) {
    throw new MockApiError(401, 'Invalid email or password');
  }
  if (!user.active) throw new MockApiError(403, 'This account has been deactivated');
  return { token: signFakeToken(user), user: sanitiseUser(user) };
}

async function register(form) {
  await delay();
  const db = getDb();
  if (db.users.some((u) => u.email.toLowerCase() === form.email.toLowerCase())) {
    throw new MockApiError(409, 'An account with this email already exists');
  }
  const user = {
    id: nextId('users'),
    role: ROLES.CITIZEN,
    fullName: form.fullName,
    email: form.email,
    phone: form.phone,
    password: form.password,
    ward: form.ward,
    address: form.address,
    pincode: form.pincode || '',
    active: true,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  persist();
  return { token: signFakeToken(user), user: sanitiseUser(user) };
}

async function me(userId) {
  await delay(120);
  const user = getDb().users.find((u) => u.id === userId);
  if (!user) throw new MockApiError(404, 'User not found');
  return sanitiseUser(user);
}

async function updateProfile(userId, patch) {
  await delay();
  const db = getDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) throw new MockApiError(404, 'User not found');
  Object.assign(user, {
    fullName: patch.fullName ?? user.fullName,
    phone: patch.phone ?? user.phone,
    ward: patch.ward ?? user.ward,
    address: patch.address ?? user.address,
    pincode: patch.pincode ?? user.pincode,
  });
  persist();
  return sanitiseUser(user);
}

async function changePassword(userId, { currentPassword, newPassword }) {
  await delay();
  const user = getDb().users.find((u) => u.id === userId);
  if (!user) throw new MockApiError(404, 'User not found');
  if (user.password !== currentPassword) throw new MockApiError(400, 'Current password is incorrect');
  user.password = newPassword;
  persist();
  return { success: true };
}

/* ------------------------------------------------------- complaint helpers */

const withNames = (c, currentUserId = null) => {
  const db = getDb();
  const dept = db.departments.find((d) => d.id === c.departmentId);
  const upvotes = (db.upvotes || []).filter((u) => u.complaintId === c.id);
  const uid = currentUserId ?? getCurrentUser()?.id ?? null;
  return {
    ...c,
    departmentName: dept ? dept.name : '—',
    categoryLabel: CATEGORIES[c.category]?.label || c.category,
    upvoteCount: upvotes.length,
    hasUpvoted: uid ? upvotes.some((u) => u.userId === uid) : false,
  };
};

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (v) => (Number(v) * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lng2 - lng1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function autoRoute(category) {
  const db = getDb();
  const deptName = CATEGORIES[category]?.department;
  const dept = db.departments.find((d) => d.name === deptName);
  return dept ? dept.id : db.departments[0].id;
}

/* ---------------------------------------------------------- complaint CRUD */

async function listComplaints(filters = {}) {
  await delay();
  const db = getDb();
  let rows = db.complaints.map(withNames);

  if (filters.citizenId) rows = rows.filter((c) => c.citizenId === filters.citizenId);
  const officerFilterId = filters.assignedOfficerId ?? filters.officerId;
  if (officerFilterId) rows = rows.filter((c) => c.assignedOfficerId === Number(officerFilterId));
  if (filters.departmentId) rows = rows.filter((c) => c.departmentId === Number(filters.departmentId));
  if (filters.status) rows = rows.filter((c) => c.status === filters.status);
  if (filters.priority) rows = rows.filter((c) => c.priority === filters.priority);
  if (filters.category) rows = rows.filter((c) => c.category === filters.category);
  if (filters.ward) rows = rows.filter((c) => c.wardName === filters.ward);
  if (filters.openOnly) rows = rows.filter((c) => isOpenStatus(c.status));
  if (filters.search) {
    const q = filters.search.toLowerCase();
    rows = rows.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        String(c.id).includes(q) ||
        c.citizenName.toLowerCase().includes(q),
    );
  }
  rows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return rows;
}

async function getComplaint(id) {
  await delay();
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  const timeline = db.complaintUpdates
    .filter((u) => u.complaintId === complaint.id)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const feedback = db.feedback.find((f) => f.complaintId === complaint.id) || null;
  return { ...withNames(complaint), timeline, feedback };
}

async function createComplaint(citizen, form) {
  await delay();
  const db = getDb();
  const departmentId = autoRoute(form.category);

  const attachments = [];
  if (form.files?.length) {
    for (const file of form.files) {
      const dataUrl = await fileToDataUrl(file);
      attachments.push({ id: nextId('complaints') * 10 + attachments.length, name: file.name, type: file.type, size: file.size, dataUrl });
    }
  }

  const now = new Date().toISOString();
  const complaint = {
    id: nextId('complaints'),
    title: form.title.trim(),
    description: form.description.trim(),
    category: form.category,
    status: STATUS.SUBMITTED,
    priority: form.priority,
    departmentId,
    wardName: form.ward,
    landmark: form.landmark,
    pincode: form.pincode || citizen.pincode || '',
    latitude: form.latitude || null,
    longitude: form.longitude || null,
    citizenId: citizen.id,
    citizenName: citizen.fullName,
    assignedOfficerId: null,
    assignedOfficerName: null,
    attachments,
    createdAt: now,
    updatedAt: now,
    resolvedAt: null,
  };
  db.complaints.push(complaint);
  db.complaintUpdates.push({
    id: nextId('complaintUpdates'),
    complaintId: complaint.id,
    fromStatus: null,
    toStatus: STATUS.SUBMITTED,
    remark: 'Complaint submitted by citizen.',
    byUserId: citizen.id,
    byName: citizen.fullName,
    byRole: ROLES.CITIZEN,
    createdAt: now,
  });
  if (db.settings?.autoDispatchEnabled) {
    const loadMap = buildMockOfficerLoadMap(db);
    const picked = pickLeastLoadedOfficer(db, complaint, loadMap);
    if (picked) {
      applyMockOfficerAssignment(
        db,
        complaint,
        picked.officer,
        citizen,
        `Auto-dispatched to least-loaded officer ${picked.officer.fullName} (${picked.load} open tickets).`,
        true,
      );
    }
  }
  persist();
  return withNames(complaint);
}

/**
 * Apply a status transition. Validates against the state machine, records a
 * timeline entry, and handles side-effects (assignment, resolution stamp).
 */
async function transitionComplaint(actor, id, { toStatus, remark, officerId, resolutionNote, files }) {
  await delay();
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');

  if (toStatus && !canTransition(complaint.status, toStatus)) {
    throw new MockApiError(400, `Cannot move a complaint from ${complaint.status} to ${toStatus}`);
  }

  const fromStatus = complaint.status;
  const now = new Date().toISOString();

  if (officerId) {
    const officer = db.users.find((u) => u.id === Number(officerId) && u.role === ROLES.OFFICER);
    if (!officer) throw new MockApiError(400, 'Selected officer does not exist');
    complaint.assignedOfficerId = officer.id;
    complaint.assignedOfficerName = officer.fullName;
    complaint.departmentId = officer.departmentId;
  }

  if (files?.length) {
    complaint.attachments = complaint.attachments || [];
    for (const file of files) {
      const dataUrl = await fileToDataUrl(file);
      complaint.attachments.push({ id: Date.now() + complaint.attachments.length, name: file.name, type: file.type, size: file.size, dataUrl, resolution: true });
    }
  }

  if (toStatus) {
    complaint.status = toStatus;
    if (toStatus === STATUS.RESOLVED) complaint.resolvedAt = now;
  }
  complaint.updatedAt = now;

  db.complaintUpdates.push({
    id: nextId('complaintUpdates'),
    complaintId: complaint.id,
    fromStatus,
    toStatus: toStatus || fromStatus,
    remark: resolutionNote || remark || 'Status updated.',
    byUserId: actor.id,
    byName: actor.fullName,
    byRole: actor.role,
    createdAt: now,
  });
  persist();
  return withNames(complaint);
}

async function setPriority(actor, id, priority) {
  await delay();
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  const from = complaint.priority;
  complaint.priority = priority;
  complaint.updatedAt = new Date().toISOString();
  db.complaintUpdates.push({
    id: nextId('complaintUpdates'),
    complaintId: complaint.id,
    fromStatus: complaint.status,
    toStatus: complaint.status,
    remark: `Priority changed from ${from} to ${priority}.`,
    byUserId: actor.id,
    byName: actor.fullName,
    byRole: actor.role,
    createdAt: new Date().toISOString(),
  });
  persist();
  return withNames(complaint);
}

function buildMockOfficerLoadMap(db) {
  const officers = db.users.filter((u) => u.role === ROLES.OFFICER && u.active !== false);
  const map = new Map();
  officers.forEach((off) => {
    const openCount = db.complaints.filter((c) => c.assignedOfficerId === off.id && isOpenStatus(c.status)).length;
    map.set(off.id, { officer: off, load: openCount });
  });
  return map;
}

function pickLeastLoadedOfficer(db, complaint, loadMap = buildMockOfficerLoadMap(db)) {
  const candidates = [];
  loadMap.forEach((entry) => {
    if (!complaint.departmentId || entry.officer.departmentId === complaint.departmentId) {
      candidates.push(entry);
    }
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (a.load - b.load) || (a.officer.id - b.officer.id));
  const chosen = candidates[0];
  const load = chosen.load;
  const prevId = complaint.assignedOfficerId;
  if (prevId !== chosen.officer.id) {
    if (prevId && loadMap.has(prevId)) {
      loadMap.get(prevId).load = Math.max(0, loadMap.get(prevId).load - 1);
    }
    chosen.load += 1;
  }
  return { officer: chosen.officer, load };
}

function applyMockOfficerAssignment(db, complaint, officer, actor, remark, systemAuto = false) {
  const fromStatus = complaint.status;
  const now = new Date().toISOString();
  complaint.assignedOfficerId = officer.id;
  complaint.assignedOfficerName = officer.fullName;
  if (officer.departmentId && (!complaint.departmentId || !systemAuto)) {
    complaint.departmentId = officer.departmentId;
  }
  if ([STATUS.SUBMITTED, STATUS.UNDER_REVIEW].includes(complaint.status)) {
    complaint.status = STATUS.ASSIGNED;
  }
  complaint.updatedAt = now;
  db.complaintUpdates.push({
    id: nextId('complaintUpdates'),
    complaintId: complaint.id,
    fromStatus,
    toStatus: complaint.status,
    remark: remark || `Complaint assigned to ${officer.fullName}.`,
    byUserId: actor?.id ?? null,
    byName: systemAuto ? 'System Auto-Dispatch' : (actor?.fullName || 'Administrator'),
    byRole: systemAuto ? 'SYSTEM' : (actor?.role || ROLES.ADMIN),
    createdAt: now,
  });
  return complaint;
}

async function autoAssignComplaint(actor, id, customRemark = '') {
  await delay();
  if (!actor || actor.role !== ROLES.ADMIN) throw new MockApiError(403, 'Access forbidden');
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  if (!isOpenStatus(complaint.status)) throw new MockApiError(400, 'Only open complaints can be auto-assigned');
  const picked = pickLeastLoadedOfficer(db, complaint);
  if (!picked) {
    const dept = db.departments.find((d) => d.id === complaint.departmentId);
    throw new MockApiError(400, `No active officers available in ${dept?.name || 'any department'}.`);
  }
  const remark = (customRemark || '').trim()
    || `Auto-assigned to least-loaded officer ${picked.officer.fullName} (${picked.load} open tickets).`;
  applyMockOfficerAssignment(db, complaint, picked.officer, actor, remark, false);
  persist();
  return withNames(complaint, actor.id);
}

async function bulkComplaintAction(actor, { ids = [], action, officerId, priority, remark = '' }) {
  await delay();
  if (!actor || actor.role !== ROLES.ADMIN) throw new MockApiError(403, 'Access forbidden');
  if (!Array.isArray(ids) || ids.length === 0) throw new MockApiError(400, 'Select at least one complaint');
  const db = getDb();
  const act = String(action || '').toUpperCase();
  if (!['AUTO_ASSIGN', 'ASSIGN', 'PRIORITY'].includes(act)) {
    throw new MockApiError(400, 'Unsupported bulk action');
  }

  let fixedOfficer = null;
  if (act === 'ASSIGN') {
    fixedOfficer = db.users.find((u) => u.id === Number(officerId) && u.role === ROLES.OFFICER && u.active !== false);
    if (!fixedOfficer) throw new MockApiError(400, 'Selected officer does not exist or is inactive');
  }
  if (act === 'PRIORITY' && !Object.values(PRIORITY).includes(priority)) {
    throw new MockApiError(400, 'Valid priority is required');
  }

  const loadMap = act === 'AUTO_ASSIGN' ? buildMockOfficerLoadMap(db) : null;
  const updated = [];
  const skippedIds = [];
  const trimmedRemark = (remark || '').trim();

  for (const rawId of ids) {
    const cid = Number(rawId);
    const complaint = db.complaints.find((c) => c.id === cid);
    if (!complaint) {
      skippedIds.push(cid);
      continue;
    }
    if (act === 'PRIORITY') {
      if (complaint.priority !== priority) {
        const old = complaint.priority;
        complaint.priority = priority;
        complaint.updatedAt = new Date().toISOString();
        db.complaintUpdates.push({
          id: nextId('complaintUpdates'),
          complaintId: complaint.id,
          fromStatus: complaint.status,
          toStatus: complaint.status,
          remark: trimmedRemark || `Priority changed from ${old} to ${priority} via bulk action.`,
          byUserId: actor.id,
          byName: actor.fullName,
          byRole: actor.role,
          createdAt: complaint.updatedAt,
        });
      }
      updated.push(complaint);
      continue;
    }
    if (!isOpenStatus(complaint.status)) {
      skippedIds.push(cid);
      continue;
    }
    if (act === 'ASSIGN') {
      applyMockOfficerAssignment(
        db,
        complaint,
        fixedOfficer,
        actor,
        trimmedRemark || `Bulk-assigned to ${fixedOfficer.fullName}.`,
        false,
      );
      updated.push(complaint);
    } else {
      const picked = pickLeastLoadedOfficer(db, complaint, loadMap);
      if (!picked) {
        skippedIds.push(cid);
        continue;
      }
      applyMockOfficerAssignment(
        db,
        complaint,
        picked.officer,
        actor,
        trimmedRemark || `Bulk auto-assigned to least-loaded officer ${picked.officer.fullName} (${picked.load} open tickets).`,
        false,
      );
      updated.push(complaint);
    }
  }
  persist();
  return {
    updatedCount: updated.length,
    skippedCount: skippedIds.length,
    updatedIds: updated.map((c) => c.id),
    skippedIds,
    complaints: updated.map((c) => withNames(c, actor.id)),
  };
}

async function getDispatchSettings() {
  await delay(60);
  const db = getDb();
  return { autoDispatchEnabled: Boolean(db.settings?.autoDispatchEnabled) };
}

async function setDispatchSettings({ autoDispatchEnabled }) {
  await delay(80);
  const db = getDb();
  db.settings = { ...(db.settings || {}), autoDispatchEnabled: Boolean(autoDispatchEnabled) };
  persist();
  return { autoDispatchEnabled: Boolean(db.settings.autoDispatchEnabled) };
}

async function appendCitizenEvidence(complaint, actorId, { toStatus, remark, files }) {
  const now = new Date().toISOString();
  if (files?.length) {
    complaint.attachments = complaint.attachments || [];
    for (const file of files) {
      const dataUrl = await fileToDataUrl(file);
      complaint.attachments.push({
        id: Date.now() + complaint.attachments.length,
        name: file.name,
        type: file.type,
        size: file.size,
        dataUrl,
        resolution: false,
      });
    }
  }
  const db = getDb();
  const fromStatus = complaint.status;
  if (toStatus && toStatus !== fromStatus) {
    complaint.status = toStatus;
    if (toStatus !== STATUS.RESOLVED) complaint.resolvedAt = null;
  }
  complaint.updatedAt = now;
  const actor = db.users.find((u) => u.id === actorId);
  db.complaintUpdates.push({
    id: nextId('complaintUpdates'),
    complaintId: complaint.id,
    fromStatus,
    toStatus: toStatus || fromStatus,
    remark,
    byUserId: actorId,
    byName: actor?.fullName || 'Citizen',
    byRole: actor?.role || ROLES.CITIZEN,
    createdAt: now,
  });
  persist();
  return withNames(complaint, actorId);
}

async function addComment(actor, id, { remark, files } = {}) {
  await delay();
  if (!actor) throw new MockApiError(403, 'Authentication required');
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  if (actor.role === ROLES.CITIZEN && complaint.citizenId !== actor.id) {
    throw new MockApiError(403, 'You can only comment on your own complaints');
  }
  if ([STATUS.CLOSED, STATUS.REJECTED].includes(complaint.status)) {
    throw new MockApiError(400, 'Cannot add follow-up remarks to a closed or rejected complaint');
  }
  const text = (remark || '').trim();
  if (!text && !files?.length) {
    throw new MockApiError(400, 'Please enter a remark or attach at least one photo');
  }
  return appendCitizenEvidence(complaint, actor.id, {
    toStatus: complaint.status,
    remark: text || 'Citizen uploaded follow-up evidence.',
    files,
  });
}

async function reopenComplaint(actor, id, { remark, files } = {}) {
  await delay();
  if (!actor) throw new MockApiError(403, 'Authentication required');
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  if (actor.role === ROLES.CITIZEN && complaint.citizenId !== actor.id) {
    throw new MockApiError(403, 'You can only reopen your own complaints');
  }
  if (complaint.status !== STATUS.RESOLVED) {
    throw new MockApiError(400, 'Only resolved complaints can be reopened');
  }
  const text = (remark || '').trim();
  if (!text) {
    throw new MockApiError(400, 'Please describe why this issue needs to be reopened');
  }
  return appendCitizenEvidence(complaint, actor.id, {
    toStatus: STATUS.IN_PROGRESS,
    remark: `Reopened by citizen: ${text}`,
    files,
  });
}

/* --------------------------------------------------------------- feedback */

async function submitFeedback(citizen, complaintId, { rating, comment }) {
  await delay();
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(complaintId));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  if (complaint.citizenId !== citizen.id) throw new MockApiError(403, 'You can only rate your own complaints');
  if (![STATUS.RESOLVED, STATUS.CLOSED].includes(complaint.status)) {
    throw new MockApiError(400, 'Feedback can only be given on resolved complaints');
  }
  const existing = db.feedback.find((f) => f.complaintId === complaint.id);
  const now = new Date().toISOString();
  if (existing) {
    Object.assign(existing, { rating, comment, createdAt: now });
    persist();
    return existing;
  }
  const entry = {
    id: nextId('feedback'),
    complaintId: complaint.id,
    citizenId: citizen.id,
    citizenName: citizen.fullName,
    rating,
    comment,
    createdAt: now,
  };
  db.feedback.push(entry);
  persist();
  return entry;
}

/* ---------------------------------------------------------- departments */

async function listDepartments() {
  await delay(150);
  const db = getDb();
  return db.departments.map((d) => {
    const officers = db.users.filter((u) => u.role === ROLES.OFFICER && u.departmentId === d.id);
    const complaints = db.complaints.filter((c) => c.departmentId === d.id);
    const resolved = complaints.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status));
    return {
      ...d,
      officerCount: officers.length,
      complaintCount: complaints.length,
      resolvedCount: resolved.length,
    };
  });
}

async function saveDepartment(form) {
  await delay();
  const db = getDb();
  if (form.id) {
    const dept = db.departments.find((d) => d.id === form.id);
    if (!dept) throw new MockApiError(404, 'Department not found');
    Object.assign(dept, form);
    persist();
    return dept;
  }
  const dept = { id: nextId('departments'), active: true, ...form };
  db.departments.push(dept);
  persist();
  return dept;
}

/* --------------------------------------------------------------- users */

async function listUsers(role) {
  await delay(150);
  const db = getDb();
  let rows = db.users;
  if (role) rows = rows.filter((u) => u.role === role);
  return rows.map((u) => {
    const clean = sanitiseUser(u);
    if (u.role === ROLES.OFFICER) {
      const dept = db.departments.find((d) => d.id === u.departmentId);
      clean.departmentName = dept ? dept.name : '—';
      clean.assignedCount = db.complaints.filter((c) => c.assignedOfficerId === u.id).length;
      clean.openComplaintCount = db.complaints.filter((c) => c.assignedOfficerId === u.id && isOpenStatus(c.status)).length;
    }
    if (u.role === ROLES.CITIZEN) {
      clean.complaintCount = db.complaints.filter((c) => c.citizenId === u.id).length;
    }
    return clean;
  });
}

async function saveOfficer(form) {
  await delay();
  const db = getDb();
  if (form.id) {
    const officer = db.users.find((u) => u.id === form.id);
    if (!officer) throw new MockApiError(404, 'Officer not found');
    Object.assign(officer, {
      fullName: form.fullName, phone: form.phone, departmentId: Number(form.departmentId),
      designation: form.designation, email: form.email,
    });
    if (form.password) officer.password = form.password;
    persist();
    return sanitiseUser(officer);
  }
  if (db.users.some((u) => u.email.toLowerCase() === form.email.toLowerCase())) {
    throw new MockApiError(409, 'A user with this email already exists');
  }
  const officer = {
    id: nextId('users'), role: ROLES.OFFICER, fullName: form.fullName, email: form.email,
    phone: form.phone, password: form.password, departmentId: Number(form.departmentId),
    designation: form.designation, active: true, createdAt: new Date().toISOString(),
  };
  db.users.push(officer);
  persist();
  return sanitiseUser(officer);
}

async function toggleUserActive(userId) {
  await delay();
  const db = getDb();
  const user = db.users.find((u) => u.id === Number(userId));
  if (!user) throw new MockApiError(404, 'User not found');
  if (user.role === ROLES.ADMIN) throw new MockApiError(400, 'The administrator account cannot be deactivated');
  user.active = !user.active;
  persist();
  return sanitiseUser(user);
}

/* --------------------------------------------------------------- analytics */

async function analytics() {
  await delay();
  const db = getDb();
  const all = db.complaints;
  const total = all.length;

  const byStatus = {};
  const byCategory = {};
  const byPriority = {};
  const byWard = {};
  const byDepartment = {};

  all.forEach((c) => {
    byStatus[c.status] = (byStatus[c.status] || 0) + 1;
    byCategory[c.category] = (byCategory[c.category] || 0) + 1;
    byPriority[c.priority] = (byPriority[c.priority] || 0) + 1;
    byWard[c.wardName] = (byWard[c.wardName] || 0) + 1;
    const dept = db.departments.find((d) => d.id === c.departmentId);
    const dn = dept ? dept.name : 'Unassigned';
    byDepartment[dn] = byDepartment[dn] || { total: 0, resolved: 0 };
    byDepartment[dn].total += 1;
    if ([STATUS.RESOLVED, STATUS.CLOSED].includes(c.status)) byDepartment[dn].resolved += 1;
  });

  const resolved = all.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status));
  const pending = all.filter((c) => isOpenStatus(c.status));

  // Average resolution time (days) across complaints that carry a resolved stamp.
  const resolutionTimes = resolved
    .filter((c) => c.resolvedAt)
    .map((c) => daysBetween(c.createdAt, c.resolvedAt));
  const avgResolutionDays = resolutionTimes.length
    ? (resolutionTimes.reduce((a, b) => a + b, 0) / resolutionTimes.length).toFixed(1)
    : '0.0';

  // 6-month trend of submitted vs resolved.
  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    const key = d.toLocaleString('en-IN', { month: 'short' });
    const inMonth = (iso) => {
      const dt = new Date(iso);
      return dt.getMonth() === d.getMonth() && dt.getFullYear() === d.getFullYear();
    };
    months.push({
      month: key,
      submitted: all.filter((c) => inMonth(c.createdAt)).length,
      resolved: all.filter((c) => c.resolvedAt && inMonth(c.resolvedAt)).length,
    });
  }

  const ratings = db.feedback.map((f) => f.rating);
  const avgRating = ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : '0.0';

  return {
    totals: {
      total,
      pending: pending.length,
      resolved: resolved.length,
      resolutionRate: total ? Math.round((resolved.length / total) * 100) : 0,
      avgResolutionDays,
      avgRating,
      critical: all.filter((c) => c.priority === 'CRITICAL' && isOpenStatus(c.status)).length,
      departments: db.departments.length,
      officers: db.users.filter((u) => u.role === ROLES.OFFICER).length,
      citizens: db.users.filter((u) => u.role === ROLES.CITIZEN).length,
    },
    byStatus,
    byCategory,
    byPriority,
    byWard,
    byDepartment,
    trend: months,
    priorityMeta: PRIORITY_META,
  };
}

async function transparencyStats() {
  const base = await analytics();
  const db = getDb();
  const all = db.complaints;
  const resolvedAll = all.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status));
  const isSlaMet = (c) => {
    if (!c.resolvedAt || !c.createdAt) return false;
    const slaDays = PRIORITY_META[c.priority]?.slaDays || 10;
    return daysBetween(c.createdAt, c.resolvedAt) <= slaDays;
  };
  const slaMeasurable = resolvedAll.filter((c) => c.resolvedAt);
  const slaMetTotal = slaMeasurable.filter(isSlaMet).length;
  const slaComplianceRate = slaMeasurable.length
    ? Math.round((slaMetTotal / slaMeasurable.length) * 100)
    : (resolvedAll.length ? 0 : 100);
  const totalUpvotes = (db.upvotes || []).length;

  const departmentScorecard = db.departments
    .filter((d) => d.active !== false)
    .map((dept) => {
      const items = all.filter((c) => c.departmentId === dept.id);
      const resItems = items.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status));
      const openItems = items.filter((c) => isOpenStatus(c.status));
      const slaItems = resItems.filter((c) => c.resolvedAt);
      const slaMet = slaItems.filter(isSlaMet).length;
      const dDays = slaItems.map((c) => daysBetween(c.createdAt, c.resolvedAt));
      const ratings = items
        .map((c) => db.feedback.find((f) => f.complaintId === c.id)?.rating)
        .filter((r) => r != null);
      return {
        id: dept.id,
        name: dept.name,
        code: dept.code,
        total: items.length,
        open: openItems.length,
        resolved: resItems.length,
        resolutionRate: items.length ? Math.round((resItems.length / items.length) * 100) : 0,
        slaMetCount: slaMet,
        slaComplianceRate: slaItems.length ? Math.round((slaMet / slaItems.length) * 100) : (resItems.length ? 0 : 100),
        avgResolutionDays: dDays.length ? (dDays.reduce((a, b) => a + b, 0) / dDays.length).toFixed(1) : '0.0',
        avgRating: ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1) : null,
      };
    })
    .sort((a, b) => (b.slaComplianceRate - a.slaComplianceRate) || (b.resolutionRate - a.resolutionRate) || a.name.localeCompare(b.name));

  const wardBuckets = {};
  all.forEach((c) => {
    const w = (c.wardName || '').trim();
    if (!w) return;
    if (!wardBuckets[w]) {
      wardBuckets[w] = { ward: w, total: 0, open: 0, resolved: 0, critical: 0, upvotes: 0, days: [] };
    }
    const b = wardBuckets[w];
    b.total += 1;
    b.upvotes += (db.upvotes || []).filter((u) => u.complaintId === c.id).length;
    if (isOpenStatus(c.status)) {
      b.open += 1;
      if (c.priority === PRIORITY.CRITICAL) b.critical += 1;
    }
    if ([STATUS.RESOLVED, STATUS.CLOSED].includes(c.status)) {
      b.resolved += 1;
      if (c.resolvedAt) b.days.push(daysBetween(c.createdAt, c.resolvedAt));
    }
  });
  const maxWardTotal = Math.max(1, ...Object.values(wardBuckets).map((b) => b.total));
  const wardRankings = Object.values(wardBuckets)
    .map((b) => ({
      ward: b.ward,
      total: b.total,
      open: b.open,
      resolved: b.resolved,
      critical: b.critical,
      upvotes: b.upvotes,
      resolutionRate: b.total ? Math.round((b.resolved / b.total) * 100) : 0,
      avgResolutionDays: b.days.length ? (b.days.reduce((a, x) => a + x, 0) / b.days.length).toFixed(1) : '0.0',
      heatScore: Math.round((b.total / maxWardTotal) * 100),
    }))
    .sort((a, b) => (b.open - a.open) || (b.total - a.total) || (b.upvotes - a.upvotes));

  const recentResolutions = [...resolvedAll]
    .sort((a, b) => {
      const ha = (a.attachments?.length ? 1 : 0);
      const hb = (b.attachments?.length ? 1 : 0);
      if (ha !== hb) return hb - ha;
      return new Date(b.resolvedAt || b.updatedAt) - new Date(a.resolvedAt || a.updatedAt);
    })
    .slice(0, 6)
    .map((c) => {
      const dept = db.departments.find((d) => d.id === c.departmentId);
      const atts = c.attachments || [];
      const resUpdates = db.complaintUpdates.filter((u) => u.complaintId === c.id && u.toStatus === STATUS.RESOLVED);
      const latestNote = resUpdates.length ? resUpdates[resUpdates.length - 1].remark : '';
      const fb = db.feedback.find((f) => f.complaintId === c.id);
      return {
        id: c.id,
        title: c.title,
        category: c.category,
        categoryLabel: CATEGORIES[c.category]?.label || c.category,
        priority: c.priority,
        ward: c.wardName || '',
        departmentName: dept ? dept.name : 'Municipal Operations',
        upvoteCount: (db.upvotes || []).filter((u) => u.complaintId === c.id).length,
        createdAt: c.createdAt,
        resolvedAt: c.resolvedAt,
        turnaroundDays: c.resolvedAt ? Number(daysBetween(c.createdAt, c.resolvedAt).toFixed(1)) : null,
        resolutionNote: latestNote,
        rating: fb?.rating ?? null,
        beforePhotos: atts.filter((a) => !a.resolution),
        afterPhotos: atts.filter((a) => Boolean(a.resolution)),
      };
    });

  return {
    totals: {
      ...base.totals,
      slaComplianceRate,
      totalUpvotes,
    },
    departmentScorecard,
    wardRankings,
    recentResolutions,
    trend: base.trend,
    byStatus: base.byStatus,
    priorityMeta: PRIORITY_META,
  };
}

async function getSystemHealth() {
  await delay(100);
  const db = getDb();
  const pendingBreaches = db.complaints.filter((c) => {
    if (!isOpenStatus(c.status)) return false;
    const slaDays = PRIORITY_META[c.priority]?.slaDays || 10;
    return daysBetween(c.createdAt) > slaDays;
  }).length;
  return {
    status: 'healthy',
    django: {
      status: 'online',
      version: 'Mock Simulation',
      pythonVersion: 'Browser Sandbox',
      debug: false,
      autoDispatchEnabled: Boolean(db.settings?.autoDispatchEnabled),
    },
    database: {
      status: 'connected',
      engine: 'LocalStorage Mock DB',
      latencyMs: 1.2,
      counts: {
        complaints: db.complaints.length,
        departments: db.departments.length,
        users: db.users.length,
      },
    },
    gemini: {
      status: 'fallback',
      configured: false,
      model: 'Smart Assist Rule Engine',
    },
    storage: {
      status: 'ephemeral',
      provider: 'Browser Session DataURLs',
      persistent: false,
    },
    email: {
      status: 'console',
      configured: false,
      provider: 'Simulated Console Log',
      host: 'mock-sandbox',
      fromEmail: 'noreply@civigo.local',
      pendingSlaBreaches: pendingBreaches,
    },
  };
}

async function sendSlaAlerts(force = false) {
  await delay(180);
  const db = getDb();
  db.settings = db.settings || {};
  db.settings.slaEmailAlerts = db.settings.slaEmailAlerts || {};
  const breached = db.complaints.filter((c) => {
    if (!isOpenStatus(c.status)) return false;
    const slaDays = PRIORITY_META[c.priority]?.slaDays || 10;
    return daysBetween(c.createdAt) > slaDays;
  });
  let emailsSent = 0;
  let skippedCount = 0;
  const notifiedTicketIds = [];
  breached.forEach((c) => {
    const key = `sla:${c.id}`;
    if (db.settings.slaEmailAlerts[key] && !force) {
      skippedCount += 1;
      return;
    }
    db.settings.slaEmailAlerts[key] = new Date().toISOString();
    emailsSent += 1;
    notifiedTicketIds.push(c.id);
  });
  persist();
  return {
    breachedCount: breached.length,
    emailsSent,
    skippedCount,
    notifiedTicketIds,
    emailMode: 'SIMULATED',
  };
}

async function officerStats(officerId) {
  await delay(150);
  const db = getDb();
  const mine = db.complaints.filter((c) => c.assignedOfficerId === officerId);
  return {
    assigned: mine.length,
    inProgress: mine.filter((c) => c.status === STATUS.IN_PROGRESS).length,
    resolved: mine.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status)).length,
    pending: mine.filter((c) => [STATUS.ASSIGNED, STATUS.IN_PROGRESS].includes(c.status)).length,
  };
}

async function citizenStats(citizenId) {
  await delay(150);
  const db = getDb();
  const mine = db.complaints.filter((c) => c.citizenId === citizenId);
  return {
    total: mine.length,
    open: mine.filter((c) => isOpenStatus(c.status)).length,
    resolved: mine.filter((c) => [STATUS.RESOLVED, STATUS.CLOSED].includes(c.status)).length,
    awaitingFeedback: mine.filter(
      (c) => c.status === STATUS.RESOLVED && !db.feedback.some((f) => f.complaintId === c.id),
    ).length,
  };
}

async function assistantChat({ message, context, imageName = '' }) {
  await delay(220);
  return runAssistantFallback(message, context, { lookupMockDb: true, imageName });
}

async function listCommunityComplaints(actor, filters = {}) {
  await delay();
  const db = getDb();
  let rows = db.complaints
    .filter((c) => isOpenStatus(c.status))
    .map((c) => withNames(c, actor?.id));
  if (filters.ward) rows = rows.filter((c) => c.wardName === filters.ward);
  if (filters.category) rows = rows.filter((c) => c.category === filters.category);
  rows.sort((a, b) => (b.upvoteCount - a.upvoteCount) || (new Date(b.createdAt) - new Date(a.createdAt)));
  return rows;
}

async function nearbyComplaints(actor, { ward, category, lat, lng, radiusKm = 1.5, limit = 5 } = {}) {
  await delay(140);
  const hasGps = lat !== undefined && lat !== null && lat !== '' && lng !== undefined && lng !== null && lng !== '';
  const hasWardCat = Boolean(ward && category);
  if (!hasGps && !hasWardCat) return [];

  const db = getDb();
  const matches = [];
  for (const raw of db.complaints) {
    if (!isOpenStatus(raw.status)) continue;
    if (category && raw.category !== category) continue;

    let dist = null;
    if (hasGps && raw.latitude != null && raw.longitude != null) {
      dist = haversineKm(lat, lng, raw.latitude, raw.longitude);
    }
    const wardMatch = Boolean(ward && raw.wardName === ward);
    const gpsMatch = dist !== null && dist <= Number(radiusKm);
    if ((hasWardCat && wardMatch) || gpsMatch) {
      matches.push({
        ...withNames(raw, actor?.id),
        distanceKm: dist !== null ? Number(dist.toFixed(2)) : null,
      });
    }
  }
  matches.sort((a, b) => {
    const da = a.distanceKm ?? 9999;
    const dbDist = b.distanceKm ?? 9999;
    if (da !== dbDist) return da - dbDist;
    if (b.upvoteCount !== a.upvoteCount) return b.upvoteCount - a.upvoteCount;
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
  return matches.slice(0, limit);
}

async function toggleUpvote(actor, id) {
  await delay(140);
  if (!actor || actor.role !== ROLES.CITIZEN) throw new MockApiError(403, 'Only citizens can upvote open complaints');
  const db = getDb();
  const complaint = db.complaints.find((c) => c.id === Number(id));
  if (!complaint) throw new MockApiError(404, 'Complaint not found');
  if (!isOpenStatus(complaint.status)) throw new MockApiError(400, 'Only open complaints can be upvoted');
  if (complaint.citizenId === actor.id) throw new MockApiError(400, 'You already reported this issue');

  db.upvotes = db.upvotes || [];
  const idx = db.upvotes.findIndex((u) => u.complaintId === complaint.id && u.userId === actor.id);
  let upvoted = false;
  let escalated = false;

  if (idx >= 0) {
    db.upvotes.splice(idx, 1);
  } else {
    db.upvotes.push({ complaintId: complaint.id, userId: actor.id, createdAt: new Date().toISOString() });
    upvoted = true;
    const count = db.upvotes.filter((u) => u.complaintId === complaint.id).length;
    const rank = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
    let target = null;
    if (count >= UPVOTE_THRESHOLDS.CRITICAL && rank[complaint.priority] < rank.CRITICAL) {
      target = PRIORITY.CRITICAL;
    } else if (count >= UPVOTE_THRESHOLDS.HIGH && rank[complaint.priority] < rank.HIGH) {
      target = PRIORITY.HIGH;
    }
    if (target) {
      const old = complaint.priority;
      complaint.priority = target;
      complaint.updatedAt = new Date().toISOString();
      escalated = true;
      db.complaintUpdates.push({
        id: nextId('complaintUpdates'),
        complaintId: complaint.id,
        fromStatus: complaint.status,
        toStatus: complaint.status,
        remark: `Priority auto-escalated from ${old} to ${target} after reaching ${count} citizen upvotes.`,
        byUserId: actor.id,
        byName: 'System Auto-Escalation',
        byRole: 'SYSTEM',
        createdAt: complaint.updatedAt,
      });
    }
  }
  persist();
  return { ...withNames(complaint, actor.id), upvoted, escalated };
}

function buildMockNotifications(actor) {
  if (!actor) return { items: [], unreadCount: 0 };
  const db = getDb();
  const readSet = new Set((db.notificationReads || []).filter((r) => r.userId === actor.id).map((r) => r.key));
  const warnWindow = { LOW: 4, MEDIUM: 3, HIGH: 2, CRITICAL: 1 };
  const now = Date.now();
  const items = [];

  if (actor.role === ROLES.CITIZEN) {
    const mineIds = new Set(db.complaints.filter((c) => c.citizenId === actor.id).map((c) => c.id));
    db.complaintUpdates
      .filter((u) => mineIds.has(u.complaintId) && !(u.byUserId === actor.id && u.byRole === ROLES.CITIZEN))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 20)
      .forEach((u) => {
        const c = db.complaints.find((x) => x.id === u.complaintId);
        if (!c) return;
        const ref = formatTicket(c.id, c.createdAt);
        const key = `update:${u.id}`;
        const isEsc = u.byRole === 'SYSTEM';
        const label = STATUS_META[u.toStatus]?.label || u.toStatus;
        items.push({
          key,
          type: isEsc ? 'ESCALATION' : 'STATUS_UPDATE',
          severity: isEsc ? 'warning' : ([STATUS.RESOLVED, STATUS.CLOSED].includes(u.toStatus) ? 'success' : (u.toStatus === STATUS.REJECTED ? 'danger' : 'info')),
          title: isEsc ? `Priority Escalated · ${ref}` : `${ref} → ${label}`,
          message: `${c.title} — ${u.remark || 'Updated by municipal team.'}`.slice(0, 180),
          complaintId: c.id,
          link: `/citizen/complaints/${c.id}`,
          createdAt: u.createdAt,
          read: readSet.has(key),
        });
      });
  } else if (actor.role === ROLES.OFFICER || actor.role === ROLES.ADMIN) {
    const scope = db.complaints.filter((c) => isOpenStatus(c.status) && (actor.role === ROLES.ADMIN || c.assignedOfficerId === actor.id));
    scope.forEach((c) => {
      const sla = PRIORITY_META[c.priority]?.slaDays || 10;
      const age = Math.max(0, (now - new Date(c.createdAt).getTime()) / 86400000);
      const rem = sla - age;
      const ref = formatTicket(c.id, c.createdAt);
      const prefix = actor.role === ROLES.ADMIN ? 'admin' : 'officer';
      if (age > sla) {
        const overdueD = Math.max(1, Math.ceil(age - sla));
        const key = `${prefix}_breach:${c.id}`;
        items.push({
          key,
          type: 'SLA_BREACH',
          severity: 'danger',
          title: `${actor.role === ROLES.ADMIN ? 'Overdue Ticket' : 'SLA Overdue'} · ${ref}`,
          message: `${c.title} overdue by ${overdueD}d (${c.priority} target: ${sla}d).`,
          complaintId: c.id,
          link: `/${actor.role.toLowerCase()}/complaints/${c.id}`,
          createdAt: c.updatedAt || c.createdAt,
          read: readSet.has(key),
        });
      } else if (rem <= (warnWindow[c.priority] || 2) && (actor.role === ROLES.OFFICER || ['CRITICAL', 'HIGH'].includes(c.priority))) {
        const key = `${prefix}_warn:${c.id}`;
        items.push({
          key,
          type: 'SLA_WARNING',
          severity: 'warning',
          title: `Approaching SLA · ${ref}`,
          message: `${c.title} has ~${Math.max(1, Math.ceil(rem))}d left (${c.priority}).`,
          complaintId: c.id,
          link: `/${actor.role.toLowerCase()}/complaints/${c.id}`,
          createdAt: c.updatedAt || c.createdAt,
          read: readSet.has(key),
        });
      }
    });
  }

  if (actor.role === ROLES.OFFICER || actor.role === ROLES.ADMIN) {
    const linkPrefix = actor.role === ROLES.ADMIN ? '/admin' : '/officer';
    (db.complaintUpdates || []).forEach((u) => {
      const c = db.complaints.find((item) => item.id === u.complaintId);
      if (!c) return;
      const officerOwned = actor.role === ROLES.OFFICER && c.assignedOfficerId === actor.id;
      const isReopen = u.fromStatus === STATUS.RESOLVED && u.toStatus === STATUS.IN_PROGRESS;
      if (isReopen && (actor.role === ROLES.ADMIN || officerOwned)) {
        const key = `REOPENED:${c.id}:${u.id}`;
        items.push({
          key,
          type: 'REOPENED',
          severity: 'warning',
          title: `Ticket ${c.ticketNumber} reopened`,
          message: `${u.byName || 'Citizen'} reopened resolved issue: "${(u.remark || '').slice(0, 90)}"`,
          complaintId: c.id,
          ticketNumber: c.ticketNumber,
          link: `${linkPrefix}/complaints/${c.id}`,
          createdAt: u.createdAt,
          read: readSet.has(key),
        });
      } else if (officerOwned && u.byRole === ROLES.CITIZEN && u.fromStatus === u.toStatus) {
        const key = `CITIZEN_COMMENT:${c.id}:${u.id}`;
        items.push({
          key,
          type: 'CITIZEN_COMMENT',
          severity: 'info',
          title: `Citizen reply on ${c.ticketNumber}`,
          message: (u.remark || 'New follow-up remark posted').slice(0, 100),
          complaintId: c.id,
          ticketNumber: c.ticketNumber,
          link: `/officer/complaints/${c.id}`,
          createdAt: u.createdAt,
          read: readSet.has(key),
        });
      }
    });
  }

  items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return { items: items.slice(0, 25), unreadCount: items.slice(0, 25).filter((i) => !i.read).length };
}

async function listNotifications(actor) {
  await delay(100);
  return buildMockNotifications(actor);
}

async function markNotificationsRead(actor, { key, keys = [], all = false } = {}) {
  await delay(80);
  if (!actor) return { items: [], unreadCount: 0 };
  const db = getDb();
  db.notificationReads = db.notificationReads || [];
  let toMark = [];
  if (all) {
    toMark = buildMockNotifications(actor).items.filter((i) => !i.read).map((i) => i.key);
  } else {
    if (key) toMark.push(key);
    if (Array.isArray(keys)) toMark.push(...keys);
  }
  toMark.forEach((k) => {
    if (!db.notificationReads.some((r) => r.userId === actor.id && r.key === k)) {
      db.notificationReads.push({ userId: actor.id, key: k });
    }
  });
  persist();
  return buildMockNotifications(actor);
}

export const mockService = {
  login, register, me, updateProfile, changePassword,
  listComplaints, listCommunityComplaints, nearbyComplaints, toggleUpvote,
  getComplaint, createComplaint, transitionComplaint, setPriority,
  autoAssignComplaint, bulkComplaintAction,
  getDispatchSettings, setDispatchSettings,
  addComment, reopenComplaint,
  submitFeedback,
  listDepartments, saveDepartment,
  listUsers, saveOfficer, toggleUserActive,
  analytics, officerStats, citizenStats, transparencyStats,
  getSystemHealth, sendSlaAlerts,
  assistantChat,
  listNotifications, markNotificationsRead,
  resetDb,
};
