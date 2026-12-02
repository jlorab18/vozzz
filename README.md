# Vozzz

Estudio de audio local con React, Vite y Web Audio. Importa bases, graba voces, edita clips, aplica efectos y exporta WAV.

## Arrancar

Requiere Node.js 22 o posterior.

```powershell
npm install
npm run dev
```

## Efectos creativos

La pestaña **Creativos** del panel de efectos reúne:

- **Eco**: centro o **ping-pong** (de lado a lado), filtros de graves y agudos en cada repetición y **Apartar**, que baja el eco mientras cantas para que salga en los huecos.
- **Chorus**: voz más ancha y brillante.
- **Distorsión**: voz rota para ad-libs (más fuerte que la saturación).
- **Radio**: voz de teléfono o walkie-talkie.

En la base, **Hueco** (pestaña Volumen o Máster → Mezcla) la baja unos dB solo mientras suenan las voces. Presets nuevos: *Dancehall ad-lib*, *Intro radio* y *R&B sedoso*.

## Máster

La pestaña **Máster** del panel de efectos controla el bus final, que es lo que suena y lo que se exporta:

- **Mezcla**: volumen de cada pista y su envío **Sala** a la reverb compartida.
- **Sala compartida**: una reverb para toda la canción.
- **Pegamento**: compresor suave de la mezcla (apagado por defecto).
- **Limitador**: techo en dBFS que nada supera y **Empuje** para ganar volumen. Usa 5 ms de anticipación; el cursor, el metrónomo y la grabación lo compensan.
- **Volumen final**: LUFS en directo (3 s y canción entera), pico, salida e **Igualar**, que calcula el empuje necesario para llegar a -14, -11 o -9 LUFS.

La exportación de la mezcla usa el mismo máster y muestra los LUFS del archivo. Las pistas sueltas se exportan sin máster.

## Conectar el productor IA gratis (Gemini u Ollama)

- **Gemini (Google, plan gratuito):** crea una clave en [Google AI Studio](https://aistudio.google.com/apikey) y ponla en `.env.local` como `GEMINI_API_KEY=`. Modelo por defecto `gemini-3.5-flash-lite`, rápido y con más mensajes gratis (cámbialo con `GEMINI_MODEL`, por ejemplo a `gemini-3.8-flash`, más listo pero con menos mensajes al día). En el plan gratuito, Google puede usar lo que se envía (mensajes, estado de la sesión y medidas numéricas, nunca audio) para mejorar sus modelos.
- **Ollama (en tu ordenador, sin internet):** instala [Ollama](https://ollama.com), ejecuta `ollama pull qwen3:8b` y pon `OLLAMA_MODEL=qwen3:8b`. Sin tarjeta gráfica dedicada va lento y acierta menos con las herramientas.
- Si hay varias opciones configuradas, se usa Claude, luego Gemini y luego Ollama; `AI_PROVIDER=gemini|ollama|anthropic` lo fuerza.

El adaptador está en `server/openaiProvider.js`: traduce la conversación al formato compatible con OpenAI y conserva las firmas de las llamadas a herramientas que exige Gemini.

## Conectar el asistente con Claude

1. Crea una clave de API en [Anthropic](https://platform.claude.com/settings/keys).
2. Copia `.env.example` como `.env.local` en la raíz del proyecto.
3. Rellena `ANTHROPIC_API_KEY` en ese archivo y guarda. No añadas el prefijo `VITE_`.
4. Reinicia `npm run dev`. Abre el panel **Asistente IA** y pulsa **Comprobar conexión**.

```dotenv
ANTHROPIC_API_KEY=tu_clave_de_api
ANTHROPIC_MODEL=claude-sonnet-4-6
```

La clave se usa únicamente en el servidor. `.env.local` está excluido del control de versiones. Las claves de API se gestionan en la plataforma de Anthropic; los errores de autenticación, modelo y límites de uso aparecen en el chat.

El asistente recibe la conversación y un resumen de las pistas: nombre, selección, duración, tempo y ajustes. No se envían los archivos de audio, las tomas ni sus buffers. Por tanto, Claude puede orientar y ajustar controles, pero no escuchar la mezcla ni medir su sonido.

Puedes pedir, por ejemplo:

- «Baja la voz principal 3 dB».
- «Aplica R&B cálido a la pista seleccionada».
- «Activa la reverb de mi voz y déjala al 15 %».
- «¿Cómo ajusto el compresor para una voz suave?».

Puede ajustar EQ, compresión, reverb, delay, AutoTune, volumen y panorama, además de aplicar los presets disponibles. La tonalidad de AutoTune debe indicarla el usuario. Cada llamada de ajustes es un paso de deshacer con **Ctrl+Z**. Las modificaciones se bloquean mientras se graba. El chat se conserva al ocultar el panel durante la sesión y se reinicia al recargar o pulsar «Nuevo chat».

## Compilación y servidor local

```powershell
npm run build
npm start
```

`npm start` sirve `dist` y la API del asistente en `http://127.0.0.1:5173`. Puedes cambiar el puerto con `PORT` en `.env.local`. `npm run preview` también incluye la API. Servir únicamente los archivos de `dist` con un alojamiento estático no ejecuta el asistente: necesita el servidor.

Esta integración está preparada para uso local: el servidor escucha en `127.0.0.1` y la API acepta solicitudes del mismo origen local.

## Verificación

```powershell
npm test
npm run build
```

Las pruebas usan respuestas simuladas de Anthropic y verifican el ciclo de herramientas, validación de parámetros, deshacer, cancelación y tratamiento de errores. No consumen crédito de API. La conexión real se comprueba al enviar el primer mensaje con una clave válida.

La integración sigue la [Messages API](https://platform.claude.com/docs/en/api/messages/create) y el [protocolo de herramientas de Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools).
