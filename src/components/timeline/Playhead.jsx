// Cursor de reproducción. Se mueve con requestAnimationFrame sin pasar por
// React (sería demasiado caro re-renderizar 60 veces por segundo).

import { useEffect, useRef } from 'react';
import { engine } from '../../audio/AudioEngine.js';
import { HEADER_W } from './constants.js';

export default function Playhead({ zoom, cursor, scrollRef, width }) {
  const lineRef = useRef(null);
  const startMarkRef = useRef(null);
  const live = useRef({ zoom, cursor, width });
  live.current = { zoom, cursor, width };

  useEffect(() => {
    let raf;
    const place = (el, x, w) => {
      el.style.transform = `translateX(${x}px)`;
      el.style.visibility = x < -2 || x > w + 2 ? 'hidden' : 'visible';
    };
    const tick = () => {
      const { zoom: z, cursor: c, width: w } = live.current;
      const scroller = scrollRef.current;
      const playing = engine.isPlaying();
      const pos = playing ? engine.getPosition() : c;
      let sl = scroller ? scroller.scrollLeft : 0;
      let x = pos * z - sl;

      // Seguir el cursor durante la reproducción
      if (playing && scroller && (x > w * 0.92 || x < 0)) {
        scroller.scrollLeft = Math.max(0, pos * z - w * 0.1);
        sl = scroller.scrollLeft;
        x = pos * z - sl;
      }

      if (lineRef.current) place(lineRef.current, x, w);
      if (startMarkRef.current) {
        startMarkRef.current.style.display = playing ? 'block' : 'none';
        if (playing) place(startMarkRef.current, c * z - sl, w);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scrollRef]);

  return (
    <div className="playhead-layer" style={{ left: HEADER_W, width }}>
      <div ref={startMarkRef} className="cursor-mark" />
      <div ref={lineRef} className="playhead" />
    </div>
  );
}
