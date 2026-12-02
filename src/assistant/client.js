// Bucle del productor IA en el navegador.
//
// La conversación (`messages`) solo crece: cada respuesta de Claude se guarda
// tal cual llega (incluidos sus bloques de razonamiento, que deben volver sin
// tocar en los siguientes mensajes) y nunca se edita lo ya enviado. El estado
// de la sesión viaja en cada turno nuevo, no en el mensaje de sistema.

async function jsonResponse(response) {
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('El servidor del asistente no está disponible. Arranca Vozzz con npm run dev o npm start.');
  }
  if (!response.ok) throw new Error(body.error || 'No se ha podido completar el mensaje.');
  return body;
}

export async function assistantStatus(signal) {
  return jsonResponse(await fetch('/api/assistant/status', { signal }));
}

export async function requestAssistant({ messages, allowTools, signal }) {
  return jsonResponse(
    await fetch('/api/assistant/chat', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, allowTools }),
    }),
  );
}

// Tipos de bloque que Claude puede devolver y que se guardan en la conversación
const ASSISTANT_BLOCKS = new Set(['text', 'tool_use', 'thinking', 'redacted_thinking', 'fallback']);
const MODEL_INTERNAL = new Set(['thinking', 'redacted_thinking', 'tool_use']);

// Si hubo cambio de modelo a mitad de respuesta, lo anterior al último bloque
// «fallback» (razonamiento y llamadas a herramientas) no se devuelve.
export function echoableContent(content) {
  const last = content.map((b) => b.type).lastIndexOf('fallback');
  if (last < 0) return content;
  return content.filter((b, i) => i >= last || !MODEL_INTERNAL.has(b.type));
}

function validateResponse(response) {
  if (!Array.isArray(response.content) || !response.content.length) throw new Error('La IA ha devuelto una respuesta vacía.');
  for (const block of response.content) {
    if (!block || !ASSISTANT_BLOCKS.has(block.type)) throw new Error('La IA ha devuelto un tipo de mensaje no admitido.');
    if (block.type === 'text' && typeof block.text !== 'string') throw new Error('La IA ha devuelto un mensaje no válido.');
    if (block.type === 'tool_use' && (typeof block.id !== 'string' || !block.id || typeof block.name !== 'string')) {
      throw new Error('La IA ha devuelto una herramienta no válida.');
    }
  }
}

/**
 * Un turno del agente: pide respuesta, ejecuta las herramientas que pida y
 * repite hasta que conteste sin herramientas.
 *
 * tools: { [nombre]: async (input) => resultado }   (lanzan Error si no se puede)
 * getContext(): bloque de texto con el estado actual de la sesión
 * onText(texto), onNote(nota de progreso), onApplied(nombre, resultado)
 */
export async function runAssistantTurn({
  messages,
  tools,
  getContext,
  onText,
  onNote = () => {},
  onApplied = () => {},
  signal,
  request = requestAssistant,
  toolResults = new Map(),
  maxRounds = 8,
}) {
  for (let round = 0; round < maxRounds; round++) {
    signal?.throwIfAborted();
    const allowTools = round < maxRounds - 1;
    const response = await request({ messages, allowTools, signal });
    signal?.throwIfAborted();
    validateResponse(response);
    messages.push({ role: 'assistant', content: echoableContent(response.content) });

    // Notas de progreso entre herramientas (bloques de razonamiento con texto)
    for (const block of response.content) {
      if (block.type === 'thinking' && block.thinking?.trim()) onNote(block.thinking.trim());
    }
    const answer = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n\n')
      .trim();
    if (answer) onText(answer);
    if (response.stopReason === 'refusal') {
      throw new Error('La IA no ha podido ayudar con esa petición. Prueba a pedirlo de otra forma.');
    }

    const calls = response.content.filter((b) => b.type === 'tool_use');
    if (!calls.length) return response;

    const results = [];
    for (const call of calls) {
      if (toolResults.has(call.id)) {
        results.push(toolResults.get(call.id));
        continue;
      }
      let result;
      try {
        if (!allowTools) throw new Error('Se ha alcanzado el máximo de pasos de este mensaje.');
        const run = tools[call.name];
        if (!run) throw new Error('Esta herramienta no está disponible en Vozzz.');
        const output = await run(call.input ?? {});
        signal?.throwIfAborted();
        result = { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify({ ok: true, ...output }) };
        onApplied(call.name, output);
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        result = { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify({ ok: false, error: error.message }), is_error: true };
      }
      toolResults.set(call.id, result);
      results.push(result);
    }
    // Resultados + estado actualizado, todo en el mismo mensaje (los resultados primero)
    messages.push({ role: 'user', content: [...results, getContext()] });
  }
  throw new Error('El productor ha llegado al máximo de pasos. Puedes seguir con otro mensaje.');
}
