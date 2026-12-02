// Iconos SVG en línea (sin dependencias).

const FILLED = new Set(['play', 'pause', 'stop', 'record']);

const PATHS = {
  wave: <path d="M2 12h3m2-5v10m3-14v22m4-18v12m3-9v6m3-4h2" />,
  folder: <path d="M3 7V5h6l2 2h10v13H3z" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 4 4L19 6" />,
  arrowRight: <path d="M4 12h15m-6-6 6 6-6 6" />,
  sparkles: <><path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z" /><path d="M20 2v4m-2-2h4" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 5 .4c0 1.6-2.5 1.7-2.5 3.6M12 17h.01" /></>,
  settings: <><path d="m9 3-1 3-3 1-2 4 2 2v4l4 3 3-1 3 1 4-3v-4l2-2-2-4-3-1-1-3z" /><circle cx="12" cy="12" r="3" /></>,
  play: <path d="M7 4.5v15l12.5-7.5z" />,
  pause: (
    <>
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  record: <circle cx="12" cy="12" r="7" />,
  toStart: <path d="M6 5v14M19 5l-9 7 9 7z" />,
  headphones: (
    <>
      <path d="M4 16v-4a8 8 0 0 1 16 0v4" />
      <rect x="3" y="14" width="4" height="6" rx="1.5" />
      <rect x="17" y="14" width="4" height="6" rx="1.5" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  upload: <path d="M12 16V5M7 10l5-5 5 5M5 20h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  undo: (
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>
  ),
  redo: (
    <>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" />
    </>
  ),
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.1 8.1L20 20M8.1 15.9L20 4" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </>
  ),
  metronome: (
    <>
      <path d="M9 3h6l4 18H5z" />
      <path d="M12 16l5-9" />
      <path d="M8 16h8" />
    </>
  ),
  autotune: (
    <>
      <path d="M3 17c2 0 2-4 4-4s2 4 4 4" opacity="0.45" />
      <path d="M11 9h4v4h4V9" />
      <path d="M3 9h4" />
    </>
  ),
  magnet: <path d="M6 4v8a6 6 0 0 0 12 0V4M6 8h4M14 8h4M10 4v8a2 2 0 0 0 4 0V4" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  preset: (
    <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6l-5.4 2.9 1.2-6-4.5-4.2 6.1-.7z" />
  ),
  compressor: (
    <>
      <path d="M4 6h16M4 18h16" />
      <path d="M4 12h3l2-3 3 6 3-6 2 3h3" />
    </>
  ),
  eq: (
    <>
      <path d="M6 4v16M12 4v16M18 4v16" />
      <circle cx="6" cy="14" r="2.2" fill="var(--panel-3)" />
      <circle cx="12" cy="8" r="2.2" fill="var(--panel-3)" />
      <circle cx="18" cy="16" r="2.2" fill="var(--panel-3)" />
    </>
  ),
  fx: (
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
  ),
  reverb: (
    <>
      <circle cx="6" cy="12" r="2" />
      <path d="M10 8a5.5 5.5 0 0 1 0 8M13.5 5a10 10 0 0 1 0 14M17 2.5a14 14 0 0 1 0 19" />
    </>
  ),
  volume: (
    <>
      <path d="M4 10v4h4l5 4V6L8 10z" />
      <path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" />
    </>
  ),
  loop: (
    <>
      <path d="M17 2l3 3-3 3" />
      <path d="M4 11V9a4 4 0 0 1 4-4h12" />
      <path d="M7 22l-3-3 3-3" />
      <path d="M20 13v2a4 4 0 0 1-4 4H4" />
    </>
  ),
  punch: (
    <>
      <path d="M4 5v14M20 5v14" />
      <circle cx="12" cy="12" r="3.5" />
    </>
  ),
  takes: (
    <>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <rect x="3" y="10" width="18" height="4" rx="1" />
      <rect x="3" y="16" width="18" height="4" rx="1" />
    </>
  ),
  // Cadena vocal pro
  gate: (
    <>
      <path d="M3 17h4V7h10v10h4" />
      <path d="M10 12h4" opacity="0.5" />
    </>
  ),
  deesser: (
    <>
      <path d="M15 6.5c-1-1.2-2.4-1.8-4-1.6-2 .3-3 1.7-2.6 3.2.5 2 6.2 2 6.6 5 .3 2.1-1.4 3.6-3.8 3.7-1.7 0-3.1-.6-4-1.8" />
      <path d="M19 4 5 20" opacity="0.6" />
    </>
  ),
  saturation: (
    <>
      <path d="M3 18c4 0 4-12 9-12s5 12 9 12" />
      <path d="M3 12h18" opacity="0.35" />
    </>
  ),
  harmony: (
    <>
      <circle cx="7" cy="17" r="2.5" />
      <circle cx="17" cy="14" r="2.5" />
      <path d="M9.5 17V6l10-2v10" />
    </>
  ),
  doubler: (
    <>
      <circle cx="9" cy="12" r="5" />
      <circle cx="15" cy="12" r="5" opacity="0.6" />
    </>
  ),
  // Faders de mesa de mezclas
  master: <path d="M6 4v16M12 4v16M18 4v16M4 14h4M10 8h4M16 12h4" />,
  // Techo del limitador
  limiter: <path d="M3 6h18M5 18c2-8 3-8 5-2s3 6 4-2 3-8 5 0" />,
  glue: <path d="M4 12c3-6 5-6 8 0s5 6 8 0M4 18h16" />,
  room: <><path d="M3 20V9l9-5 9 5v11z" /><path d="M8 20v-6h8v6" /></>,
  loudness: <path d="M4 20V14M9 20V9M14 20V4M19 20v-8" />,
  chorus: <path d="M3 10c3-4 6-4 9 0s6 4 9 0M3 15c3-4 6-4 9 0s6 4 9 0" />,
  distortion: <path d="M3 12h3l2-6 3 12 2-9 2 6 2-3h4" />,
  radio: <><rect x="3" y="8" width="18" height="12" rx="2" /><path d="m7 8 9-5" /><circle cx="15" cy="14" r="3" /><path d="M6 12h3M6 16h3" /></>,
  creative: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
};

export default function Icon({ name, size = 20 }) {
  const filled = FILLED.has(name);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
