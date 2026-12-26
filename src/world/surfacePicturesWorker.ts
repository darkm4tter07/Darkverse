// Draws the surface pictures beside the game (a web worker): they take seconds on a slow computer, and the page would stand still.

import { drawSurfacePictures, type PictureOrder } from './surfacePictures';

self.onmessage = ({ data }: MessageEvent<PictureOrder>) => {
  const drawn = drawSurfacePictures(data);
  self.postMessage(drawn, { transfer: [drawn.numbers.buffer] });
};
