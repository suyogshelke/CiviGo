import client from './client';
import { USE_MOCK } from './flags';
import { mockService } from './mock/service';
import { runAssistantFallback } from './mock/assistantFallback';

/**
 * Send a conversational message to the CiviGo AI assistant.
 * Uses the mock fallback engine when VITE_USE_MOCK_API=true or when the
 * live backend is temporarily unreachable so citizens still get drafting help.
 */
export async function chat({ message, history = [], context = {} }) {
  if (USE_MOCK) {
    return mockService.assistantChat({ message, history, context });
  }
  try {
    return await client.post(
      '/assistant/chat',
      { message, history, context },
      { timeout: 25000 },
    );
  } catch (err) {
    if (err.status === 0 || err.status === 404 || err.status >= 500) {
      return {
        ...runAssistantFallback(message, context, { lookupMockDb: false }),
        offlineFallback: true,
      };
    }
    throw err;
  }
}

