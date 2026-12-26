// The round mini-map in the corner: roads, buildings and water around the player,
// turned so the camera's direction is up, with the player's arrow in the middle and a dot
// for whoever the current quest needs (kept on the rim when they're out of range).
// The drawing itself is shared with the full 2D map (mapDrawing.ts).

import { character } from '../config/worldConfig';
import type { ChunkData, MapManifest } from '../schema/mapOutputSchemas';
import type { WorldPoint } from '../world/projection';
import { drawPlayerArrow, drawQuestDot, drawStreetsAndBuildings, readMapColours, type MapColours } from './mapDrawing';

export class MiniMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly colours: MapColours;
  private framesUntilRedraw = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly manifest: MapManifest,
  ) {
    this.context = canvas.getContext('2d')!;
    this.colours = readMapColours(canvas);
  }

  draw(player: WorldPoint, playerHeadingDegrees: number, cameraHeadingDegrees: number, chunks: Iterable<ChunkData>, targets: WorldPoint[] = []): void {
    // Redrawing every few frames is plenty for a map this small.
    if (this.framesUntilRedraw-- > 0) return;
    this.framesUntilRedraw = character.miniMap.redrawEveryFrames;

    const { context, canvas, colours } = this;
    const size = canvas.clientWidth;
    const pixelRatio = window.devicePixelRatio;
    // Rounded, as the canvas rounds it: at a pixel ratio like 1.25 the sizes never matched and the canvas was rebuilt on every draw.
    const canvasPixels = Math.round(size * pixelRatio);
    if (canvas.width !== canvasPixels) {
      canvas.width = canvasPixels;
      canvas.height = canvasPixels;
    }
    const range = character.miniMap.rangeMetres;
    const pixelsPerMetre = size / 2 / range;

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, size, size);
    context.save();
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.clip();
    context.fillStyle = colours.ground;
    context.fillRect(0, 0, size, size);

    // From here on, draw in world metres: centred on the player, turned so the camera faces up.
    context.translate(size / 2, size / 2);
    context.rotate((-cameraHeadingDegrees * Math.PI) / 180);
    context.scale(pixelsPerMetre, pixelsPerMetre);
    context.translate(-player.x, -player.z);

    const isNear = (x: number, z: number) => Math.abs(x - player.x) < range * 1.5 && Math.abs(z - player.z) < range * 1.5;
    drawStreetsAndBuildings(context, this.manifest, chunks, colours, isNear);
    context.restore();

    // Quest targets: turned like the map, and pulled in to the rim when further than the map shows.
    const turn = (-cameraHeadingDegrees * Math.PI) / 180;
    const rimPixels = size / 2 - 8;
    for (const target of targets) {
      const east = target.x - player.x;
      const south = target.z - player.z;
      let offsetX = (east * Math.cos(turn) - south * Math.sin(turn)) * pixelsPerMetre;
      let offsetY = (east * Math.sin(turn) + south * Math.cos(turn)) * pixelsPerMetre;
      const distance = Math.hypot(offsetX, offsetY);
      if (distance > rimPixels) {
        offsetX *= rimPixels / distance;
        offsetY *= rimPixels / distance;
      }
      drawQuestDot(context, colours, size / 2 + offsetX, size / 2 + offsetY);
    }

    // The player's arrow, pointing the way they face relative to the camera.
    drawPlayerArrow(context, colours, size / 2, size / 2, playerHeadingDegrees - cameraHeadingDegrees);

    // An N on the rim, so north is always findable.
    const northAngle = (-cameraHeadingDegrees * Math.PI) / 180 - Math.PI / 2;
    context.font = 'bold 12px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = colours.north;
    context.fillText('N', size / 2 + Math.cos(northAngle) * (size / 2 - 10), size / 2 + Math.sin(northAngle) * (size / 2 - 10));
  }
}
