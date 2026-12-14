import client from './client';
import { USE_MOCK } from './flags';
import { mockService } from './mock/service';
import { getCurrentUser } from '../auth/session';

export async function list() {
  if (USE_MOCK) return mockService.listNotifications(getCurrentUser());
  return client.get('/notifications', { skipSlowNotice: true });
}

export async function markRead(payload) {
  if (USE_MOCK) return mockService.markNotificationsRead(getCurrentUser(), payload);
  return client.post('/notifications/read', payload, { skipSlowNotice: true });
}

