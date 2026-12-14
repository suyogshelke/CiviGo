import client from './client';
import { USE_MOCK } from './flags';
import { mockService } from './mock/service';

/**
 * System / maintenance operations.
 * `reset` restores the deterministic demo seed — only meaningful when the
 * in-browser mock backend is active.
 */
export async function reset() {
  if (USE_MOCK) return mockService.resetDb();
  throw new Error('Demo data can only be reset while the mock backend is enabled.');
}

export async function getDispatchSettings() {
  if (USE_MOCK) return mockService.getDispatchSettings();
  return client.get('/system/dispatch-settings');
}

export async function setDispatchSettings({ autoDispatchEnabled }) {
  if (USE_MOCK) return mockService.setDispatchSettings({ autoDispatchEnabled });
  return client.patch('/system/dispatch-settings', { autoDispatchEnabled: Boolean(autoDispatchEnabled) });
}

export async function getHealth() {
  if (USE_MOCK) return mockService.getSystemHealth();
  return client.get('/system/health');
}

export async function sendSlaAlerts(force = false) {
  if (USE_MOCK) return mockService.sendSlaAlerts(force);
  return client.post('/system/sla-alerts/send', { force: Boolean(force) });
}
