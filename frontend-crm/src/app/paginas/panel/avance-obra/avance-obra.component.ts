import { DecimalPipe } from '@angular/common';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { catchError, of, timeout } from 'rxjs';
import { BITACORA_API, OBRAS_EN_CURSO } from '../../../core/configuracion/obras';
import { IconoComponent } from '../../../core/shared/components/icono/icono.component';

/** Fotos de la bitácora, servidas por el nginx del panel (`/obra-fotos/` → bitácora `/fotos/`). */
const FOTOS = '/obra-fotos/';

interface Foto { url: string; archivo: string }
interface Etapa { clave: string; nombre: string; inicio_plan: string; fin_plan: string; avance: number; esperado: number; estado: string }
interface Parte {
  id: number;
  fecha: string;
  creado_en: string;
  remitente: string;
  transcripcion: string | null;
  resumen: string | null;
  datos?: {
    actividades?: { descripcion: string; etapa?: string }[];
    avance_etapas?: { clave?: string; porcentaje?: number }[];
    personal?: { total?: number; detalle?: { rol: string; cantidad: number }[] };
    materiales_usados?: { material: string; cantidad: string | number | null }[];
    materiales_faltantes?: { material: string; detalle?: string }[];
  };
  fotos?: Foto[];
}
interface Alerta { id: number; parte_id: number | null; titulo: string; detalle: string; estado: string; severidad: string; creado_en: string }
interface Tablero {
  obra: { nombre: string; cliente: string; ubicacion: string; maestro: string; residente: string; fecha_fin: string };
  avanceGlobal: number;
  avanceEsperadoGlobal: number;
  etapas: Etapa[];
  partes: Parte[];
  alertas: Alerta[];
}

const ESTADO: Record<string, string> = { terminada: 'Terminada', en_curso: 'En curso', atrasada: 'Atrasada', pendiente: 'Por empezar', por_empezar: 'Por empezar' };
const MES = new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'short' });
const LARGA = new Intl.DateTimeFormat('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
const HORA = new Intl.DateTimeFormat('es-EC', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Guayaquil' });

/**
 * «Obras»: cómo va la obra de un vistazo, con las fotos de los partes diarios de la bitácora del maestro.
 * Portada con el avance en palabras, el parte de hoy, alertas con su foto, etapas como pasos y el muro de partes.
 */
@Component({
  selector: 'app-avance-obra',
  standalone: true,
  imports: [IconoComponent, DecimalPipe],
  templateUrl: './avance-obra.component.html',
  styleUrl: './avance-obra.component.scss',
})
export class AvanceObraComponent {
  private http = new HttpClient(inject(HttpBackend));
  readonly config = OBRAS_EN_CURSO[0]!;
  readonly t = signal<Tablero | null>(null);
  readonly fallo = signal(false);
  readonly ampliada = signal<string | null>(null);

  readonly hoy = computed(() => this.t()?.partes[0] ?? null);
  readonly portada = computed(() => {
    const p = this.t()?.partes.find(x => x.fotos?.length);
    return p ? this.foto(p.fotos![0]!) : null;
  });
  readonly diferencia = computed(() => {
    const t = this.t();
    return t ? Math.round(t.avanceGlobal - t.avanceEsperadoGlobal) : 0;
  });
  readonly alertas = computed(() => (this.t()?.alertas ?? []).filter(a => a.estado === 'abierta'));
  readonly muro = computed(() => (this.t()?.partes ?? []).slice(0, 8));

  constructor() {
    this.http
      .get<Tablero>(`${BITACORA_API}obras/${this.config.idBitacora}/tablero`)
      .pipe(timeout(8000), catchError(() => of(null)))
      .subscribe(t => (t && Array.isArray(t.etapas) ? this.t.set(t) : this.fallo.set(true)));
  }

  foto(f: Foto): string {
    return FOTOS + encodeURIComponent(f.archivo);
  }
  fotoDeParte(id: number | null): string | null {
    const p = this.t()?.partes.find(x => x.id === id);
    // La última foto del parte suele ser la del problema (las bolsas de cemento, el material que falta).
    return p?.fotos?.length ? this.foto(p.fotos[p.fotos.length - 1]!) : null;
  }
  /** La foto más reciente de un parte que movió esa etapa. */
  fotoDeEtapa(e: Etapa): string | null {
    if (e.estado === 'pendiente' || e.estado === 'por_empezar') return null;
    // Primero el parte que hizo trabajo de esa etapa (no lo que solo quedó previsto para mañana); si no, el que la movió.
    const partes = (this.t()?.partes ?? []).filter(x => x.fotos?.length);
    const p =
      partes.find(x => x.datos?.actividades?.some(a => a.etapa === e.nombre && !/previst|mañana/i.test(a.descripcion))) ??
      partes.find(x => x.datos?.avance_etapas?.some(a => a.clave === e.clave));
    return p ? this.foto(p.fotos![0]!) : null;
  }
  estado(e: Etapa): string {
    return ESTADO[e.estado] ?? e.estado;
  }
  claseEstado(e: Etapa): string {
    return e.estado === 'por_empezar' ? 'pendiente' : e.estado;
  }
  motivoAtraso(e: Etapa): string {
    return `Va en ${Math.round(e.avance)} % y a esta fecha debía ir en ${Math.round(e.esperado)} %.`;
  }
  /** Lo que contó el maestro, en pocas líneas: el resumen del parte o su nota de voz recortada. */
  relato(p: Parte): string {
    const texto = (p.resumen || p.transcripcion || '').trim();
    return texto.length > 320 ? `${texto.slice(0, 317).trimEnd()}…` : texto;
  }
  queSeHizo(p: Parte): string {
    const a = p.datos?.actividades?.map(x => x.descripcion).filter(Boolean) ?? [];
    return a.length ? a.slice(0, 2).join('. ') + '.' : this.relato(p);
  }
  personal(p: Parte): string {
    const d = p.datos?.personal;
    if (!d?.total) return 'Sin dato';
    const detalle = (d.detalle ?? []).map(x => `${x.cantidad} ${x.rol}${x.cantidad > 1 && !x.rol.endsWith('s') ? 's' : ''}`).join(', ');
    return detalle ? `${d.total} personas: ${detalle}` : `${d.total} personas`;
  }
  usados(p: Parte): string {
    const m = p.datos?.materiales_usados ?? [];
    return m.length ? m.map(x => (x.cantidad ? `${x.material} (${x.cantidad})` : x.material)).join(', ') : 'Sin dato';
  }
  faltantes(p: Parte): string {
    const m = p.datos?.materiales_faltantes ?? [];
    return m.length ? m.map(x => x.material).join(', ') : 'Nada pendiente';
  }
  fecha(iso: string | undefined): string {
    if (!iso) return '';
    return MES.format(new Date(`${iso.slice(0, 10)}T12:00:00`));
  }
  fechaLarga(iso: string): string {
    const t = LARGA.format(new Date(`${iso.slice(0, 10)}T12:00:00`));
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  hora(iso: string): string {
    return HORA.format(new Date(iso));
  }
  quien(p: Parte | undefined): string {
    const m = this.t()?.obra.maestro?.replace(/^Maestro\s+/i, '') ?? 'el maestro';
    return !p || p.remitente === 'maestro' ? m : p.remitente;
  }
  parteDe(id: number | null): Parte | undefined {
    return this.t()?.partes.find(x => x.id === id);
  }
}
