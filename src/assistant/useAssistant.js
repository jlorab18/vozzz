// Estado del productor IA en la interfaz: conversación, conexión y herramientas.

import { useCallback, useEffect, useRef, useState } from 'react';
import { engine } from '../audio/AudioEngine.js';
import { TOOLS, applyClipTool, applyMixTool, contextBlock, validateAnalyze, validatePreview } from './protocol.js';
import { analyzeTracks, findSoundInClip } from './analysis.js';
import { assistantStatus, runAssistantTurn } from './client.js';

let messageId = 0;

export function useAssistant({ state, dispatch, busy, enabled }) {
  const latest = useRef({ state, busy });
  latest.current = { state, busy };
  const history = useRef([]);
  const toolResults = useRef(new Map());
  const activeRequest = useRef(null);
  const previewTimer = useRef(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [connection, setConnection] = useState({ status: 'checking', model: '' });
  const [refreshKey, setRefreshKey] = useState(0);
  const append = useCallback((message) => setMessages((prev) => [...prev, { ...message, id: ++messageId }]), []);

  const cancel = useCallback(() => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      cancel();
      return undefined;
    }
    const controller = new AbortController();
    setConnection({ status: 'checking', model: '' });
    assistantStatus(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setConnection({ status: result.configured ? 'ready' : 'missing', model: result.model, provider: result.provider ?? 'Claude', providerId: result.providerId });
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setConnection({ status: 'error', model: '', error: reason.message });
      });
    return () => controller.abort();
  }, [enabled, refreshKey, cancel]);

  useEffect(
    () => () => {
      activeRequest.current?.abort();
      clearTimeout(previewTimer.current);
    },
    [],
  );

  // Despacha una acción y deja el estado «al día» para la siguiente herramienta,
  // aunque React aún no haya vuelto a pintar
  const dispatchLive = useCallback(
    (action) => {
      dispatch(action);
      const s = latest.current.state;
      if (action.type === 'UPDATE_TRACK') {
        latest.current = { ...latest.current, state: { ...s, tracks: s.tracks.map((t) => (t.id === action.id ? { ...t, ...action.patch } : t)) } };
      } else if (action.type === 'SET_SONG_KEY') {
        const songKey = { key: action.key, scale: action.scale };
        latest.current = {
          ...latest.current,
          state: {
            ...s,
            songKey,
            tracks: s.tracks.map((t) =>
              t.kind === 'voice' && t.effects?.autotune
                ? { ...t, effects: { ...t.effects, autotune: { ...t.effects.autotune, params: { ...t.effects.autotune.params, ...songKey } } } }
                : t,
            ),
          },
        };
      }
    },
    [dispatch],
  );

  const tools = useCallback(
    () => ({
      [TOOLS.analyze]: async (input) => {
        const s = latest.current.state;
        return analyzeTracks(s, validateAnalyze(s, input));
      },
      [TOOLS.mix]: async (input) => ({
        applied: applyMixTool(latest.current.state, input, dispatchLive, latest.current.busy),
        undo: 'Ctrl+Z',
      }),
      [TOOLS.clips]: async (input) => ({
        applied: applyClipTool(latest.current.state, input, dispatchLive, latest.current.busy, { findSilence: findSoundInClip }),
        undo: 'Ctrl+Z',
      }),
      [TOOLS.preview]: async (input) => {
        if (latest.current.busy) throw new Error('No se puede reproducir mientras se graba.');
        const p = validatePreview(input);
        clearTimeout(previewTimer.current);
        if (p.action === 'stop') {
          engine.stop();
          return { playing: false };
        }
        const from = p.from ?? latest.current.state.cursor ?? 0;
        engine.play(from);
        if (p.to !== undefined) previewTimer.current = setTimeout(() => engine.stop(), (p.to - from) * 1000);
        return { playing: true, from, to: p.to ?? null };
      },
    }),
    [dispatchLive],
  );

  const run = useCallback(async () => {
    if (activeRequest.current || latest.current.busy) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      await runAssistantTurn({
        messages: history.current,
        toolResults: toolResults.current,
        tools: tools(),
        getContext: () => contextBlock(latest.current.state, latest.current.busy),
        signal: controller.signal,
        onText: (text) => append({ role: 'assistant', text }),
        onNote: (text) => append({ role: 'note', text }),
        onApplied: (name, output) => {
          if (output?.applied) append({ role: 'action', changes: output.applied });
          else if (name === TOOLS.analyze && !output?.error) append({ role: 'analysis', tracks: output.tracks ?? [] });
        },
      });
      if (!controller.signal.aborted) setConnection((previous) => ({ ...previous, status: 'connected' }));
    } catch (reason) {
      if (!controller.signal.aborted && activeRequest.current === controller) setError(reason.message);
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }, [append, tools]);

  const send = useCallback(
    (value) => {
      const text = value.trim();
      if (!text || text.length > 8000 || activeRequest.current || latest.current.busy || !['ready', 'connected'].includes(connection.status)) {
        return false;
      }
      // El mensaje y el estado actual de la sesión van juntos (solo se añade, nunca se edita)
      history.current.push({ role: 'user', content: [{ type: 'text', text }, contextBlock(latest.current.state, latest.current.busy)] });
      append({ role: 'user', text });
      run();
      return true;
    },
    [connection.status, append, run],
  );

  const reset = useCallback(() => {
    cancel();
    history.current = [];
    toolResults.current.clear();
    setMessages([]);
    setError(null);
  }, [cancel]);

  return { messages, loading, error, connection, send, cancel, reset, retry: run, refresh: () => setRefreshKey((key) => key + 1) };
}
