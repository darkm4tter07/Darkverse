// The round mini-map in the corner: roads, buildings and water around the player,
// turned so the camera's direction is up, with the player's arrow in the middle and a dot
// for whoever the current quest needs (kept on the rim when they're out of range).
// The drawing itself is shared with the full 2D map (mapDrawing.ts).

import { character } from '../config/worldConfig';
import type { ChunkData } from '../schema/mapOutputSchemas';
import type { WorldPoint } from '../world/projection';
import type { FlatMapAreas } from './mapDrawing';
import { drawPlayerArrow, drawQuestDot, drawStreetsAndBuildings, readMapColours, type MapColours } from './mapDrawing';

export class MiniMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly colours: MapColours;
  private framesUntilRedraw = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Parks and water this near to a spot. */
    private readonly areasNear: (spot: WorldPoint, reachMetres: number) => FlatMapAreas,
  ) {
    this.context = canvas.getContext('2d')!;
    this.colours = readMapColours(canvas);
  }

  draw(player: WorldPoint, playerHeadingDegrees: number, cameraHeadingDegrees: number, chunks: Iterable<ChunkData>, targets: WorldPoint[] = []): void {
    // Redrawing every few frames is plenty for a map this small.
    if (this.framesUntilRedraw-- > 0) return;
    this.framesUntilRedraw = character.miniMap.redrawEveryFrames;

    const { context, canvas, colours } = this;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    // A square map is drawn round, a wide one to its corners: the shape is the theme's (style.css, theme-story.css).
    const isRound = width === height;
    const pixelRatio = window.devicePixelRatio;
    // Rounded, as the canvas rounds it: at a pixel ratio like 1.25 the sizes never matched and the canvas was rebuilt on every draw.
    const canvasWidth = Math.round(width * pixelRatio);
    const canvasHeight = Math.round(height * pixelRatio);
    if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
    }
    const range = character.miniMap.rangeMetres;
    const pixelsPerMetre = width / 2 / range;

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.save();
    context.beginPath();
    if (isRound) context.arc(width / 2, height / 2, width / 2, 0, Math.PI * 2);
    else context.rect(0, 0, width, height);
    context.clip();
    context.fillStyle = colours.ground;
    context.fillRect(0, 0, width, height);

    // From here on, draw in world metres: centred on the player, turned so the camera faces up.
    context.translate(width / 2, height / 2);
    context.rotate((-cameraHeadingDegrees * Math.PI) / 180);
    context.scale(pixelsPerMetre, pixelsPerMetre);
    context.translate(-player.x, -player.z);

    const isNear = (x: number, z: number) => Math.abs(x - player.x) < range * 1.5 && Math.abs(z - player.z) < range * 1.5;
    drawStreetsAndBuildings(context, this.areasNear(player, range * 1.5), chunks, colours, isNear);
    context.restore();

    // Quest targets: turned like the map, and pulled in to the rim when further than the map shows.
    const turn = (-cameraHeadingDegrees * Math.PI) / 180;
    /** Pulls a place that lies outside the map in to its edge, in the same direction. */
    const pullIn = (offsetX: number, offsetY: number, marginPixels: number): [number, number] => {
      const [mostX, mostY] = [width / 2 - marginPixels, height / 2 - marginPixels];
      const timesTooFar = isRound ? Math.hypot(offsetX, offsetY) / mostX : Math.max(Math.abs(offsetX) / mostX, Math.abs(offsetY) / mostY);
      return timesTooFar > 1 ? [offsetX / timesTooFar, offsetY / timesTooFar] : [offsetX, offsetY];
    };
    for (const target of targets) {
      const east = target.x - player.x;
      const south = target.z - player.z;
      const [offsetX, offsetY] = pullIn((east * Math.cos(turn) - south * Math.sin(turn)) * pixelsPerMetre, (east * Math.sin(turn) + south * Math.cos(turn)) * pixelsPerMetre, 8);
      drawQuestDot(context, colours, width / 2 + offsetX, height / 2 + offsetY);
    }

    // The player's arrow, pointing the way they face relative to the camera.
    drawPlayerArrow(context, colours, width / 2, height / 2, playerHeadingDegrees - cameraHeadingDegrees);

    // An N on the rim, so north is always findable.
    const northAngle = (-cameraHeadingDegrees * Math.PI) / 180 - Math.PI / 2;
    context.font = 'bold 12px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = colours.north;
    const [northX, northY] = pullIn(Math.cos(northAngle) * width, Math.sin(northAngle) * width, 10);
    context.fillText('N', width / 2 + northX, height / 2 + northY);
  }
}
