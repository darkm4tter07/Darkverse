// Asks OpenStreetMap's Overpass service for things in the box of the whole city, for the download tools. The box is asked
// for in parts: all of it at once is more than the service answers in one go.
//
// Map data © OpenStreetMap contributors, available under the ODbL licence.

import { mapArea } from '../src/config/worldConfig';

const OVERPASS_API = 'https://overpass-api.de/api/interpreter';
const PARTS_EACH_WAY = 3;
/** It is a free service for everybody: whoever asks too fast is turned away for a while. */
const PAUSE_SECONDS = 20;
const WAIT_SECONDS = [60, 180, 600];
const wait = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

interface OverpassAnswer<Element> {
  osm3s: { timestamp_osm_base: string };
  elements: Element[];
  remark?: string;
}

async function ask<Element>(query: string): Promise<OverpassAnswer<Element>> {
  for (let attempt = 0; ; attempt++) {
    let problem: string;
    try {
      const response = await fetch(OVERPASS_API, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'map-builder/0.1' } });
      const answer = response.ok ? ((await response.json()) as OverpassAnswer<Element>) : null;
      // It answers "all is well" with half of the things when it runs out of time, and only says so here.
      if (answer && !answer.remark) return answer;
      problem = answer?.remark ?? `${response.status}`;
    } catch (error) {
      problem = String(error);
    }
    if (attempt >= WAIT_SECONDS.length) throw new Error(`OSM download failed: ${problem}`);
    console.warn(`  asked again in ${WAIT_SECONDS[attempt]} s: ${problem}`);
    await wait(WAIT_SECONDS[attempt]);
  }
}

/** `things`: the lines between the brackets of an Overpass query. `out`: how to answer. Nothing comes twice. */
export async function readFromOsm<Element extends { id: number; type?: string }>(things: string, out: string): Promise<{ osmDate: string; elements: Element[] }> {
  const { south, west, north, east } = mapArea.outerArea.box;
  const [high, wide] = [(north - south) / PARTS_EACH_WAY, (east - west) / PARTS_EACH_WAY];
  const found = new Map<string, Element>();
  let osmDate = '';
  for (let row = 0; row < PARTS_EACH_WAY; row++) {
    for (let column = 0; column < PARTS_EACH_WAY; column++) {
      if (osmDate) await wait(PAUSE_SECONDS);
      const part = [south + row * high, west + column * wide, south + (row + 1) * high, west + (column + 1) * wide].map((degrees) => degrees.toFixed(6)).join(',');
      const { osm3s, elements } = await ask<Element>(`[out:json][timeout:180][bbox:${part}];\n(\n${things}\n);\n${out};`);
      osmDate ||= osm3s.timestamp_osm_base;
      for (const element of elements) found.set(`${element.type} ${element.id}`, element);
      console.log(`  part ${row * PARTS_EACH_WAY + column + 1} of ${PARTS_EACH_WAY ** 2}: ${found.size} things so far`);
    }
  }
  return { osmDate, elements: [...found.values()] };
}
