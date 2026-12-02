import Modal from '../controls/Modal.jsx';

export default function KeyboardHelp({ onClose }) {
  return <Modal title="A tu ritmo. Con tus atajos." onClose={onClose}>
    <p className="help-intro">Menos clics, más música.</p>
    <div className="shortcut-list">{[['Espacio', 'Reproducir / parar'], ['R', 'Grabar / finalizar toma'], ['Inicio', 'Volver al principio'], ['S', 'Cortar en el cursor'], ['Supr', 'Eliminar clip'], ['Ctrl + D', 'Duplicar clip'], ['Ctrl + Z', 'Deshacer'], ['Ctrl + Y', 'Rehacer'], ['Ctrl + E', 'Exportar WAV'], ['Ctrl + S', 'Guardar ahora'], ['Ctrl + O', 'Abrir proyecto'],['K', 'Activar metrónomo'], ['E', 'Mostrar / ocultar efectos'], ['L', 'Bucle'], ['P', 'Punch-in'],['Ctrl + rueda', 'Acercar / alejar'], ['Alt + arrastrar', 'Mover sin rejilla']].map(([key, action]) => <div key={key}><span>{action}</span><kbd>{key}</kbd></div>)}</div>
    <div className="modal-actions"><button className="btn primary" onClick={onClose}>A crear</button></div>
  </Modal>;
}
