// Works out the clouds' picture beside the game (a web worker), so the page does not stand still for it.

import { cloudShapes } from './cloudShapes';

self.onmessage = ({ data: pixels }: MessageEvent<number>) => {
  const shapes = cloudShapes(pixels);
  self.postMessage(shapes, { transfer: [shapes.buffer] });
};
