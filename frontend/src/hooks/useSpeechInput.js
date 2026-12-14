import { useCallback, useEffect, useRef, useState } from 'react';

const SPEECH_ERROR_MESSAGES = {
  'not-allowed': 'Microphone access was blocked. Allow mic permission in your browser, or type in Marathi, Hindi, or English.',
  'service-not-allowed': 'Microphone speech recognition is blocked in this browser context.',
  'audio-capture': 'No microphone detected on this device.',
  'no-speech': 'No speech detected. Speak clearly and try again.',
  network: 'Speech recognition requires an active internet connection in Chrome/Edge.',
};

/**
 * Browser Web Speech API dictation hook supporting multilingual BCP-47 tags
 * (e.g. 'mr-IN', 'hi-IN', 'en-IN') with clean unmount/cancel handling.
 */
export default function useSpeechInput({ lang = 'en-IN', onResult, onError } = {}) {
  const RecognitionCtor = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition)
    : null;
  const supported = Boolean(RecognitionCtor);

  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef(null);
  const finalBufferRef = useRef('');
  const canceledRef = useRef(false);
  const onResultRef = useRef(onResult);
  const onErrorRef = useRef(onError);
  onResultRef.current = onResult;
  onErrorRef.current = onError;

  const stop = useCallback(({ cancel = false } = {}) => {
    canceledRef.current = cancel;
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      if (cancel) rec.abort();
      else rec.stop();
    } catch {
      // Ignore already-stopped recognition instance errors.
    }
  }, []);

  const start = useCallback(() => {
    if (!RecognitionCtor) {
      onErrorRef.current?.('Voice input requires Chrome, Edge, or Safari. You can still type in Marathi, Hindi, or English.');
      return;
    }
    if (listening) {
      stop({ cancel: false });
      return;
    }

    canceledRef.current = false;
    finalBufferRef.current = '';
    setInterimTranscript('');

    const rec = new RecognitionCtor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => setListening(true);

    rec.onresult = (event) => {
      let interim = '';
      let finals = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res[0]?.transcript || '';
        if (res.isFinal) finals += `${piece} `;
        else interim += piece;
      }
      finalBufferRef.current = finals.trim();
      setInterimTranscript(interim.trim());
    };

    rec.onerror = (event) => {
      if (event.error !== 'aborted') {
        onErrorRef.current?.(SPEECH_ERROR_MESSAGES[event.error] || 'Voice input could not complete. Please try again.');
      }
      canceledRef.current = true;
      setListening(false);
      setInterimTranscript('');
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setListening(false);
      setInterimTranscript('');
      if (!canceledRef.current && finalBufferRef.current.trim()) {
        onResultRef.current?.(finalBufferRef.current.trim());
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      onErrorRef.current?.('Could not start microphone listening.');
    }
  }, [RecognitionCtor, lang, listening, stop]);

  useEffect(() => () => {
    canceledRef.current = true;
    try {
      recognitionRef.current?.abort();
    } catch {
      // Ignore teardown cleanup errors.
    }
  }, []);

  return { supported, listening, interimTranscript, start, stop };
}

