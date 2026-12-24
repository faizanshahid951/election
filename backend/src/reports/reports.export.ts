import { Injectable } from '@nestjs/common';
import { Workbook } from 'exceljs';
import PDFDocument = require('pdfkit');
import { DISCLAIMER } from './reports.service';

@Injectable()
export class ReportsExport {
  cell(value: unknown) {
    const text = value === null || value === undefined ? '' : String(value);
    return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  }

  filename(type: string, format: string) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${type.replace(/[^a-z0-9-]/gi, '-')}-${stamp}.${format}`;
  }

  flatten(report: any): { headers: string[]; rows: string[][] } {
    const rows = report.rows || report.contests || report.candidates || [];
    if (!rows.length) {
      return { headers: ['message'], rows: [['No rows in this authorized scope.']] };
    }
    const headers = Object.keys(rows[0]).filter((key) => typeof rows[0][key] !== 'object');
    return {
      headers,
      rows: rows.map((row) => headers.map((header) => this.cell(row[header]))),
    };
  }

  async xlsx(report: any) {
    const book = new Workbook();
    const sheet = book.addWorksheet('Report');
    sheet.addRow(['Title', this.cell(report.title)]);
    sheet.addRow(['Organization', this.cell(report.organization?.name)]);
    sheet.addRow(['Generated', this.cell(report.generatedAt)]);
    sheet.addRow(['Disclaimer', DISCLAIMER]);
    sheet.addRow([]);
    const table = this.flatten(report);
    sheet.addRow(table.headers);
    table.rows.forEach((row) => sheet.addRow(row));
    return Buffer.from(await book.xlsx.writeBuffer());
  }

  csv(report: any) {
    const table = this.flatten(report);
    const lines = [
      `Title,${this.cell(report.title)}`,
      `Organization,${this.cell(report.organization?.name)}`,
      `Generated,${this.cell(report.generatedAt)}`,
      `Disclaimer,${this.cell(DISCLAIMER)}`,
      '',
      table.headers.join(','),
      ...table.rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
    ];
    return Buffer.from('\uFEFF' + lines.join('\n'), 'utf8');
  }

  pdf(report: any): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 48 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.fontSize(16).text(report.title);
      doc.fontSize(10).text(DISCLAIMER);
      doc.text(`Organization: ${report.organization?.name || '—'}`);
      doc.text(`Generated: ${report.generatedAt}`);
      doc.moveDown();
      const table = this.flatten(report);
      doc.text(table.headers.join(' | '));
      table.rows.slice(0, 80).forEach((row) => doc.text(row.join(' | ')));
      doc.end();
    });
  }
}
