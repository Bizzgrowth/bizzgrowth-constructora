import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { ApiService } from './api.service';

export type EstadoPresupuestoObra = 'borrador' | 'aprobado';

export interface PartidaPresupuestoObra {
  codigo: string;
  descripcion: string;
  unidad: string;
  capitulo: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  servicioId: string | null;
}

export interface MensajePresupuestoObra {
  de: 'contratista' | 'ia';
  texto: string;
  en: string;
}

export interface PresupuestoObraVista {
  id: string;
  folio: string;
  clienteId: string | null;
  clienteNombre: string | null;
  obra: string | null;
  estado: EstadoPresupuestoObra;
  transcripcion: string | null;
  partidas: PartidaPresupuestoObra[];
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
  historial: MensajePresupuestoObra[];
  creadoEn: string;
  aprobadoEn: string | null;
}

export interface FotoAdjunta {
  base64: string;
  tipo: string;
}

/** Lo que manda el contratista: nota de voz, fotos y texto, todo opcional salvo que haya algo. */
export interface EntradaPresupuestoObra {
  texto?: string;
  audioBase64?: string;
  audioTipo?: string;
  fotos?: FotoAdjunta[];
}

export interface NuevoPresupuestoObra extends EntradaPresupuestoObra {
  clienteId?: string;
  clienteNombre?: string;
  obra?: string;
}

/**
 * Presupuestos de obra: el contratista sale de la visita, graba lo que vio y la IA arma las partidas con la lista
 * de precios del negocio. Generar y responder tardan (transcripción y armado): esas peticiones van sin el velo
 * global, porque la pantalla enseña su propio progreso.
 */
@Injectable({ providedIn: 'root' })
export class PresupuestosObraService {
  private api = inject(ApiService);
  private http = inject(HttpClient);

  listar(clienteId?: string): Observable<PresupuestoObraVista[] | { items: PresupuestoObraVista[] }> {
    return this.api.get<PresupuestoObraVista[] | { items: PresupuestoObraVista[] }>('presupuestos-obra', { clienteId });
  }

  obtener(id: string): Observable<PresupuestoObraVista> {
    return this.api.get<PresupuestoObraVista>(`presupuestos-obra/${id}`);
  }

  crear(datos: NuevoPresupuestoObra): Observable<PresupuestoObraVista> {
    return this.api.post<PresupuestoObraVista>('presupuestos-obra', datos, { sinVelo: true });
  }

  responder(id: string, datos: EntradaPresupuestoObra): Observable<PresupuestoObraVista> {
    return this.api.post<PresupuestoObraVista>(`presupuestos-obra/${id}/mensajes`, datos, { sinVelo: true });
  }

  aprobar(id: string): Observable<PresupuestoObraVista> {
    return this.api.post<PresupuestoObraVista>(`presupuestos-obra/${id}/aprobar`, {}, { sinVelo: true });
  }

  /** El presupuesto de una orden; la API responde 404 cuando la orden no nació de un presupuesto. */
  porOrden(ordenId: string): Observable<PresupuestoObraVista> {
    return this.api.get<PresupuestoObraVista>(`presupuestos-obra/por-orden/${ordenId}`, undefined, { sinVelo: true });
  }

  /** El PDF pasa por el mismo cliente HTTP (con la sesión) y se abre como archivo en otra pestaña. */
  pdf(id: string): Observable<Blob> {
    return this.http.get(`${environment.apiUrl}presupuestos-obra/${id}/pdf`, { responseType: 'blob' });
  }
}

/** La lista puede llegar como arreglo o como `{items}`: la pantalla siempre recibe un arreglo. */
export function comoLista(respuesta: PresupuestoObraVista[] | { items: PresupuestoObraVista[] } | null | undefined): PresupuestoObraVista[] {
  if (!respuesta) return [];
  return Array.isArray(respuesta) ? respuesta : (respuesta.items ?? []);
}

/** Lee un archivo como base64 sin el prefijo `data:...;base64,`. */
export function aBase64(archivo: Blob): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result).split(',')[1] ?? '');
    lector.onerror = () => rechazar(lector.error);
    lector.readAsDataURL(archivo);
  });
}

/** Abre un PDF (blob) en otra pestaña. */
export function abrirPdf(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
