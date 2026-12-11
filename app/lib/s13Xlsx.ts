import { s13Lines, s13PutAway, type S13Data } from './s13';

/**
 * The S-13 as an Excel file (11 December 2026, territories R-73): two sheets.
 *
 *  - «S-13» — the form itself, as the territory servant keeps it: a territory
 *    takes two rows (its number, the day last worked and the holders' names;
 *    under them the days given and worked), four assignments a line. The
 *    app's own one-time import (lib/territory-import.ts) reads it back.
 *  - «Записи» — a row per assignment, with a filter: who, for which group,
 *    given, worked, handed back, how, days in hand.
 *
 * Days are real Excel dates, not text; a day known only to its month is the
 * month's first day shown as the month. Names come as the server gives them:
 * before the two kept years of names it is «—» (R-30).
 *
 * Built as plain XML here; lib/s13XlsxFile.ts zips it and hands it over.
 * No imports but lib/s13.ts: the gate runs it (scripts/check-s13-xlsx.mjs).
 */

export interface S13XlsxWords {
  title: string;
  serviceYear: string;
  number: string;
  last: string;
  name: string;
  received: string;
  worked: string;
  note: string;
  putAway: (list: string) => string;
  group: string;
  campaign: string;
  archived: string;
  /** The second sheet's name. */
  rowsSheet: string;
  territory: string;
  holder: string;
  forGroup: string;
  given: string;
  workedOn: string;
  returnedOn: string;
  how: string;
  days: string;
  /** «на руках» — still held. */
  held: string;
  /** «не обработан» — handed back unworked. */
  returnedUnworked: string;
  method: (m: string) => string;
  /**
   * The language of month names in Excel (its LCID: 419 Russian, 407 German,
   * 409 English); without it a month prints in the reader's own language.
   */
  monthLocale?: string;
}

/** The files of the workbook, by their path in the zip. */
export function s13XlsxParts(data: S13Data, words: S13XlsxWords, today: string): Record<string, string> {
  const year = `${data.serviceYear - 1}/${String(data.serviceYear).slice(2)}`;
  const rowsName = sheetName(words.rowsSheet);
  return {
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': ROOT_RELS,
    'xl/workbook.xml': workbook(rowsName),
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/styles.xml': styles(words.monthLocale),
    'xl/worksheets/sheet1.xml': formSheet(data, words, year),
    'xl/worksheets/sheet2.xml': rowsSheet(data, words, today),
  };
}

// ------------------------------------------------------------- the form --

const S = {
  title: 1,
  header: 2,
  text: 3,
  day: 4,
  month: 5,
  number: 6,
  note: 7,
  fullDay: 8,
  count: 9,
  textBold: 10,
} as const;

function formSheet(data: S13Data, w: S13XlsxWords, year: string): string {
  const lines = s13Lines(data, { group: w.group, campaign: w.campaign, archived: w.archived });
  const rows: string[] = [];
  rows.push(row(1, [str('A', 1, w.title, S.title)], 22));
  rows.push(row(2, [str('A', 2, `${w.serviceYear} ${year}`, S.textBold)]));
  const pairs = [0, 1, 2, 3];
  rows.push(
    row(
      3,
      [
        str('A', 3, w.number, S.header),
        str('B', 3, w.last, S.header),
        ...pairs.flatMap((k) => [str(col(2 + k * 2), 3, w.name, S.header), blank(col(3 + k * 2), 3, S.header)]),
      ],
      30,
    ),
  );
  rows.push(
    row(4, [
      blank('A', 4, S.header),
      blank('B', 4, S.header),
      ...pairs.flatMap((k) => [
        str(col(2 + k * 2), 4, w.received, S.header),
        str(col(3 + k * 2), 4, w.worked, S.header),
      ]),
    ]),
  );
  const merges = ['A1:J1', 'A3:A4', 'B3:B4', 'C3:D3', 'E3:F3', 'G3:H3', 'I3:J3'];
  let r = 5;
  for (const l of lines) {
    const top = r;
    const under = r + 1;
    rows.push(
      row(top, [
        str('A', top, l.number, S.number),
        l.lastOn ? day('B', top, l.lastOn, S.day) : blank('B', top, S.text),
        ...pairs.flatMap((k) => {
          const c = l.cells[k];
          return [
            c ? str(col(2 + k * 2), top, c.name, S.text) : blank(col(2 + k * 2), top, S.text),
            blank(col(3 + k * 2), top, S.text),
          ];
        }),
        // Put away during the year: beside the line, so the number above
        // stays alone in its column — the import reads the form by it.
        ...(l.under ? [str('K', top, l.under, S.note)] : []),
      ]),
    );
    rows.push(
      row(under, [
        blank('A', under, S.text),
        blank('B', under, S.text),
        ...pairs.flatMap((k) => {
          const c = l.cells[k];
          return [
            c ? day(col(2 + k * 2), under, c.receivedOn, S.day) : blank(col(2 + k * 2), under, S.text),
            c?.workedOn
              ? day(col(3 + k * 2), under, c.workedOn, c.monthOnly ? S.month : S.day)
              : blank(col(3 + k * 2), under, S.text),
          ];
        }),
      ]),
    );
    merges.push(`A${top}:A${under}`, `B${top}:B${under}`);
    for (const k of pairs) merges.push(`${col(2 + k * 2)}${top}:${col(3 + k * 2)}${top}`);
    r += 2;
  }
  const last = r - 1;
  r += 1;
  rows.push(row(r, [str('A', r, w.note, S.note)]));
  const away = s13PutAway(data);
  if (away.length) {
    r += 1;
    rows.push(row(r, [str('A', r, w.putAway(away.join(', ')), S.note)]));
  }
  // Twenty territories a printed page, as on the paper form.
  const breaks: number[] = [];
  for (let b = 4 + 40; b < last; b += 40) breaks.push(b);
  return worksheet({
    pr: '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>',
    freeze: 4,
    cols: [12, 14, ...pairs.flatMap(() => [16, 10]), 18],
    rows,
    merges,
    page:
      '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
      (breaks.length
        ? `<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${breaks
            .map((b) => `<brk id="${b}" max="16383" man="1"/>`)
            .join('')}</rowBreaks>`
        : ''),
  });
}

// ---------------------------------------------------------- the records --

function rowsSheet(data: S13Data, w: S13XlsxWords, today: string): string {
  const heads = [w.territory, w.holder, w.forGroup, w.given, w.workedOn, w.returnedOn, w.how, w.days];
  const rows: string[] = [row(1, heads.map((h, i) => str(col(i), 1, h, S.header)), 30)];
  const sorted = [...data.territories].sort((a, b) =>
    a.number.localeCompare(b.number, undefined, { numeric: true, sensitivity: 'base' }),
  );
  let r = 2;
  for (const t of sorted) {
    for (const a of t.assignments) {
      const end = a.completedOn ?? a.returnedOn ?? null;
      const how = a.completedOn
        ? a.method
          ? w.method(a.method)
          : ''
        : a.returnedOn
          ? w.returnedUnworked
          : w.held;
      const cells = [
        str('A', r, t.number, S.number),
        str('B', r, a.holderName, S.text),
        a.forGroupName ? str('C', r, a.forGroupName, S.text) : blank('C', r, S.text),
        day('D', r, a.assignedOn, S.fullDay),
        a.completedOn ? day('E', r, a.completedOn, a.monthOnly ? S.month : S.fullDay) : blank('E', r, S.text),
        a.returnedOn ? day('F', r, a.returnedOn, S.fullDay) : blank('F', r, S.text),
        str('G', r, how, S.text),
        num('H', r, Math.max(0, daysBetween(a.assignedOn, end ?? today)), S.count),
      ];
      rows.push(row(r, cells));
      r += 1;
    }
  }
  const last = Math.max(1, r - 1);
  return worksheet({
    freeze: 1,
    cols: [12, 28, 16, 12, 12, 12, 16, 10],
    rows,
    filter: `A1:H${last}`,
    page:
      '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
      '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>',
    pr: '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>',
  });
}

// --------------------------------------------------------------- pieces --

/** 0 → A, 10 → K. */
export function col(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** '2026-09-03' → the Excel day number (days since 30 Dec 1899). */
export function excelSerial(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

function daysBetween(from: string, to: string): number {
  return excelSerial(to) - excelSerial(from);
}

/** Text safe inside XML: the five entities, and no control characters. */
export function xmlText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A sheet's name as Excel allows it: 31 characters, none of []:*?/\. */
export function sheetName(s: string): string {
  return s.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet2';
}

const str = (c: string, r: number, v: string, s: number) =>
  `<c r="${c}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`;
const num = (c: string, r: number, v: number, s: number) => `<c r="${c}${r}" s="${s}"><v>${v}</v></c>`;
const day = (c: string, r: number, iso: string, s: number) => num(c, r, excelSerial(iso), s);
const blank = (c: string, r: number, s: number) => `<c r="${c}${r}" s="${s}"/>`;
const row = (r: number, cells: string[], height?: number) =>
  `<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells.join('')}</row>`;

function worksheet(o: {
  pr?: string;
  freeze: number;
  cols: number[];
  rows: string[];
  merges?: string[];
  filter?: string;
  page: string;
}): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    (o.pr ?? '') +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${o.freeze}" topLeftCell="A${
      o.freeze + 1
    }" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${o.cols
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('')}</cols>` +
    `<sheetData>${o.rows.join('')}</sheetData>` +
    (o.filter ? `<autoFilter ref="${o.filter}"/>` : '') +
    (o.merges?.length
      ? `<mergeCells count="${o.merges.length}">${o.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '') +
    o.page +
    '</worksheet>'
  );
}

function workbook(rowsName: string): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    '<sheet name="S-13" sheetId="1" r:id="rId1"/>' +
    `<sheet name="${xmlText(rowsName)}" sheetId="2" r:id="rId2"/>` +
    '</sheets>' +
    // The header rows on every printed page of the form.
    '<definedNames>' +
    `<definedName name="_xlnm.Print_Titles" localSheetId="0">'S-13'!$3:$4</definedName>` +
    '</definedNames>' +
    '</workbook>'
  );
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
  '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
  '</Types>';

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '</Relationships>';

const WORKBOOK_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
  '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  '</Relationships>';

// Styles by their index (S above): 0 plain, 1 title, 2 header, 3 text,
// 4 day «dd.mm.yy», 5 month «mmm yy», 6 territory number, 7 note,
// 8 day «dd.mm.yyyy», 9 count, 10 bold text.
const styles = (lcid?: string) =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="3">' +
  '<numFmt numFmtId="164" formatCode="dd.mm.yy"/>' +
  `<numFmt numFmtId="165" formatCode="${lcid && /^[0-9a-f]{3,4}$/i.test(lcid) ? `[$-${lcid}]` : ''}mmm\\ yy"/>` +
  '<numFmt numFmtId="166" formatCode="dd.mm.yyyy"/>' +
  '</numFmts>' +
  '<fonts count="4">' +
  '<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><b/><sz val="10"/><name val="Calibri"/><family val="2"/></font>' +
  '<font><i/><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/><family val="2"/></font>' +
  '</fonts>' +
  '<fills count="3">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>' +
  '</fills>' +
  '<borders count="2">' +
  '<border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border><left style="thin"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FF94A3B8"/></right>' +
  '<top style="thin"><color rgb="FF94A3B8"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border>' +
  '</borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="11">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
  '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" shrinkToFit="1"/></xf>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
  '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>' +
  '<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
  '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';
