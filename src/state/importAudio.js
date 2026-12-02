// Importa archivos de audio como pistas de base (un clip que empieza en 0).

import { engine } from '../audio/AudioEngine.js';
import { isAudioFile } from '../audio/decode.js';
import { addTrack, selectTrack } from './actions.js';
import { makeTrack } from './tracks.js';
import { makeClip } from './clips.js';
import { BASE_COLOR } from '../utils/colors.js';
import { newId } from '../utils/id.js';
import { formatTime } from '../utils/time.js';

export async function importAudioFiles(files, { dispatch, notify }) {
  for (const file of files) {
    if (!isAudioFile(file)) {
      notify(`"${file.name}" no parece un archivo de audio.`, 'error');
      continue;
    }
    const name = file.name.replace(/\.[^.]+$/, '');
    const src = newId();
    notify(`Cargando "${file.name}"…`);
    try {
      const buffer = await engine.importFile(file, src);
      const track = makeTrack({
        name,
        kind: 'base',
        color: BASE_COLOR,
        clips: [makeClip({ src, start: 0, in: 0, len: buffer.duration })],
      });
      dispatch(addTrack(track));
      dispatch(selectTrack(track.id));
      notify(`Base cargada: ${name} (${formatTime(buffer.duration, 0)})`, 'ok');
    } catch (err) {
      console.error(err);
      notify(`No se pudo leer "${file.name}". Prueba con WAV o MP3.`, 'error');
    }
  }
}
