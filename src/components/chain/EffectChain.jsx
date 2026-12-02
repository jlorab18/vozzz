import { useState } from 'react';
import { useProject } from '../../state/projectStore.jsx';
import { selectedTrack } from '../../state/selectors.js';
import { applyPreset, setChainBypass } from '../../state/actions.js';
import { PRESETS } from '../../audio/effects/presets.js';
import Icon from '../controls/Icon.jsx';
import EffectRack, { CREATIVE_CARDS, VOCAL_CARDS } from './EffectRack.jsx';
import { DeesserPanel, DoublerPanel, GatePanel, HarmonyPanel, SaturationPanel } from './blocks/VocalProPanels.jsx';
import { ChorusPanel, DistortionPanel, RadioPanel } from './blocks/CreativePanels.jsx';
import PresetPanel from './blocks/PresetPanel.jsx';
import CompressorPanel from './blocks/CompressorPanel.jsx';
import AutotunePanel from './blocks/AutotunePanel.jsx';
import EqPanel from './blocks/EqPanel.jsx';
import FxPanel from './blocks/FxPanel.jsx';
import ReverbPanel from './blocks/ReverbPanel.jsx';
import VolumePanel from './blocks/VolumePanel.jsx';
import MasterPanel from './MasterPanel.jsx';
import AutoMixPanel from '../lab/AutoMixPanel.jsx';
import PitchPanel from '../lab/PitchPanel.jsx';
import ReferencePanel from '../lab/ReferencePanel.jsx';

const PANELS = { preset: PresetPanel, autotune: AutotunePanel, compressor: CompressorPanel, eq: EqPanel, fx: FxPanel, reverb: ReverbPanel, volume: VolumePanel, gate: GatePanel, deesser: DeesserPanel, saturation: SaturationPanel, harmony: HarmonyPanel, doubler: DoublerPanel, chorus: ChorusPanel, distortion: DistortionPanel, radio: RadioPanel };
const TABS = [['overview', 'Efectos', 'eq'], ['automix', 'Mezcla auto', 'sparkles'], ['vocal', 'Voz pro', 'harmony'], ['creative', 'Creativos', 'creative'], ['autotune', 'AutoTune', 'autotune'], ['pitch', 'Afinación', 'wave'], ['fx', 'Eco', 'fx'], ['volume', 'Volumen', 'volume'], ['preset', 'Presets', 'preset'], ['master', 'Máster', 'master'], ['reference', 'Referencia', 'loudness']];
// Pestañas «de estudio» que no son la cadena de una pista
const LAB = { automix: AutoMixPanel, pitch: PitchPanel };
// Paneles de detalle que se abren desde cada pestaña de tarjetas
const OVERVIEW_BLOCKS = ['eq', 'compressor', 'reverb'];
const VOCAL_BLOCKS = ['gate', 'deesser', 'saturation', 'harmony', 'doubler'];
const CREATIVE_BLOCKS = ['chorus', 'distortion', 'radio'];
const tabOf = (id) => (OVERVIEW_BLOCKS.includes(id) ? 'overview' : VOCAL_BLOCKS.includes(id) ? 'vocal' : CREATIVE_BLOCKS.includes(id) ? 'creative' : id);
// A dónde vuelve el botón «atrás» de cada panel de detalle
const backOf = (id) => (VOCAL_BLOCKS.includes(id) ? ['vocal', 'Voz pro'] : CREATIVE_BLOCKS.includes(id) ? ['creative', 'Creativos'] : ['overview', 'Todos los efectos']);

export default function EffectChain({ notify, view, onView, busy }) {
  const { state, dispatch } = useProject();
  const track = selectedTrack(state);
  const [open, setOpen] = useState('overview');
  const current = view === 'presets' ? 'preset' : view === 'master' ? 'master' : open;
  const Panel = PANELS[current];
  const isMaster = current === 'master' || current === 'reference';
  const Lab = LAB[current];
  const choose = (id) => { setOpen(id); onView?.(id === 'preset' ? 'presets' : id === 'master' ? 'master' : 'effects'); };
  return (
    <div className="chain studio-chain">
      <div className="rack-toolbar">
        <div className="rack-tabs" role="tablist" aria-label="Panel de efectos">
          {TABS.map(([id, title, icon]) => <button key={id} id={`effect-tab-${id}`} role="tab" aria-controls="effect-tabpanel" aria-selected={tabOf(current) === id} className={tabOf(current) === id ? 'active' : ''} onClick={() => choose(id)}><Icon name={icon} size={17} /><span>{title}</span></button>)}
        </div>
        {!isMaster && <>
        <div className="rack-presets"><label htmlFor="rack-preset">Preset:</label><select id="rack-preset" value={track?.effects.preset ?? ''} disabled={!track} onChange={(e) => dispatch(applyPreset(track.id, e.target.value))}><option value="" disabled>Selecciona un preset</option>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <button className={`icon-btn rack-bypass ${track && !track.effects.chainBypass ? 'active' : ''}`} disabled={!track} onClick={() => dispatch(setChainBypass(track.id, !track.effects.chainBypass))} title="Activar / desactivar la cadena" aria-label="Activar o desactivar toda la cadena" aria-pressed={!!track && !track.effects.chainBypass}><Icon name="volume" size={18} /></button>
        </>}
      </div>
      {isMaster
        ? <div className="rack-track-line"><span>{current === 'reference' ? 'REFERENCE STUDIO · TU MEZCLA FRENTE A UNA CANCIÓN' : 'MÁSTER · TODA LA CANCIÓN'}</span><span>{current === 'reference' ? 'Compara con lo que suena en las plataformas' : 'Lo que suena aquí es lo que se exporta'}</span></div>
        : <div className="rack-track-line"><span>{track ? <><i style={{ background: track.color }} />{track.name}</> : 'TU CADENA DE EFECTOS'}</span><span>{track?.effects.chainBypass ? 'Cadena en bypass' : track?.effects.presetDirty ? 'Preset personalizado' : 'Tu sonido, a tu manera'}</span></div>}
      <div id="effect-tabpanel" role="tabpanel" aria-labelledby={`effect-tab-${tabOf(current)}`}>
        {current === 'reference' ? <ReferencePanel notify={notify} busy={busy} /> : isMaster ? <MasterPanel notify={notify} busy={busy} /> : Lab ? <Lab key={track?.id ?? 'none'} track={track} notify={notify} busy={busy} /> : current === 'overview' ? <EffectRack track={track} onOpen={choose} /> : current === 'vocal' ? <EffectRack track={track} onOpen={choose} cards={VOCAL_CARDS} /> : current === 'creative' ? <EffectRack track={track} onOpen={choose} cards={CREATIVE_CARDS} /> : track && Panel ? <div className="rack-detail"><button className="rack-back" onClick={() => choose(backOf(current)[0])}><Icon name="arrowRight" size={14} />{backOf(current)[1]}</button><Panel key={`${track.id}-${current}`} track={track} notify={notify} /></div> : <div className="rack-no-track"><Icon name="eq" size={30} /><b>Un sonido que sea tuyo.</b><p>Añade o selecciona una pista para explorar sus efectos y presets.</p><button className="btn" onClick={() => choose('overview')}>Ver efectos</button></div>}
      </div>
    </div>
  );
}
