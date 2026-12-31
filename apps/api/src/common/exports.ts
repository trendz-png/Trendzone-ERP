/** PDF and Excel renderings of a priced document. Values are exactly those stored on the document. */
import PDFDocument from 'pdfkit';
import writeXlsxFile from 'write-excel-file/node';

export interface PrintableDocument {
  title: string;
  number: string;
  fields: [string, string][];
  lines: {
    sku: string; description: string; quantity: string; unit_price: string; discount_pct: string;
    tax_rate: string; net_amount: string; tax_amount: string; total_amount: string;
  }[];
  totals: { subtotal: string; tax_total: string; total: string };
  priceMode: string;
  notes?: string | null;
}

const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const COLUMNS: [string, number, 'left' | 'right'][] = [
  ['SKU', 70, 'left'], ['Description', 130, 'left'], ['Qty', 40, 'right'], ['Unit price', 62, 'right'],
  ['Disc %', 38, 'right'], ['GST %', 38, 'right'], ['Tax', 60, 'right'], ['Amount', 77, 'right'],
];
const trim = (value: string) => value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export function toPdf(doc: PrintableDocument): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${doc.title} ${doc.number}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });

  pdf.font(BOLD).fontSize(16).text('Trendz Comfortz');
  pdf.fontSize(12).text(`${doc.title} ${doc.number}`).moveDown(0.5);
  pdf.font(FONT).fontSize(9);
  for (const [label, value] of doc.fields) pdf.text(`${label}: ${value}`);
  pdf.text(`All amounts in INR. Prices are tax ${doc.priceMode}.`).moveDown();

  const row = (cells: string[], font: string) => {
    pdf.font(font).fontSize(8);
    const height = Math.max(...cells.map((cell, i) => pdf.heightOfString(cell, { width: COLUMNS[i][1] - 4 }))) + 5;
    if (pdf.y + height > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
    const top = pdf.y;
    let x = pdf.page.margins.left;
    cells.forEach((cell, i) => {
      pdf.text(cell, x + 2, top, { width: COLUMNS[i][1] - 4, align: COLUMNS[i][2] });
      x += COLUMNS[i][1];
    });
    pdf.moveTo(pdf.page.margins.left, top + height - 2).lineTo(x, top + height - 2).lineWidth(0.5).strokeColor('#bbbbbb').stroke();
    pdf.x = pdf.page.margins.left;
    pdf.y = top + height;
  };
  row(COLUMNS.map(([name]) => name), BOLD);
  for (const line of doc.lines) {
    row([line.sku, line.description, trim(line.quantity), line.unit_price, trim(line.discount_pct), trim(line.tax_rate), line.tax_amount, line.total_amount], FONT);
  }
  pdf.moveDown().font(FONT).fontSize(10)
    .text(`Taxable value: ${doc.totals.subtotal}`, { align: 'right' })
    .text(`Tax: ${doc.totals.tax_total}`, { align: 'right' })
    .font(BOLD).text(`Total: INR ${doc.totals.total}`, { align: 'right' });
  if (doc.notes) pdf.moveDown().font(FONT).fontSize(9).text(doc.notes);
  pdf.end();
  return done;
}

type Cell = { value: string | number; type: StringConstructor | NumberConstructor; format?: string; fontWeight?: 'bold' };
const text = (value: string, bold = false): Cell => ({ value, type: String, ...(bold ? { fontWeight: 'bold' as const } : {}) });
const amount = (value: string, format = '0.00'): Cell => ({ value: Number(value), type: Number, format });

export async function toXlsx(sheets: { name: string; rows: (Cell | null)[][]; widths: number[] }[]): Promise<Buffer> {
  const data = sheets.map((sheet) => ({ data: sheet.rows, sheet: sheet.name, columns: sheet.widths.map((width) => ({ width })) }));
  return (writeXlsxFile as any)(data).toBuffer();
}

export function documentXlsx(doc: PrintableDocument): Promise<Buffer> {
  const header = ['SKU', 'Description', 'Quantity', 'Unit price', 'Discount %', 'GST %', 'Taxable value', 'Tax', 'Amount'];
  return toXlsx([{
    name: doc.number,
    widths: [16, 34, 10, 12, 11, 8, 14, 12, 14],
    rows: [
      [text(`Trendz Comfortz — ${doc.title} ${doc.number}`, true)],
      ...doc.fields.map(([label, value]) => [text(label), text(value)]),
      [text(`Amounts in INR; prices are tax ${doc.priceMode}`)],
      [],
      header.map((name) => text(name, true)),
      ...doc.lines.map((l) => [
        text(l.sku), text(l.description), amount(l.quantity, '0.###'), amount(l.unit_price), amount(l.discount_pct, '0.###'),
        amount(l.tax_rate, '0.###'), amount(l.net_amount), amount(l.tax_amount), amount(l.total_amount),
      ]),
      [null, null, null, null, null, text('Total', true), amount(doc.totals.subtotal), amount(doc.totals.tax_total), amount(doc.totals.total)],
      ...(doc.notes ? [[], [text(doc.notes)]] : []),
    ],
  }]);
}

export { amount as amountCell, text as textCell };

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A plain table used for reports, receipts and registers. Values are shown exactly as given. */
export interface TableReport {
  title: string;
  number?: string;
  fields?: [string, string][];
  columns: { key: string; label: string; numeric?: boolean; weight?: number }[];
  rows: Record<string, string | number | null | undefined>[];
  totals?: Record<string, string | number>;
  notes?: string | null;
}

const shown = (value: string | number | null | undefined) => (value === null || value === undefined ? '' : String(value));

export function tablePdf(report: TableReport): Promise<Buffer> {
  const landscape = report.columns.length > 7;
  const pdf = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36, info: { Title: report.title } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const width = pdf.page.width - 72;
  const weights = report.columns.map((column) => column.weight ?? 1);
  const widths = weights.map((weight) => (weight / weights.reduce((a, b) => a + b, 0)) * width);

  pdf.font(BOLD).fontSize(15).text('Trendz Comfortz');
  pdf.fontSize(11).text(`${report.title}${report.number ? ` ${report.number}` : ''}`).moveDown(0.4);
  pdf.font(FONT).fontSize(8.5);
  for (const [label, value] of report.fields ?? []) pdf.text(`${label}: ${value}`);
  pdf.moveDown(0.6);

  const row = (cells: string[], font: string, fill?: string) => {
    pdf.font(font).fontSize(7.5);
    const height = Math.max(...cells.map((cell, i) => pdf.heightOfString(cell, { width: widths[i] - 4 }))) + 5;
    if (pdf.y + height > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
    const top = pdf.y;
    if (fill) pdf.rect(36, top - 1, width, height).fill(fill).fillColor('black');
    let x = 36;
    cells.forEach((cell, i) => {
      pdf.fillColor('black').text(cell, x + 2, top + 1, { width: widths[i] - 4, align: report.columns[i].numeric ? 'right' : 'left' });
      x += widths[i];
    });
    pdf.moveTo(36, top + height - 1).lineTo(36 + width, top + height - 1).lineWidth(0.4).strokeColor('#bbbbbb').stroke();
    pdf.x = 36;
    pdf.y = top + height;
  };
  row(report.columns.map((column) => column.label), BOLD, '#e8eef2');
  for (const line of report.rows) row(report.columns.map((column) => shown(line[column.key])), FONT);
  if (report.totals) row(report.columns.map((column, i) => (i === 0 ? 'Total' : shown(report.totals![column.key]))), BOLD, '#f4f4f4');
  if (report.notes) pdf.moveDown().font(FONT).fontSize(8.5).text(report.notes, 36, pdf.y, { width });
  pdf.end();
  return done;
}

export function tableXlsx(report: TableReport): Promise<Buffer> {
  const numeric = (value: string | number | null | undefined, column: { numeric?: boolean }): Cell =>
    column.numeric && value !== null && value !== undefined && value !== '' && !Number.isNaN(Number(value))
      ? { value: Number(value), type: Number, format: '#,##0.00##' } : text(shown(value));
  return toXlsx([{
    name: (report.number ?? report.title).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31),
    widths: report.columns.map((column) => Math.max(10, Math.round(14 * (column.weight ?? 1)))),
    rows: [
      [text(`Trendz Comfortz — ${report.title}${report.number ? ` ${report.number}` : ''}`, true)],
      ...(report.fields ?? []).map(([label, value]) => [text(label), text(value)]),
      [],
      report.columns.map((column) => text(column.label, true)),
      ...report.rows.map((line) => report.columns.map((column) => numeric(line[column.key], column))),
      ...(report.totals ? [report.columns.map((column, i) => (i === 0 ? text('Total', true) : numeric(report.totals![column.key], column)))] : []),
      ...(report.notes ? [[], [text(report.notes)]] : []),
    ],
  }]);
}

/** Barcode (Code 128) or QR code as a PNG. */
export function codePng(type: 'qr' | 'code128', content: string): Promise<Buffer> {
  // bwip-js ships CommonJS code; the package's type map is not resolvable with this project's module settings.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const bwip = require('bwip-js');
  return bwip.toBuffer(type === 'qr'
    ? { bcid: 'qrcode', text: content, scale: 4, eclevel: 'M' }
    : { bcid: 'code128', text: content, scale: 3, height: 12, includetext: true, textxalign: 'center' });
}

export interface Label { title: string; subtitle?: string; barcode: string; qr: string }

/** Printable A4 sheet of labels: a scannable barcode and QR code each. */
export async function labelsPdf(labels: Label[]): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: 24, info: { Title: 'Labels' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const cellW = (pdf.page.width - 48) / 2;
  const cellH = 130;
  const perPage = Math.floor((pdf.page.height - 48) / cellH) * 2;
  for (const [index, label] of labels.entries()) {
    if (index > 0 && index % perPage === 0) pdf.addPage();
    const slot = index % perPage;
    const x = 24 + (slot % 2) * cellW;
    const y = 24 + Math.floor(slot / 2) * cellH;
    pdf.rect(x + 2, y + 2, cellW - 4, cellH - 4).lineWidth(0.5).strokeColor('#999999').stroke();
    pdf.font(BOLD).fontSize(10).fillColor('black').text(label.title, x + 10, y + 10, { width: cellW - 100, height: 28, ellipsis: true });
    if (label.subtitle) pdf.font(FONT).fontSize(8).text(label.subtitle, x + 10, y + 38, { width: cellW - 100, height: 22, ellipsis: true });
    pdf.image(await codePng('code128', label.barcode), x + 10, y + 70, { fit: [cellW - 110, 48] });
    pdf.image(await codePng('qr', label.qr), x + cellW - 84, y + 14, { fit: [70, 70] });
  }
  if (!labels.length) pdf.font(FONT).text('No labels');
  pdf.end();
  return done;
}
