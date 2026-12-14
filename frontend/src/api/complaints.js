import client from './client';
import { USE_MOCK } from './flags';
import { mockService } from './mock/service';
import { getCurrentUser } from '../auth/session';

export async function list(filters = {}) {
  if (USE_MOCK) return mockService.listComplaints(filters);
  return client.get('/complaints', { params: filters });
}

export async function get(id) {
  if (USE_MOCK) return mockService.getComplaint(id);
  return client.get(`/complaints/${id}`);
}

export async function create(form) {
  if (USE_MOCK) return mockService.createComplaint(getCurrentUser(), form);
  const data = new FormData();
  Object.entries(form).forEach(([k, v]) => {
    if (k === 'files' && v) v.forEach((f) => data.append('files', f));
    else if (v !== undefined && v !== null) data.append(k, v);
  });
  return client.post('/complaints', data, { headers: { 'Content-Type': 'multipart/form-data' } });
}

export async function transition(id, payload) {
  if (USE_MOCK) return mockService.transitionComplaint(getCurrentUser(), id, payload);
  const data = new FormData();
  Object.entries(payload).forEach(([k, v]) => {
    if (k === 'files' && v) v.forEach((f) => data.append('files', f));
    else if (v !== undefined && v !== null) data.append(k, v);
  });
  return client.patch(`/complaints/${id}/status`, data, { headers: { 'Content-Type': 'multipart/form-data' } });
}

export async function setPriority(id, priority) {
  if (USE_MOCK) return mockService.setPriority(getCurrentUser(), id, priority);
  return client.patch(`/complaints/${id}/priority`, { priority });
}

export async function assign(id, officerId, remark) {
  if (USE_MOCK) return mockService.transitionComplaint(getCurrentUser(), id, { toStatus: 'ASSIGNED', officerId, remark });
  return client.patch(`/complaints/${id}/assign`, { officerId, remark });
}

export async function autoAssign(id, remark) {
  if (USE_MOCK) return mockService.autoAssignComplaint(getCurrentUser(), id, remark);
  return client.post(`/complaints/${id}/auto-assign`, remark ? { remark } : {});
}

export async function bulkAction({ ids, action, officerId, priority, remark }) {
  if (USE_MOCK) return mockService.bulkComplaintAction(getCurrentUser(), { ids, action, officerId, priority, remark });
  return client.post('/complaints/bulk-action', { ids, action, officerId, priority, remark });
}

export async function community(filters = {}) {
  if (USE_MOCK) return mockService.listCommunityComplaints(getCurrentUser(), filters);
  return client.get('/complaints', { params: { ...filters, community: true } });
}

export async function nearby({ ward, category, lat, lng, radiusKm = 1.5, limit = 5 } = {}) {
  if (USE_MOCK) return mockService.nearbyComplaints(getCurrentUser(), { ward, category, lat, lng, radiusKm, limit });
  return client.get('/complaints/nearby', {
    params: { ward, category, lat, lng, radiusKm, limit },
  });
}

export async function upvote(id) {
  if (USE_MOCK) return mockService.toggleUpvote(getCurrentUser(), id);
  return client.post(`/complaints/${id}/upvote`);
}

function buildRemarkPayload(remark, files) {
  if (files?.length) {
    const data = new FormData();
    if (remark) data.append('remark', remark);
    files.forEach((f) => data.append('files', f));
    return data;
  }
  return { remark };
}

export async function comment(id, { remark, files } = {}) {
  if (USE_MOCK) return mockService.addComment(getCurrentUser(), id, { remark, files });
  const payload = buildRemarkPayload(remark, files);
  return client.post(`/complaints/${id}/comment`, payload, payload instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined);
}

export async function reopen(id, { remark, files } = {}) {
  if (USE_MOCK) return mockService.reopenComplaint(getCurrentUser(), id, { remark, files });
  const payload = buildRemarkPayload(remark, files);
  return client.post(`/complaints/${id}/reopen`, payload, payload instanceof FormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined);
}
