// Proveedores gratuitos del productor IA con la API «compatible con OpenAI»:
//   - Gemini (Google AI Studio, plan gratuito): https://generativelanguage.googleapis.com/v1beta/openai/
//   - Ollama (modelos en tu ordenador):         http://127.0.0.1:11434/v1
//
// El navegador guarda la conversación en el formato de Claude (bloques text,
// tool_use, tool_result). Aquí se traduce a mensajes de OpenAI a la ida y la
// respuesta vuelve a bloques de Claude: el chat del navegador no cambia.
//
// Gemini 3 firma cada llamada a herramienta (tool_calls[].extra_content.google
// .thought_signature) y rechaza la conversación si la firma no vuelve tal cual.
// Se guarda en el bloque tool_use (campo extra_content) y se reenvía.

import { randomUUID } from 'node:crypto';
import { TOOLS, TOOL_DEFINITIONS } from '../src/assistant/protocol.js';

export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const OLLAMA_URL = 'http://127.0.0.1:11434/v1';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_OLLAMA_MODEL = 'qwen3:8b';

const TOOL_NAMES = new Set(Object.values(TOOLS));

export class ProviderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Esquema JSON reducido que aceptan Gemini y los modelos locales: sin
// additionalProperties ni límites numéricos (los rangos van en la descripción;
// Vozzz valida igualmente cada valor antes de aplicarlo).
export function simplifySchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = {};
  if (schema.type) out.type = schema.type;
  const notes = [];
  if (schema.minimum !== undefined && schema.maximum !== undefined) notes.push(`de ${schema.minimum} a ${schema.maximum}`);
  if (schema.type === 'integer') notes.push('entero');
  const description = [schema.description, notes.length ? `(${notes.join(', ')})` : ''].filter(Boolean).join(' ');
  if (description) out.description = description;
  if (schema.enum) out.enum = schema.enum;
  if (schema.items) out.items = simplifySchema(schema.items);
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, simplifySchema(v)]));
  }
  if (schema.required?.length) out.required = schema.required;
  return out;
}

export const OPENAI_TOOLS = TOOL_DEFINITIONS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: simplifySchema(t.input_schema) },
}));

// Conversación de Vozzz (formato Claude) -> mensajes de Chat Completions
export function toOpenAIMessages(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    if (m.role === 'user') {
      // Los resultados de herramientas van primero, como mensajes «tool»
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content });
      }
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
      if (text) out.push({ role: 'user', content: text });
    } else {
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
      const calls = m.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({
          id: b.id,
          type: 'function',
          function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
          ...(b.extra_content ? { extra_content: b.extra_content } : {}),
        }));
      const msg = { role: 'assistant', content: text || null };
      if (calls.length) msg.tool_calls = calls;
      else if (!text) msg.content = '…';
      out.push(msg);
    }
  }
  return out;
}

// Algunos modelos locales (Qwen 3) escriben su razonamiento entre <think>
const stripThinking = (s) => (s ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();

// Respuesta de Chat Completions -> bloques de Claude
export function fromOpenAIResponse(data, { allowTools = true } = {}) {
  const choice = data?.choices?.[0];
  if (!choice?.message) throw new ProviderError(502, 'La IA no ha devuelto una respuesta. Prueba con otro mensaje.');
  if (choice.finish_reason === 'length') throw new ProviderError(502, 'La respuesta de la IA quedó incompleta. Pide algo más concreto.');
  const content = [];
  const text = stripThinking(typeof choice.message.content === 'string' ? choice.message.content : '');
  if (text) content.push({ type: 'text', text });
  if (allowTools) {
    for (const call of choice.message.tool_calls ?? []) {
      const name = call.function?.name;
      if (!TOOL_NAMES.has(name)) continue; // herramienta inventada: se ignora
      let input;
      try {
        input = JSON.parse(call.function.arguments || '{}');
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
      } catch {
        input = { error_de_formato: 'Los argumentos no eran JSON válido' }; // Vozzz lo rechazará y la IA lo verá
      }
      const block = { type: 'tool_use', id: String(call.id || `call_${randomUUID()}`).slice(0, 128), name, input };
      if (call.extra_content) block.extra_content = call.extra_content;
      content.push(block);
    }
  }
  if (!content.length) content.push({ type: 'text', text: 'No he sabido qué responder. ¿Me lo puedes decir de otra forma?' });
  return { content, stopReason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' };
}

function providerFailure(provider, status) {
  const name = provider === 'gemini' ? 'Gemini' : 'Ollama';
  if (status === 401 || status === 403) return new ProviderError(502, `${name} no ha aceptado la clave. Revisa GEMINI_API_KEY en .env.local.`);
  if (status === 404) {
    return new ProviderError(
      502,
      provider === 'ollama'
        ? 'Ese modelo no está descargado en Ollama. Ejecuta «ollama pull» con el nombre de OLLAMA_MODEL.'
        : 'El modelo de Gemini no existe o no está disponible. Cambia GEMINI_MODEL en .env.local (por ejemplo gemini-3.5-flash-lite o gemini-3.8-flash).',
    );
  }
  if (status === 429) {
    return new ProviderError(
      429,
      provider === 'gemini'
        ? 'Has llegado al límite gratuito de Gemini. Espera un minuto (o hasta mañana si es el límite diario) o usa un modelo «flash-lite», que permite más mensajes.'
        : 'Ollama está ocupado. Espera un momento.',
    );
  }
  if (status === 400) return new ProviderError(502, `${name} no ha aceptado la conversación. Pulsa «Nuevo chat» y vuelve a intentarlo.`);
  if (status >= 500) return new ProviderError(502, `${name} no está disponible ahora. Vuelve a intentarlo en unos instantes.`);
  return new ProviderError(502, `${name} no ha podido procesar la conversación.`);
}

/**
 * Crea el cliente de un proveedor compatible con OpenAI.
 * { provider: 'gemini' | 'ollama', apiKey, model, baseUrl, fetchImpl }
 */
export function createOpenAIProvider({ provider, apiKey = '', model, baseUrl, fetchImpl = fetch }) {
  const base = (baseUrl || (provider === 'gemini' ? GEMINI_URL : OLLAMA_URL)).replace(/\/+$/, '');
  const chosen = model || (provider === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OLLAMA_MODEL);
  // Un modelo local en el procesador puede tardar en contestar
  const timeoutMs = provider === 'ollama' ? 300_000 : 120_000;

  return {
    provider,
    model: chosen,
    async chat({ system, messages, allowTools, signal }) {
      const body = {
        model: chosen,
        messages: toOpenAIMessages(system, messages),
        tools: OPENAI_TOOLS,
        tool_choice: allowTools ? 'auto' : 'none',
        ...(provider === 'ollama' ? { stream: false } : {}),
      };
      const timeout = AbortSignal.timeout(timeoutMs);
      let response;
      try {
        response = await fetchImpl(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify(body),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (timeout.aborted) throw new ProviderError(504, 'La IA está tardando demasiado. Vuelve a intentarlo.');
        throw new ProviderError(
          502,
          provider === 'ollama'
            ? 'No se encuentra Ollama. Ábrelo (o instálalo desde ollama.com) y vuelve a intentarlo.'
            : 'No se ha podido contactar con Gemini. Comprueba tu conexión a internet.',
        );
      }
      if (!response.ok) throw providerFailure(provider, response.status);
      let data;
      try {
        data = await response.json();
      } catch {
        throw new ProviderError(502, 'La IA ha devuelto una respuesta que no se entiende.');
      }
      return { ...fromOpenAIResponse(data, { allowTools }), model: data.model || chosen };
    },
  };
}
