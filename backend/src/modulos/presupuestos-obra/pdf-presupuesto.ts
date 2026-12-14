import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

// pdfkit no trae tipos en este proyecto: se usa sin ellos.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PDFDocument = require('pdfkit');

export interface Empresa {
  nombre: string;
  eslogan?: string;
  id_fiscal?: string;
  telefono?: string;
  email?: string;
  direccion?: string;
  color?: string;
  simbolo?: string;
  iva_pct?: number;
  vigencia_dias?: number;
  condiciones_pago?: string;
  plazo_texto?: string;
  exclusiones?: string[];
  garantia?: string;
}

export const CARPETA_HORIZONTE = join(process.cwd(), 'datos', 'horizonte');

export function leerEmpresa(): Empresa {
  try {
    return JSON.parse(readFileSync(join(CARPETA_HORIZONTE, 'empresa.json'), 'utf8')) as Empresa;
  } catch {
    return { nombre: 'Constructora Horizonte', simbolo: '$', iva_pct: 15 };
  }
}

export interface DatosPdf {
  folio: string;
  fecha: Date;
  clienteNombre: string;
  obra: string;
  partidas: { codigo: string; descripcion: string; unidad: string; capitulo: string; cantidad: number; precioUnitario: number; subtotal: number }[];
  supuestos: string[];
  subtotal: number;
  ivaPct: number;
  iva: number;
  total: number;
  fotos: Buffer[];
}

const dinero = (simbolo: string, valor: number) =>
  `${simbolo}${valor.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function generarPdf(empresa: Empresa, d: DatosPdf): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b));
    doc.on('end', () => resolver(Buffer.concat(partes)));
    doc.on('error', rechazar);
    const color = empresa.color || '#F97316';
    const s = empresa.simbolo || '$';
    const X = 40;
    const W = doc.page.width - 80;

    const logo = join(CARPETA_HORIZONTE, 'logo.png');
    if (existsSync(logo)) doc.image(logo, X, 36, { fit: [70, 70] });
    doc.fillColor('#111').font('Helvetica-Bold').fontSize(16).text(empresa.nombre, X + 85, 40, { width: W - 85 });
    doc.font('Helvetica').fontSize(9).fillColor('#555');
    doc.text([empresa.eslogan, empresa.id_fiscal].filter(Boolean).join(' · '), X + 85);
    doc.text([empresa.direccion, empresa.telefono, empresa.email].filter(Boolean).join(' · '), X + 85);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(color).text(`PRESUPUESTO ${d.folio}`, X, 40, { width: W, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(d.fecha.toLocaleDateString('es-EC'), X, 60, { width: W, align: 'right' });

    doc.moveTo(X, 115).lineTo(X + W, 115).strokeColor(color).lineWidth(2).stroke();
    doc.y = 125;
    doc.fillColor('#111').font('Helvetica-Bold').fontSize(10).text('Cliente: ', X, doc.y, { continued: true }).font('Helvetica').text(d.clienteNombre || '—');
    doc.font('Helvetica-Bold').text('Obra: ', { continued: true }).font('Helvetica').text(d.obra || '—');
    doc.moveDown(0.8);

    const col = { cod: X, desc: X + 40, und: X + 290, cant: X + 330, pu: X + 375, sub: X + 445 };
    const encabezado = () => {
      const y = doc.y;
      doc.rect(X, y - 2, W, 16).fill(color);
      doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8.5);
      doc.text('Cód.', col.cod + 3, y + 2);
      doc.text('Descripción', col.desc, y + 2);
      doc.text('Und.', col.und, y + 2);
      doc.text('Cant.', col.cant, y + 2, { width: 35, align: 'right' });
      doc.text('P. unit.', col.pu, y + 2, { width: 60, align: 'right' });
      doc.text('Subtotal', col.sub, y + 2, { width: W - (col.sub - X) - 3, align: 'right' });
      doc.y = y + 18;
    };
    const capitulos = [...new Set(d.partidas.map(p => p.capitulo))];
    encabezado();
    for (const capitulo of capitulos) {
      const delCapitulo = d.partidas.filter(p => p.capitulo === capitulo);
      if (doc.y > 740) { doc.addPage(); encabezado(); }
      doc.fillColor(color).font('Helvetica-Bold').fontSize(9).text(capitulo.toUpperCase(), X + 3, doc.y + 2);
      doc.y += 2;
      for (const p of delCapitulo) {
        if (doc.y > 760) { doc.addPage(); encabezado(); }
        const y = doc.y;
        doc.fillColor('#222').font('Helvetica').fontSize(8.5);
        doc.text(p.codigo, col.cod + 3, y);
        doc.text(p.descripcion, col.desc, y, { width: 245 });
        const alto = doc.y - y;
        doc.text(p.unidad, col.und, y);
        doc.text(String(p.cantidad), col.cant, y, { width: 35, align: 'right' });
        doc.text(dinero(s, p.precioUnitario), col.pu, y, { width: 60, align: 'right' });
        doc.text(dinero(s, p.subtotal), col.sub, y, { width: W - (col.sub - X) - 3, align: 'right' });
        doc.y = y + Math.max(alto, 11) + 3;
      }
      const sumaCap = delCapitulo.reduce((a, p) => a + p.subtotal, 0);
      doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#555').text(`Subtotal ${capitulo}: ${dinero(s, sumaCap)}`, X, doc.y, { width: W - 3, align: 'right' });
      doc.moveDown(0.4);
    }

    if (doc.y > 700) doc.addPage();
    doc.moveTo(X + W - 200, doc.y).lineTo(X + W, doc.y).strokeColor('#999').lineWidth(0.5).stroke();
    doc.moveDown(0.3);
    const fila = (etiqueta: string, valor: string, negrita = false) => {
      const y = doc.y;
      doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(negrita ? 11 : 9.5).fillColor('#111');
      doc.text(etiqueta, X + W - 200, y, { width: 110 });
      doc.text(valor, X + W - 90, y, { width: 87, align: 'right' });
      doc.y = y + (negrita ? 16 : 13);
    };
    fila('Subtotal', dinero(s, d.subtotal));
    fila(`IVA ${d.ivaPct} %`, dinero(s, d.iva));
    fila('TOTAL', dinero(s, d.total), true);
    doc.moveDown(0.8);

    const bloque = (titulo: string, lineas: string[]) => {
      if (!lineas.length) return;
      if (doc.y > 720) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(color).text(titulo, X, doc.y, { width: W });
      doc.font('Helvetica').fontSize(8.5).fillColor('#333');
      for (const l of lineas) doc.text(`• ${l}`, X + 6, doc.y, { width: W - 6 });
      doc.moveDown(0.5);
    };
    bloque('Supuestos', d.supuestos);
    bloque('Condiciones', [
      empresa.condiciones_pago,
      empresa.plazo_texto,
      empresa.garantia,
      empresa.vigencia_dias ? `Vigencia de la oferta: ${empresa.vigencia_dias} días.` : undefined,
    ].filter((x): x is string => !!x));
    bloque('No incluye', empresa.exclusiones ?? []);

    if (d.fotos.length) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).fillColor(color).text('Anexo: fotos de la obra', X, 40);
      let i = 0;
      for (const foto of d.fotos) {
        const fx = X + (i % 2) * (W / 2 + 4);
        const fy = 70 + Math.floor((i % 6) / 2) * 230;
        if (i > 0 && i % 6 === 0) doc.addPage();
        try {
          doc.image(foto, fx, fy, { fit: [W / 2 - 8, 220], align: 'center', valign: 'center' });
        } catch {
          // Una foto que pdfkit no lee (p. ej. webp) no bloquea el PDF.
        }
        i++;
      }
    }
    doc.end();
  });
}
