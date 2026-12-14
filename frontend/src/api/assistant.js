import client from './client';
import { USE_MOCK } from './flags';
import { mockService } from './mock/service';
import { runAssistantFallback } from './mock/assistantFallback';

/**
 * Send a text or photo-assisted message to the CiviGo AI assistant.
 * Uses the mock fallback engine when VITE_USE_MOCK_API=true or when the
 * live backend is unreachable so citizens still get drafting help.
 */
export async function chat({ message = '', history = [], context = {}, image = null }) {
  if (USE_MOCK) {
    return mockService.assistantChat({ message, history, context, imageName: image?.name || '' });
  }
  try {
    if (image) {
      const formData = new FormData();
      formData.append('message', message || '');
      formData.append('history', JSON.stringify(history));
      formData.append('context', JSON.stringify(context));
      formData.append('image', image);
      return await client.post('/assistant/chat', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 35000,
      });
    }
    return await client.post(
      '/assistant/chat',
      { message, history, context },
      { timeout: 25000 },
    );
  } catch (err) {
    if (err.status === 0 || err.status === 404 || err.status >= 500) {
      return {
        ...runAssistantFallback(message, context, { lookupMockDb: false, imageName: image?.name || '' }),
        offlineFallback: true,
      };
    }
    throw err;
  }
}
