import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { FabricaRol } from '../../comun/contratos';
import { BaseDatos } from '../../nucleo/base-datos';
import type { Contexto } from '../../nucleo/contexto';
import { ErrorNoEncontrado, ErrorReglaNegocio, ErrorValidacion } from '../../nucleo/errores-http';
import { exigirCuenta } from '../exigir';
import { CasosCrm } from '../crm/casos-crm';
import { CasosOrdenes } from '../ordenes/casos-ordenes';
import { CasosPipelineAsesoras } from '../pipeline-asesoras/casos-pipeline-asesoras';
import { BORRADOR_VACIO, type BorradorIa, type PartidaLista, pedirBorrador, transcribir } from './motor-presupuesto';
import { generarPdf, leerEmpresa } from './pdf-presupuesto';

export interface PartidaVista {
  codigo: string;
  descripcion: string;
  unidad: string;
  capitulo: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  servicioId: string;
}

export interface PresupuestoObraVista {
  id: string;
  folio: string;
  clienteId: string | null;
  clienteNombre: string | null;
  obra: string | null;
  estado: 'borrador' | 'aprobado';
  transcripcion: string | null;
  partidas: PartidaVista[];
  preguntas: string[];
  supuestos: string[];
  subtotal: number;
  ivaPct: number;
  iva: number;
  total: number;
  ordenId: string | null;
  ordenNumero: number | null;
  pdfUrl: string | null;
  fotos: number;
  historial: { de: 'contratista' | 'ia'; texto: string; en: string }[];
  creadoEn: string;
  aprobadoEn: string | null;
}

interface Fila {
  id: string;
  cuenta_id: string;
  folio: number;
  cliente_id: string | null;
  cliente_nombre: string | null;
  obra: string | null;
  estado: 'borrador' | 'aprobado';
  transcripcion: string | null;
  borrador: BorradorIa;
  historial: PresupuestoObraVista['historial'];
  fotos: { base64: string; tipo: string }[];
  orden_id: string | null;
  lead_id: string | null;
  orden_numero: number | null;
  tiene_pdf: boolean;
  creado_en: Date;
  aprobado_en: Date | null;
}

interface Entrada {
  clienteId?: string;
  clienteNombre?: string;
  obra?: string;
  texto?: string;
  audioBase64?: string;
  audioTipo?: string;
  fotos?: { base64: string; tipo: string }[];
}

const IVA_PCT = 15;
const ETAPA_PRESUPUESTO = 'presupuesto enviado';
export const folioDe = (n: number) => `P-${String(n).padStart(4, '0')}`;
const ES_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function leerEntrada(cuerpo: unknown): Entrada {
  const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>;
  const texto = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const fotos = Array.isArray(c.fotos)
    ? c.fotos
        .filter((f): f is { base64: string; tipo?: string } => !!f && typeof (f as any).base64 === 'string')
        .slice(0, 10)
        .map(f => ({ base64: f.base64.replace(/^data:[^,]+,/, ''), tipo: typeof f.tipo === 'string' ? f.tipo : 'image/jpeg' }))
    : [];
  const clienteId = texto(c.clienteId, 40);
  if (clienteId && !ES_UUID.test(clienteId)) throw new ErrorValidacion('Revisa el cliente.', [{ campo: 'clienteId', mensaje: 'Id inválido.' }]);
  return {
    clienteId,
    clienteNombre: texto(c.clienteNombre, 160),
    obra: texto(c.obra, 200),
    texto: texto(c.texto, 8000),
    audioBase64: texto(c.audioBase64, 45_000_000)?.replace(/^data:[^,]+,/, ''),
    audioTipo: texto(c.audioTipo, 60),
    fotos,
  };
}

/** Quita «Sra.», «señor», etc. para buscar y crear el cliente por su apellido. */
function partesNombre(nombre: string): { titulo: string | null; resto: string } {
  const m = nombre.trim().match(/^(señora|sra\.?|señor|sr\.?|doña|don|ing\.?|arq\.?)\s+(.+)$/i);
  if (!m) return { titulo: null, resto: nombre.trim() };
  const t = m[1]!.toLowerCase();
  const titulo = t.startsWith('señora') || t.startsWith('sra') || t === 'doña' ? 'Señora' : t.startsWith('ing') ? 'Ingeniero' : t.startsWith('arq') ? 'Arquitecto' : 'Señor';
  return { titulo, resto: m[2]!.trim() };
}

@Injectable()
export class CasosPresupuestosObra {
  private readonly log = new Logger('PresupuestosObra');

  constructor(
    private readonly db: BaseDatos,
    private readonly crm: CasosCrm,
    private readonly ordenes: CasosOrdenes,
    private readonly pipeline: CasosPipelineAsesoras,
  ) {}

  // ---------------------------------------------------------------- consultas

  async listar(contexto: Contexto, clienteId?: string): Promise<PresupuestoObraVista[]> {
    const cuentaId = exigirCuenta(contexto);
    const filtro = clienteId && ES_UUID.test(clienteId) ? clienteId : null;
    const filas = await this.db.query<Fila>(
      `${this.sqlFila()} WHERE p.cuenta_id = $1 AND ($2::uuid IS NULL OR p.cliente_id = $2::uuid) ORDER BY p.creado_en DESC LIMIT 200`,
      [cuentaId, filtro],
    );
    const lista = await this.listaPrecios(cuentaId);
    return filas.rows.map(f => this.vista(f, lista));
  }

  async obtener(contexto: Contexto, id: string): Promise<PresupuestoObraVista> {
    const cuentaId = exigirCuenta(contexto);
    return this.vista(await this.fila(cuentaId, id), await this.listaPrecios(cuentaId));
  }

  async porOrden(contexto: Contexto, ordenId: string): Promise<PresupuestoObraVista> {
    const cuentaId = exigirCuenta(contexto);
    if (!ES_UUID.test(ordenId)) throw new ErrorNoEncontrado();
    const r = await this.db.query<{ id: string }>(`SELECT id FROM presupuestos_obra WHERE cuenta_id = $1 AND orden_id = $2`, [cuentaId, ordenId]);
    if (!r.rows[0]) throw new ErrorNoEncontrado('Esa orden no tiene presupuesto de obra.');
    return this.obtener(contexto, r.rows[0].id);
  }

  async pdf(contexto: Contexto, id: string): Promise<{ nombre: string; contenido: Buffer }> {
    const cuentaId = exigirCuenta(contexto);
    const fila = await this.fila(cuentaId, id);
    const guardado = await this.db.query<{ pdf: Buffer | null }>(`SELECT pdf FROM presupuestos_obra WHERE id = $1`, [id]);
    const contenido = guardado.rows[0]?.pdf ?? (await this.armarPdf(fila, await this.listaPrecios(cuentaId)));
    return { nombre: `${folioDe(fila.folio)}.pdf`, contenido };
  }

  // ---------------------------------------------------------------- acciones

  async crear(contexto: Contexto, cuerpo: unknown, contratistaTelefono: string | null = null): Promise<PresupuestoObraVista> {
    const cuentaId = exigirCuenta(contexto);
    const entrada = leerEntrada(cuerpo);
    const { mensaje, transcripcion } = await this.mensajeDe(entrada);
    if (!mensaje) throw new ErrorValidacion('Describe la obra con texto o una nota de voz.', [{ campo: 'texto', mensaje: 'Obligatorio.' }]);
    const lista = await this.listaPrecios(cuentaId);
    if (!lista.length) throw new ErrorReglaNegocio('No hay partidas en Servicios: carga la lista de precios primero.');
    const empresa = leerEmpresa();
    const borrador = await pedirBorrador({ lista, empresa: empresa.nombre, borrador: null, mensaje, fotos: entrada.fotos?.length ?? 0 });

    let clienteId = entrada.clienteId ?? null;
    let clienteNombre = entrada.clienteNombre ?? (borrador.cliente.nombre || null);
    let leadId: string | null = null;
    if (clienteId) {
      const c = await this.crm.obtenerCliente(contexto, clienteId);
      clienteNombre = `${c.nombres} ${c.primerApellido}`.trim();
    } else if (clienteNombre) {
      const lead = await this.buscarLead(contexto, clienteNombre);
      if (lead?.clienteId) clienteId = lead.clienteId;
      else if (lead) leadId = lead.id;
      else clienteId = await this.buscarOCrearCliente(contexto, clienteNombre, borrador.cliente.telefono);
      if (lead) clienteNombre = lead.nombre;
    }

    const id = randomUUID();
    const ahora = new Date().toISOString();
    const historial = [
      { de: 'contratista' as const, texto: mensaje, en: ahora },
      { de: 'ia' as const, texto: borrador.respuesta || 'Armé el borrador.', en: ahora },
    ];
    await this.db.query(
      `INSERT INTO presupuestos_obra (id, cuenta_id, cliente_id, cliente_nombre, obra, transcripcion, borrador, historial, fotos, contratista_telefono, lead_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11)`,
      [
        id, cuentaId, clienteId, clienteNombre,
        entrada.obra ?? (borrador.obra.titulo || null),
        transcripcion, JSON.stringify(borrador), JSON.stringify(historial), JSON.stringify(entrada.fotos ?? []), contratistaTelefono, leadId,
      ],
    );
    return this.vista(await this.fila(cuentaId, id), lista);
  }

  async mensaje(contexto: Contexto, id: string, cuerpo: unknown): Promise<PresupuestoObraVista> {
    const cuentaId = exigirCuenta(contexto);
    const fila = await this.fila(cuentaId, id);
    if (fila.estado !== 'borrador') throw new ErrorReglaNegocio('El presupuesto ya está aprobado.');
    const entrada = leerEntrada(cuerpo);
    const { mensaje, transcripcion } = await this.mensajeDe(entrada);
    if (!mensaje && !entrada.fotos?.length) throw new ErrorValidacion('Escribe o graba la corrección.', [{ campo: 'texto', mensaje: 'Obligatorio.' }]);
    const lista = await this.listaPrecios(cuentaId);
    const fotos = [...(fila.fotos ?? []), ...(entrada.fotos ?? [])];
    const borrador = await pedirBorrador({
      lista,
      empresa: leerEmpresa().nombre,
      borrador: { ...BORRADOR_VACIO, ...fila.borrador },
      mensaje: mensaje || 'Adjunto fotos de la obra.',
      fotos: entrada.fotos?.length ?? 0,
    });
    const ahora = new Date().toISOString();
    const historial = [
      ...(fila.historial ?? []),
      { de: 'contratista' as const, texto: mensaje || `(${entrada.fotos?.length} foto(s))`, en: ahora },
      { de: 'ia' as const, texto: borrador.respuesta || 'Actualicé el borrador.', en: ahora },
    ];
    await this.db.query(
      `UPDATE presupuestos_obra SET borrador = $2::jsonb, historial = $3::jsonb, fotos = $4::jsonb,
              transcripcion = CASE WHEN $5::text IS NULL THEN transcripcion ELSE concat_ws(E'\n\n', transcripcion, $5::text) END
        WHERE id = $1`,
      [id, JSON.stringify(borrador), JSON.stringify(historial), JSON.stringify(fotos), transcripcion],
    );
    return this.vista(await this.fila(cuentaId, id), lista);
  }

  async aprobar(contexto: Contexto, id: string): Promise<PresupuestoObraVista> {
    const cuentaId = exigirCuenta(contexto);
    const fila = await this.fila(cuentaId, id);
    const lista = await this.listaPrecios(cuentaId);
    if (fila.estado === 'aprobado') return this.vista(fila, lista);
    const vista = this.vista(fila, lista);
    if (!vista.partidas.length) throw new ErrorReglaNegocio('El borrador no tiene partidas.');

    let clienteId = fila.cliente_id;
    if (!clienteId && fila.lead_id) {
      clienteId = await this.clienteNuevo(contexto, fila.cliente_nombre || 'Cliente de obra', '');
      await this.db.query(`UPDATE presupuestos_obra SET cliente_id = $2 WHERE id = $1`, [id, clienteId]);
    }
    if (!clienteId) {
      clienteId = await this.buscarOCrearCliente(contexto, fila.cliente_nombre || 'Cliente de obra', fila.borrador.cliente?.telefono ?? '');
      await this.db.query(`UPDATE presupuestos_obra SET cliente_id = $2 WHERE id = $1`, [id, clienteId]);
    }
    const orden = await this.ordenes.crear(contexto, {
      clienteId,
      notas: `Presupuesto de obra ${vista.folio}${vista.obra ? ` · ${vista.obra}` : ''}`,
      items: vista.partidas.map(p => ({ servicioId: p.servicioId, cantidad: p.cantidad })),
    });
    const emitida = await this.ordenes.emitir(contexto, orden.id);
    if (emitida.totalCop !== undefined && emitida.totalCop !== vista.subtotal) {
      this.log.warn(`La orden ${emitida.numero} suma ${emitida.totalCop} y el presupuesto ${vista.subtotal}: cambió un precio del catálogo.`);
    }
    await this.db.query(`UPDATE presupuestos_obra SET estado = 'aprobado', aprobado_en = now(), orden_id = $2 WHERE id = $1`, [id, orden.id]);
    const aprobada = await this.fila(cuentaId, id);
    const pdf = await this.armarPdf(aprobada, lista);
    await this.db.query(`UPDATE presupuestos_obra SET pdf = $2 WHERE id = $1`, [id, pdf]);
    await this.moverAPresupuestoEnviado(contexto, cuentaId, clienteId, fila.lead_id);
    return this.vista(await this.fila(cuentaId, id), lista);
  }

  // ---------------------------------------------------------------- ruta del contratista (WhatsApp)

  /**
   * Un turno del contratista por WhatsApp: «Aprobar» aprueba el borrador abierto; otro mensaje lo continúa o, si no
   * hay uno abierto, crea uno nuevo. Devuelve la vista y el texto que el agente responde.
   */
  async turnoContratista(cuerpo: unknown): Promise<{ vista: PresupuestoObraVista; respuesta: string; pdfBase64?: string; pdfNombre?: string }> {
    const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>;
    const telefono = String(c.telefono ?? '').replace(/\D/g, '');
    if (!telefono) throw new ErrorValidacion('Falta el teléfono del contratista.', [{ campo: 'telefono', mensaje: 'Obligatorio.' }]);
    const contexto = await this.contextoDeServicio();
    const cuentaId = contexto.cuentaId!;
    const abierto = await this.db.query<{ id: string }>(
      `SELECT id FROM presupuestos_obra WHERE cuenta_id = $1 AND contratista_telefono = $2 AND estado = 'borrador' ORDER BY creado_en DESC LIMIT 1`,
      [cuentaId, telefono],
    );
    const texto = typeof c.texto === 'string' ? c.texto.trim() : '';
    const panel = (process.env.HORIZONTE_PANEL_URL || process.env.PANEL_URL || 'http://localhost:3200').replace(/\/$/, '');
    if (abierto.rows[0] && /^\s*(aprobar|apruebo|aprobado|ok aprobar)\b/i.test(texto)) {
      const vista = await this.aprobar(contexto, abierto.rows[0].id);
      const pdfUrl = `${panel}/panel/presupuestos-obra?id=${vista.id}`;
      const pdf = await this.pdf(contexto, vista.id);
      const alCliente = await this.enviarAlCliente(contexto, abierto.rows[0].id, vista, pdf);
      return {
        vista,
        pdfBase64: pdf.contenido.toString('base64'),
        pdfNombre: pdf.nombre,
        respuesta: `Listo, presupuesto ${vista.folio} por $${vista.total.toFixed(2)} creado (orden #${vista.ordenNumero}). PDF: ${pdfUrl}` +
          (alCliente ? `\nTambién se lo envié a ${alCliente} por WhatsApp.` : '\nNo encontré el WhatsApp del cliente: envíeselo usted.'),
      };
    }
    const vista = abierto.rows[0]
      ? await this.mensaje(contexto, abierto.rows[0].id, cuerpo)
      : await this.crear(contexto, cuerpo, telefono);
    return { vista, respuesta: this.resumenWhatsapp(vista) };
  }

  /**
   * Manda el PDF aprobado al WhatsApp del cliente (el lead o cliente asociado), en su conversación de Chatwoot, con un
   * mensaje personalizado. Sale con el usuario técnico de envío (`CHATWOOT_TOKEN_ENVIO`, no cuenta como asesora) y, si no
   * es miembro de la línea, con el de administración. Devuelve el nombre del cliente si salió, o `null`. Nunca lanza.
   */
  async enviarAlCliente(contexto: Contexto, id: string, vista: PresupuestoObraVista, pdf: { contenido: Buffer; nombre: string }): Promise<string | null> {
    const url = (process.env.CHATWOOT_URL ?? '').trim().replace(/\/+$/, '');
    const cuenta = (process.env.CHATWOOT_CUENTA_ID ?? '').trim();
    const tokens = [process.env.CHATWOOT_TOKEN_ENVIO, process.env.CHATWOOT_TOKEN].map(t => (t ?? '').trim()).filter(Boolean);
    if (!url || !cuenta || !tokens.length) return null;
    try {
      const fila = await this.fila(contexto.cuentaId!, id);
      let telefono = '';
      let nombre = vista.clienteNombre ?? '';
      if (fila.lead_id) {
        const leads = await this.crm.listarLeads(contexto, '50');
        const lead = leads.items.find(l => l.id === fila.lead_id);
        if (lead) { telefono = lead.telefono ?? ''; nombre = (lead.nombre ?? nombre).replace(/\s*\(.*?\)\s*/g, ' ').trim(); }
      }
      if (!telefono && fila.cliente_id) telefono = (await this.crm.obtenerCliente(contexto, fila.cliente_id)).telefono ?? '';
      const digitos = telefono.replace(/\D/g, '').slice(-10);
      if (digitos.length < 7) return null;
      const base = `${url}/api/v1/accounts/${cuenta}`;
      const leer = async <T>(ruta: string): Promise<T> => {
        const r = await fetch(`${base}${ruta}`, { headers: { api_access_token: tokens[tokens.length - 1]! }, signal: AbortSignal.timeout(10_000) });
        if (!r.ok) throw new Error(`Chatwoot respondió ${r.status} en ${ruta.split('?')[0]}`);
        return (await r.json()) as T;
      };
      const contactos = await leer<{ payload?: { id: number; phone_number?: string | null }[] }>(`/contacts/search?q=${digitos}`);
      const contacto = (contactos.payload ?? []).find(c => (c.phone_number ?? '').replace(/\D/g, '').endsWith(digitos));
      if (!contacto) return null;
      const convs = await leer<{ payload?: { id: number; last_activity_at?: number }[] }>(`/contacts/${contacto.id}/conversations`);
      const conv = [...(convs.payload ?? [])].sort((a, b) => (b.last_activity_at ?? 0) - (a.last_activity_at ?? 0))[0];
      if (!conv) return null;
      const apellido = nombre.split(/\s+/).filter(Boolean).slice(-1)[0] ?? '';
      const trato = /\b(se[ñn]ora|sra\.?)\s/i.test(fila.transcripcion ?? '') ? `Sra. ${apellido}`
        : /\b(se[ñn]or|sr\.?)\s/i.test(fila.transcripcion ?? '') ? `Sr. ${apellido}` : nombre.split(/\s+/)[0] || '';
      const total = vista.total.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const texto = `Hola${trato ? ` ${trato}` : ''}, como quedamos en la visita, le envío el presupuesto ${vista.folio}` +
        `${vista.obra ? ` de ${vista.obra.charAt(0).toLowerCase()}${vista.obra.slice(1)}` : ''}: total $${total} con IVA incluido. ` +
        'Si quiere ajustar algún material o tiene dudas, me escribe por aquí. Constructora Horizonte.';
      let ultimoError = '';
      for (const token of tokens) {
        const formulario = new FormData();
        formulario.append('message_type', 'outgoing');
        formulario.append('content', texto);
        formulario.append('attachments[]', new Blob([new Uint8Array(pdf.contenido) as unknown as BlobPart], { type: 'application/pdf' }), pdf.nombre);
        const r = await fetch(`${base}/conversations/${conv.id}/messages`, {
          method: 'POST', headers: { api_access_token: token }, body: formulario, signal: AbortSignal.timeout(15_000),
        });
        if (r.ok) {
          this.log.log(`Presupuesto ${vista.folio} enviado al cliente en la conversación ${conv.id}.`);
          return nombre || 'el cliente';
        }
        ultimoError = `Chatwoot respondió ${r.status}`;
        if (![401, 403, 404].includes(r.status)) break;
      }
      throw new Error(ultimoError);
    } catch (error) {
      this.log.warn(`No se envió el presupuesto ${vista.folio} al cliente: ${(error as Error).message}`);
      return null;
    }
  }

  resumenWhatsapp(v: PresupuestoObraVista): string {
    const ultima = [...v.historial].reverse().find(h => h.de === 'ia')?.texto ?? '';
    const lineas = v.partidas.map(p => `• ${p.codigo} ${p.descripcion.slice(0, 50)}: ${p.cantidad} ${p.unidad} = $${p.subtotal}`);
    const partes = [
      ultima,
      `*Borrador ${v.folio}*${v.clienteNombre ? ` · ${v.clienteNombre}` : ''}${v.obra ? ` · ${v.obra}` : ''}`,
      lineas.join('\n'),
      `Subtotal $${v.subtotal.toFixed(2)} + IVA ${v.ivaPct} % $${v.iva.toFixed(2)} = *Total $${v.total.toFixed(2)}*`,
    ];
    if (v.preguntas.length) partes.push(`Preguntas:\n${v.preguntas.map(p => `• ${p}`).join('\n')}`);
    partes.push('Responda con las correcciones o escriba «Aprobar».');
    return partes.filter(Boolean).join('\n\n');
  }

  // ---------------------------------------------------------------- apoyo

  private async mensajeDe(entrada: Entrada): Promise<{ mensaje: string; transcripcion: string | null }> {
    let transcripcion: string | null = null;
    if (entrada.audioBase64) {
      try {
        transcripcion = await transcribir(Buffer.from(entrada.audioBase64, 'base64'), entrada.audioTipo ?? 'audio/ogg');
      } catch (error) {
        this.log.warn(`No se pudo transcribir la nota de voz: ${(error as Error).message}`);
        if (!entrada.texto) throw new ErrorReglaNegocio('No pudimos transcribir la nota de voz. Inténtalo de nuevo o escribe el texto.');
      }
    }
    const mensaje = [entrada.obra ? `Obra: ${entrada.obra}` : '', entrada.clienteNombre ? `Cliente: ${entrada.clienteNombre}` : '', transcripcion ?? '', entrada.texto ?? '']
      .filter(Boolean)
      .join('\n');
    return { mensaje, transcripcion };
  }

  /** La lista de precios = los servicios cuya descripción empieza con «Código X · Unidad Y · Capítulo Z». */
  private async listaPrecios(cuentaId: string): Promise<PartidaLista[]> {
    const r = await this.db.query<{ id: string; codigo: string; nombre: string; categoria: string; descripcion_publica: string; precio_referencia_cop: number }>(
      `SELECT id, codigo, nombre, categoria, descripcion_publica, precio_referencia_cop FROM servicios
        WHERE cuenta_id = $1 AND activo AND descripcion_publica LIKE 'Código %' ORDER BY codigo`,
      [cuentaId],
    );
    return r.rows.map(s => {
      const unidad = s.descripcion_publica.match(/Unidad\s+([^·]+)/)?.[1]?.trim() ?? 'u';
      const capitulo = s.descripcion_publica.match(/Capítulo\s+([^·]+)/)?.[1]?.trim() ?? s.categoria;
      return { servicioId: s.id, codigo: s.codigo.toUpperCase(), descripcion: s.nombre, unidad, capitulo, precio: Number(s.precio_referencia_cop) };
    });
  }

  private sqlFila(): string {
    return `SELECT p.id, p.cuenta_id, p.folio, p.cliente_id, p.cliente_nombre, p.obra, p.estado, p.transcripcion, p.borrador, p.historial,
                   p.fotos, p.orden_id, p.lead_id, o.numero AS orden_numero, (p.pdf IS NOT NULL) AS tiene_pdf, p.creado_en, p.aprobado_en
              FROM presupuestos_obra p LEFT JOIN ordenes_servicio o ON o.id = p.orden_id`;
  }

  private async fila(cuentaId: string, id: string): Promise<Fila> {
    if (!ES_UUID.test(id)) throw new ErrorNoEncontrado();
    const r = await this.db.query<Fila>(`${this.sqlFila()} WHERE p.cuenta_id = $1 AND p.id = $2`, [cuentaId, id]);
    if (!r.rows[0]) throw new ErrorNoEncontrado('No encontramos ese presupuesto.');
    return r.rows[0];
  }

  private vista(f: Fila, lista: PartidaLista[]): PresupuestoObraVista {
    const porCodigo = new Map(lista.map(p => [p.codigo, p]));
    const partidas: PartidaVista[] = [];
    for (const p of f.borrador?.partidas ?? []) {
      const l = porCodigo.get(p.codigo);
      if (!l) continue;
      const cantidad = Math.max(1, Math.ceil(Number(p.cantidad) || 0));
      partidas.push({
        codigo: l.codigo, descripcion: l.descripcion, unidad: l.unidad, capitulo: l.capitulo,
        cantidad, precioUnitario: l.precio, subtotal: cantidad * l.precio, servicioId: l.servicioId,
      });
    }
    const subtotal = partidas.reduce((a, p) => a + p.subtotal, 0);
    const iva = Math.round(subtotal * IVA_PCT) / 100;
    const pendientes = (f.borrador?.pendientes_de_precio ?? []).map(p => `Sin precio en la lista: ${p.descripcion} (${p.cantidad} ${p.unidad})`);
    return {
      id: f.id,
      folio: folioDe(f.folio),
      clienteId: f.cliente_id,
      clienteNombre: f.cliente_nombre,
      obra: f.obra,
      estado: f.estado,
      transcripcion: f.transcripcion,
      partidas,
      preguntas: f.estado === 'aprobado' ? [] : f.borrador?.preguntas ?? [],
      supuestos: [...(f.borrador?.supuestos ?? []), ...pendientes],
      subtotal,
      ivaPct: IVA_PCT,
      iva,
      total: Math.round((subtotal + iva) * 100) / 100,
      ordenId: f.orden_id,
      ordenNumero: f.orden_numero,
      pdfUrl: `/api/presupuestos-obra/${f.id}/pdf`,
      fotos: (f.fotos ?? []).length,
      historial: f.historial ?? [],
      creadoEn: new Date(f.creado_en).toISOString(),
      aprobadoEn: f.aprobado_en ? new Date(f.aprobado_en).toISOString() : null,
    };
  }

  private armarPdf(f: Fila, lista: PartidaLista[]): Promise<Buffer> {
    const v = this.vista(f, lista);
    return generarPdf(leerEmpresa(), {
      folio: v.folio,
      fecha: f.aprobado_en ? new Date(f.aprobado_en) : new Date(),
      clienteNombre: v.clienteNombre ?? '',
      obra: v.obra ?? '',
      partidas: v.partidas,
      supuestos: v.supuestos,
      subtotal: v.subtotal,
      ivaPct: v.ivaPct,
      iva: v.iva,
      total: v.total,
      fotos: (f.fotos ?? []).map(x => Buffer.from(x.base64, 'base64')),
    });
  }

  private async buscarOCrearCliente(contexto: Contexto, nombre: string, telefono: string): Promise<string> {
    const { titulo, resto } = partesNombre(nombre);
    const encontrados = await this.crm.listarClientes(contexto, resto, '5');
    if (encontrados.items[0]) return encontrados.items[0].id;
    return this.clienteNuevo(contexto, nombre, telefono);
  }

  /** El lead más reciente cuyo nombre contiene el apellido dictado («señora López» → «Gabriela López»). */
  private async buscarLead(contexto: Contexto, nombre: string): Promise<{ id: string; nombre: string; clienteId: string | null } | null> {
    const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const { resto } = partesNombre(nombre);
    const palabras = plano(resto).split(/\s+/).filter((w) => w.length > 2);
    if (!palabras.length) return null;
    try {
      const leads = await this.crm.listarLeads(contexto, '50');
      const lead = leads.items.find((l) => palabras.every((w) => plano(l.nombre ?? '').includes(w)));
      return lead ? { id: lead.id, nombre: lead.nombre.replace(/\s*\(.*?\)\s*/g, ' ').trim(), clienteId: lead.clienteId } : null;
    } catch (error) {
      this.log.warn(`No se buscaron leads: ${(error as Error).message}`);
      return null;
    }
  }

  private async clienteNuevo(contexto: Contexto, nombre: string, telefono: string): Promise<string> {
    const { titulo, resto } = partesNombre(nombre);
    const palabras = resto.split(/\s+/).filter(Boolean);
    const nombres = palabras.length > 1 ? palabras.slice(0, -1).join(' ') : titulo ?? 'Cliente';
    const primerApellido = palabras.length > 1 ? palabras[palabras.length - 1]! : palabras[0] ?? 'Obra';
    // El CRM exige celular: si no se dictó uno válido, queda uno provisional marcado en las notas.
    const dictado = telefono.replace(/\D/g, '');
    const provisional = `3009${String(Date.now()).slice(-6)}`;
    const intentar = (tel: string, nota: string | undefined) =>
      this.crm.crearCliente(contexto, { nombres, primerApellido, telefono: tel, canalOrigen: 'local', notasComerciales: nota });
    try {
      if (/^3\d{9}$/.test(dictado)) return (await intentar(dictado, 'Creado desde un presupuesto de obra.')).id;
    } catch {
      // cae al provisional
    }
    return (await intentar(provisional, `Creado desde un presupuesto de obra (${nombre}). Teléfono provisional: actualízalo.`)).id;
  }

  /** Lleva al cliente a la etapa «Presupuesto enviado» con el caso del tablero, para que corran sus automatizaciones. */
  private async moverAPresupuestoEnviado(contexto: Contexto, cuentaId: string, clienteId: string, leadId: string | null = null): Promise<void> {
    try {
      const etapas = await this.db.query<{ etapa_id: string; pipeline_id: string; tipo_persona: string }>(
        `SELECT e.id AS etapa_id, p.id AS pipeline_id, p.tipo_persona FROM pipeline_etapas e JOIN pipelines p ON p.id = e.pipeline_id
          WHERE p.cuenta_id = $1 AND p.activo AND lower(btrim(e.nombre)) = $2
          ORDER BY (p.tipo_persona = 'cliente') DESC, p.orden`,
        [cuentaId, ETAPA_PRESUPUESTO],
      );
      for (const destino of etapas.rows) {
        let persona: { tipo: 'cliente' | 'lead'; id: string } | null = null;
        if (destino.tipo_persona === 'cliente') persona = { tipo: 'cliente', id: clienteId };
        else if (leadId) persona = { tipo: 'lead', id: leadId };
        else {
          // Pipeline de leads: el lead de ese cliente (convertido, o con el mismo teléfono).
          const lead = await this.db.query<{ id: string }>(
            `SELECT l.id FROM leads l WHERE l.cuenta_id = $1 AND (l.cliente_id = $2
                OR l.telefono_hash = (SELECT c.telefono_hash FROM clientes c WHERE c.id = $2))
              ORDER BY l.creado_en DESC LIMIT 1`,
            [cuentaId, clienteId],
          );
          if (lead.rows[0]) persona = { tipo: 'lead', id: lead.rows[0].id };
        }
        if (!persona) continue;
        await this.pipeline.mover(contexto, destino.pipeline_id, { persona, etapaId: destino.etapa_id });
        return;
      }
    } catch (error) {
      this.log.warn(`No se movió el cliente a «Presupuesto enviado»: ${(error as Error).message}`);
    }
  }

  /** Contexto de la ruta interna (WhatsApp del contratista): actúa como la persona dueña del negocio. */
  private async contextoDeServicio(): Promise<Contexto> {
    const email = (process.env.HORIZONTE_ACTOR_EMAIL || process.env.SEED_OWNER_EMAIL || 'carlos@horizonte-obras.com').toLowerCase();
    const r = await this.db.query<{ id: string; nombre_completo: string; email: string; rol: string; cuenta_id: string | null; estado: string }>(
      `SELECT id, nombre_completo, email, rol, cuenta_id, estado FROM usuarios
        WHERE estado = 'activo' ORDER BY (lower(email) = $1) DESC, (cuenta_id IS NOT NULL) DESC, creado_en LIMIT 1`,
      [email],
    );
    const u = r.rows[0];
    if (!u) throw new ErrorReglaNegocio('No hay un usuario del negocio para registrar el presupuesto.');
    // Un usuario de plataforma no tiene cuenta propia: trabaja en el negocio activo más antiguo (instalación de uno).
    const cuentaId = u.cuenta_id ?? (await this.db.query<{ id: string }>(`SELECT id FROM cuentas WHERE estado = 'activa' ORDER BY creado_en LIMIT 1`)).rows[0]?.id;
    if (!cuentaId) throw new ErrorReglaNegocio('No hay un negocio activo.');
    return {
      solicitudId: randomUUID(),
      actor: { id: u.id, rol: u.rol as never, cuentaId: u.cuenta_id, email: u.email, nombreCompleto: u.nombre_completo, estado: u.estado },
      cuentaId,
      rol: FabricaRol.desde(u.rol as never),
    };
  }
}
