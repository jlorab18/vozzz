import { trackEnd } from './clips.js';

export function projectDuration(tracks) {
  return tracks.reduce((max, t) => Math.max(max, trackEnd(t)), 0);
}

export function selectedTrack(state) {
  return state.tracks.find((t) => t.id === state.selectedTrackId) ?? null;
}
