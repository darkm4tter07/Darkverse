// Reads rows of the Overture Maps open data that lie in a box, for the download tools.
//
// Overture's files are ~500 MB each and cover huge areas. Each file is split into "row groups" that list the
// bounding box of what's inside, and into columns, so only what is needed gets downloaded.
//
// Data © Overture Maps Foundation and OpenStreetMap contributors, ODbL licence.

import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, type AsyncBuffer, type RowGroup } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

const STAC_CATALOG = 'https://stac.overturemaps.org';

export interface GeoBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export function boxesOverlap(first: GeoBox, second: GeoBox): boolean {
  return first.west <= second.east && first.east >= second.west && first.south <= second.north && first.north >= second.south;
}

/** A row as Overture has it; which columns it holds is up to whoever asked. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OvertureRow = Record<string, any>;

export class OvertureReader {
  bytesDownloaded = 0;

  private constructor(
    readonly release: string,
    private readonly mostBytes: number,
  ) {}

  /** `mostBytes`: it stops with an error before it downloads more than this. */
  static async ofNewestRelease(mostBytes = Infinity): Promise<OvertureReader> {
    const catalog = await (await fetch(`${STAC_CATALOG}/catalog.json`)).json();
    return new OvertureReader(catalog.latest, mostBytes);
  }

  /** `kind` as Overture names it: "buildings/building", "transportation/segment". */
  async readRows(kind: string, box: GeoBox, columns: string[], visit: (row: OvertureRow) => void | Promise<void>): Promise<void> {
    for (const url of await this.filesOverlapping(kind, box)) {
      const file = this.counted(await asyncBufferFromUrl({ url }));
      const metadata = await parquetMetadataAsync(file);
      let firstRowOfGroup = 0;
      for (const group of metadata.row_groups) {
        const rowCount = Number(group.num_rows);
        if (boxesOverlap(boxOfGroup(group), box)) {
          const rows = await parquetReadObjects({ file, metadata, compressors, columns: ['bbox', ...columns], rowStart: firstRowOfGroup, rowEnd: firstRowOfGroup + rowCount });
          for (const row of rows) if (boxesOverlap({ west: row.bbox.xmin, east: row.bbox.xmax, south: row.bbox.ymin, north: row.bbox.ymax }, box)) await visit(row);
          console.log(`  ${kind}: read a group of ${rowCount} rows, ${(this.bytesDownloaded / 1e6).toFixed(1)} MB so far`);
        }
        firstRowOfGroup += rowCount;
      }
    }
  }

  private async filesOverlapping(kind: string, box: GeoBox): Promise<string[]> {
    const collection = await (await fetch(`${STAC_CATALOG}/${this.release}/${kind}/collection.json`)).json();
    const itemLinks: string[] = collection.links.filter((link: { rel: string }) => link.rel === 'item').map((link: { href: string }) => link.href);
    console.log(`Overture release ${this.release}: checking ${itemLinks.length} files of ${kind}…`);
    const fileUrls: string[] = [];
    // The catalogue entries are tiny, so fetch them in batches rather than one by one.
    for (let start = 0; start < itemLinks.length; start += 32) {
      const items = await Promise.all(itemLinks.slice(start, start + 32).map(async (link) => (await fetch(link)).json()));
      for (const item of items) {
        const [west, south, east, north] = item.bbox;
        if (boxesOverlap({ west, south, east, north }, box)) fileUrls.push(item.assets.aws.href);
      }
    }
    return fileUrls;
  }

  /** Hundreds of pieces come one after the other: one lost connection must not end it all. */
  private async persistently<Answer>(ask: () => Answer | Promise<Answer>): Promise<Answer> {
    const WAIT_SECONDS = [2, 8, 30];
    for (const seconds of WAIT_SECONDS) {
      try {
        return await ask();
      } catch (error) {
        console.warn(`  asked again in ${seconds} s: ${error}`);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      }
    }
    return ask();
  }

  private counted(file: AsyncBuffer): AsyncBuffer {
    return {
      byteLength: file.byteLength,
      slice: (start, end) => {
        this.bytesDownloaded += (end ?? file.byteLength) - start;
        if (this.bytesDownloaded > this.mostBytes) throw new Error(`This would download more than ${Math.round(this.mostBytes / 1e6)} MB; stopped.`);
        return this.persistently(() => file.slice(start, end));
      },
    };
  }
}

function boxOfGroup(group: RowGroup): GeoBox {
  const edgeOf = (name: string, end: 'min_value' | 'max_value') => Number(group.columns.find((column) => column.meta_data?.path_in_schema.join('.') === `bbox.${name}`)?.meta_data?.statistics?.[end]);
  return { west: edgeOf('xmin', 'min_value'), east: edgeOf('xmax', 'max_value'), south: edgeOf('ymin', 'min_value'), north: edgeOf('ymax', 'max_value') };
}
