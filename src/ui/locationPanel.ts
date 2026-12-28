// The panel in the top-left corner: where the camera is looking, and a box to
// jump to coordinates pasted from Google Maps. Also keeps the view in the page
// address (#lat,lon,distance,heading,tilt) so a view can be shared or reopened exactly.

import { scene } from '../config/worldConfig';
import { toLatLon, toWorld, type WorldPoint } from '../world/projection';

export interface SavedView {
  target: WorldPoint;
  distanceMetres: number;
  // Same meaning as in Google Street View links: heading is the compass direction
  // the camera faces (0 = north, 90 = east); tilt is 0 looking straight down, 90 level.
  headingDegrees?: number;
  tiltDegrees?: number;
}

const readout = document.querySelector<HTMLDivElement>('#location-readout')!;
const goToForm = document.querySelector<HTMLFormElement>('#go-to-form')!;
const goToInput = document.querySelector<HTMLInputElement>('#go-to-input')!;

/** `loadedShare`: how much of what should be seen is there, 0 to 1. */
export function showLocation(target: WorldPoint, loadedShare: number): void {
  const { lat, lon } = toLatLon(target.x, target.z);
  const line = `Looking at ${lat.toFixed(5)}, ${lon.toFixed(5)}${loadedShare < 1 ? ` · Loading streets, ${Math.floor(loadedShare * 100)}% done` : ''}`;
  // Called every frame, so only touch the page when the line changes.
  if (readout.textContent !== line) readout.textContent = line;
}

/** Accepts "28.4859, 77.3149" as copied from Google Maps, with or without the space. */
function parseCoordinates(text: string): WorldPoint | null {
  const match = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  return toWorld(Number(match[1]), Number(match[2]));
}

export function onGoToCoordinates(jumpTo: (target: WorldPoint) => void): void {
  goToForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const target = parseCoordinates(goToInput.value);
    goToInput.classList.toggle('is-invalid', target === null);
    if (target) jumpTo(target);
  });
}

export function readViewFromAddress(): SavedView | null {
  const [lat, lon, distance, heading, tilt] = window.location.hash.slice(1).split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    target: toWorld(lat, lon),
    distanceMetres: Number.isFinite(distance) ? distance : scene.camera.startDistanceMetres,
    headingDegrees: Number.isFinite(heading) ? heading : undefined,
    tiltDegrees: Number.isFinite(tilt) ? tilt : undefined,
  };
}

export function writeViewToAddress(view: SavedView): void {
  const { lat, lon } = toLatLon(view.target.x, view.target.z);
  const parts = [lat.toFixed(6), lon.toFixed(6), Math.round(view.distanceMetres)];
  if (view.headingDegrees !== undefined && view.tiltDegrees !== undefined) parts.push(Math.round(view.headingDegrees), Math.round(view.tiltDegrees));
  // replaceState, not a normal hash change, so moving the camera doesn't fill the back button history.
  history.replaceState(null, '', `#${parts.join(',')}`);
}
