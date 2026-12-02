// Ventana «Abrir proyecto»: lista de proyectos guardados en este navegador.

import { useEffect, useState } from 'react';
import { storageEstimate } from '../../storage/projects.js';
import { formatTime } from '../../utils/time.js';
import Modal from '../controls/Modal.jsx';
import Icon from '../controls/Icon.jsx';

function when(ts) {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return 'hace un momento';
  if (diff < 3600) return `hace ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `hace ${Math.round(diff / 3600)} h`;
  return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
}
const mb = (bytes) => `${(bytes / 1e6).toFixed(bytes > 1e8 ? 0 : 1)} MB`;

export default function ProjectsDialog({ persistence, onClose, busy }) {
  const { meta, list, open, newProject, remove } = persistence;
  const [projects, setProjects] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [usage, setUsage] = useState(null);
  const [working, setWorking] = useState(false);

  const refresh = () => {
    list()
      .then(setProjects)
      .catch(() => setProjects([]));
    storageEstimate().then(setUsage);
  };
  useEffect(refresh, [list]);

  const doOpen = async (id) => {
    setWorking(true);
    const ok = await open(id);
    setWorking(false);
    if (ok) onClose();
  };
  const doNew = async () => {
    setWorking(true);
    await newProject();
    setWorking(false);
    onClose();
  };
  const doDelete = async (id) => {
    if (confirming !== id) {
      setConfirming(id);
      return;
    }
    setConfirming(null);
    await remove(id);
    refresh();
  };

  return (
    <Modal title="Tus proyectos" onClose={working ? () => {} : onClose}>
      <p className="muted">
        Se guardan solos en este navegador, en tu ordenador. No se suben a ningún sitio: si borras los datos del
        navegador, se pierden (exporta a WAV lo importante).
      </p>
      <div className="projects-list">
        {projects === null && <div className="projects-empty">Cargando…</div>}
        {projects?.length === 0 && <div className="projects-empty">Todavía no hay proyectos guardados.</div>}
        {projects?.map((p) => {
          const current = p.id === meta?.id;
          return (
            <div key={p.id} className={`project-row ${current ? 'current' : ''}`}>
              <button className="project-open" disabled={busy || working || current} onClick={() => doOpen(p.id)}>
                <span className="project-name">
                  {p.name}
                  {current && <em>abierto</em>}
                </span>
                <span className="project-meta">
                  {when(p.updatedAt)} · {p.trackCount} {p.trackCount === 1 ? 'pista' : 'pistas'} · {formatTime(p.duration, 0)}
                </span>
              </button>
              <button
                className={`project-delete ${confirming === p.id ? 'confirm' : ''}`}
                disabled={busy || working}
                onClick={() => doDelete(p.id)}
                onBlur={() => setConfirming((c) => (c === p.id ? null : c))}
                title="Borrar el proyecto y su audio"
              >
                {confirming === p.id ? '¿Borrar?' : <Icon name="trash" size={15} />}
              </button>
            </div>
          );
        })}
      </div>
      <div className="projects-footer">
        <span className="muted">{usage ? `Espacio usado: ${mb(usage.used)}` : ''}</span>
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={working}>
            Cerrar
          </button>
          <button className="btn primary" onClick={doNew} disabled={busy || working}>
            <Icon name="plus" size={16} /> Nuevo proyecto
          </button>
        </div>
      </div>
    </Modal>
  );
}
