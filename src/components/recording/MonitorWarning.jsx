// Pregunta (una sola vez) si quieres oírte mientras cantas, avisando de los auriculares.

import Modal from '../controls/Modal.jsx';

export default function MonitorWarning({ forRecording, onChoose, onCancel }) {
  return (
    <Modal title="¿Quieres oírte mientras cantas?" onClose={onCancel}>
      <p>
        Para oírte hay que usar <b>auriculares con cable</b>. Con altavoces el micro recoge tu propia
        voz y se acopla (pitido), y además la base se cuela en la toma.
      </p>
      <p>
        Evita los auriculares <b>Bluetooth</b>: añaden 150–300 ms de retardo y te oirás con eco.
      </p>
      <p className="muted">
        Puedes cambiarlo cuando quieras con el botón «Oírme» de abajo a la izquierda, y ajustar su
        volumen en el panel del micro.
      </p>
      <div className="modal-actions">
        <button className="btn" onClick={onCancel}>
          Cancelar
        </button>
        <button className="btn" onClick={() => onChoose(false)}>
          {forRecording ? 'Grabar sin oírme' : 'No, sin monitor'}
        </button>
        <button className="btn primary" onClick={() => onChoose(true)}>
          {forRecording ? 'Llevo auriculares: oírme y grabar' : 'Llevo auriculares: oírme'}
        </button>
      </div>
    </Modal>
  );
}
