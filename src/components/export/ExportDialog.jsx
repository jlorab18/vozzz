// Diálogo «Exportar»: mezcla completa o una pista suelta, a WAV.

import { useMemo, useState } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { downloadBlob, planExport, renderExport, safeFilename } from '../../audio/export/renderOffline.js';
import { encodeWav, wavSize } from '../../audio/export/wav.js';
import { formatTime } from '../../utils/time.js';
import { trackHasAudio } from '../../state/clips.js';
import Modal from '../controls/Modal.jsx';

const STORAGE_KEY = 'vozzz.export.v1';
const DEFAULTS = { what: 'mix', bitDepth: 24, sampleRate: 44100, normalize: false, withEffects: true, fromZero: true, withMaster: true };

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

const NORMALIZE_TARGET = Math.pow(10, -1 / 20); // -1 dBFS
const toDb = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
const fmtPeak = (g) => {
  const db = toDb(g);
  return Number.isFinite(db) ? `${db > 0 ? '+' : ''}${db.toFixed(1)} dB` : '-∞ dB';
};
const fmtSize = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`);

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

function Segmented({ value, options, onChange, disabled }) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          disabled={disabled || o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const fmtLufs = (v) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : '— LUFS');

export default function ExportDialog({ tracks, selectedTrack, master, onClose, notify }) {
  const [s, setS] = useState(loadSettings);
  const [progress, setProgress] = useState(null); // null = sin exportar; 0..1 = renderizando
  const busy = progress !== null;

  const trackOk = !!selectedTrack && trackHasAudio(selectedTrack);
  const what = s.what === 'track' && trackOk ? 'track' : 'mix';

  const set = (patch) =>
    setS((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* sin almacenamiento: no pasa nada */
      }
      return next;
    });

  const opts = {
    getBuffer: (id) => engine.buffers.get(id) ?? null,
    trackId: what === 'track' ? selectedTrack.id : null,
    withEffects: what === 'mix' || s.withEffects,
    fromZero: what === 'mix' || s.fromZero,
    withMaster: what === 'mix' && s.withMaster,
    master,
  };

  const plan = useMemo(
    () => planExport(tracks, opts),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracks, what, selectedTrack?.id, opts.withEffects, opts.fromZero, opts.withMaster, master],
  );

  const excluded = useMemo(() => {
    if (what !== 'mix' || !plan) return [];
    const inMix = new Set(plan.list.map((t) => t.id));
    return tracks.filter((t) => trackHasAudio(t) && !inMix.has(t.id));
  }, [tracks, plan, what]);

  const estDuration = plan ? plan.body + plan.tail : 0;
  const estSize = wavSize(Math.round(estDuration * s.sampleRate), 2, s.bitDepth);

  const run = async () => {
    if (!plan || busy) return;
    const base =
      what === 'mix'
        ? `Vozzz - Mezcla - ${stamp()}`
        : `Vozzz - ${selectedTrack.name}${opts.withEffects ? '' : ' (seca)'} - ${stamp()}`;
    let filename = `${safeFilename(base)}.wav`;

    // Chrome/Edge: se pregunta dónde guardar ANTES de renderizar, mientras el
    // clic aún cuenta como gesto del usuario. Si no, descarga normal.
    let handle = null;
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: 'Audio WAV', accept: { 'audio/wav': ['.wav'] } }],
        });
        filename = handle.name;
      } catch (err) {
        if (err?.name === 'AbortError') return; // ha cancelado el «Guardar como»
        handle = null;
      }
    }

    setProgress(0);
    try {
      const out = await renderExport(tracks, { ...opts, sampleRate: s.sampleRate, onProgress: setProgress });
      let gain = 1;
      if (s.normalize && out.peak > 0) gain = NORMALIZE_TARGET / out.peak;
      const blob = encodeWav(out.channels, out.sampleRate, { bitDepth: s.bitDepth, gain });

      if (handle) {
        const file = await handle.createWritable();
        await file.write(blob);
        await file.close();
      } else {
        downloadBlob(blob, filename);
      }

      const finalPeak = out.peak * gain;
      const lufs = out.loudness.integrated + toDb(gain);
      if (finalPeak > 1 && s.bitDepth !== 32) {
        notify(
          `Exportado «${filename}», pero satura (pico ${fmtPeak(finalPeak)}). Activa el limitador del máster o baja volúmenes.`,
          'error',
        );
      } else {
        notify(`Exportado «${filename}» · ${formatTime(out.duration)} · ${fmtLufs(lufs)} · pico ${fmtPeak(finalPeak)}`, 'ok');
      }
      onClose();
    } catch (err) {
      console.error(err);
      notify(`No se pudo exportar: ${err.message || err}`, 'error');
      setProgress(null);
    }
  };

  return (
    <Modal title="Exportar a WAV" onClose={busy ? () => {} : onClose}>
      <div className="exp-section">
        <div className="rec-label">Qué exportar</div>
        <Segmented
          value={what}
          disabled={busy}
          onChange={(v) => set({ what: v })}
          options={[
            { value: 'mix', label: 'Mezcla completa' },
            {
              value: 'track',
              label: trackOk ? `Solo «${selectedTrack.name}»` : 'Pista seleccionada',
              disabled: !trackOk,
              title: trackOk ? '' : 'Selecciona una pista con audio en la línea de tiempo',
            },
          ]}
        />
        {what === 'mix' ? (
          <>
            <p className="rec-hint">
              Todas las pistas con sus efectos, volumen y panorama, tal como suenan.
              {excluded.length > 0 && (
                <>
                  {' '}
                  <b>Se quedan fuera</b> (silenciadas o sin solo): {excluded.map((t) => t.name).join(', ')}.
                </>
              )}
            </p>
            <div className="exp-checks">
              <label className="check">
                <input
                  type="checkbox"
                  checked={s.withMaster}
                  disabled={busy}
                  onChange={(e) => set({ withMaster: e.target.checked })}
                />
                Con el máster: sala compartida, pegamento, limitador y volumen final
              </label>
            </div>
          </>
        ) : (
          <div className="exp-checks">
            <label className="check">
              <input
                type="checkbox"
                checked={s.withEffects}
                disabled={busy}
                onChange={(e) => set({ withEffects: e.target.checked })}
              />
              Con efectos y volumen (desmarcado: la toma original, seca). Sin la sala ni el máster
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={s.fromZero}
                disabled={busy}
                onChange={(e) => set({ fromZero: e.target.checked })}
              />
              Empezar en 0:00 (alineada con la base, para mezclar en otro programa)
            </label>
          </div>
        )}
      </div>

      <div className="exp-section">
        <div className="rec-label">Formato</div>
        <Segmented
          value={s.bitDepth}
          disabled={busy}
          onChange={(v) => set({ bitDepth: v })}
          options={[
            { value: 16, label: '16 bits', title: 'Calidad CD. Lo que piden muchas distribuidoras' },
            { value: 24, label: '24 bits', title: 'Recomendado para guardar o seguir mezclando' },
            { value: 32, label: '32 float', title: 'Sin pérdida ni saturación posible. Archivos más grandes' },
          ]}
        />
        <Segmented
          value={s.sampleRate}
          disabled={busy}
          onChange={(v) => set({ sampleRate: v })}
          options={[
            { value: 44100, label: '44,1 kHz' },
            { value: 48000, label: '48 kHz' },
          ]}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={s.normalize}
            disabled={busy}
            onChange={(e) => set({ normalize: e.target.checked })}
          />
          Normalizar: subir o bajar todo para que el pico quede en -1 dB
        </label>
      </div>

      <div className="exp-summary">
        {plan ? (
          <>
            <span>
              Duración <b>{formatTime(estDuration)}</b>
              {plan.tail > 0 && <span className="muted"> (incluye {plan.tail.toFixed(1)} s de cola de efectos)</span>}
            </span>
            <span>
              ≈ <b>{fmtSize(estSize)}</b>
            </span>
          </>
        ) : (
          <span className="rec-error">No hay nada que suene: revisa silencios y solos.</span>
        )}
      </div>

      {busy && (
        <div className="exp-progress" aria-label="Progreso">
          <div className="exp-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          <span>{progress < 1 ? `Renderizando… ${Math.round(progress * 100)} %` : 'Guardando archivo…'}</span>
        </div>
      )}

      <div className="modal-actions">
        <button className="btn" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button className="btn primary" onClick={run} disabled={!plan || busy}>
          {busy ? 'Exportando…' : 'Exportar WAV'}
        </button>
      </div>
    </Modal>
  );
}
