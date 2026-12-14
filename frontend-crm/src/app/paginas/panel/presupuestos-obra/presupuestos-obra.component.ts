import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { Subject, catchError, debounceTime, distinctUntilChanged, of, switchMap } from 'rxjs';
import type { ClienteVista } from '@bizzgrowth-crm/contratos';
import { BadgeEstadoComponent } from '../../../core/shared/components/badge-estado/badge-estado.component';
import { CabeceraPaginaComponent } from '../../../core/shared/components/cabecera-pagina/cabecera-pagina.component';
import { CargandoMarcaComponent } from '../../../core/shared/components/cargando-marca/cargando-marca.component';
import { IconoComponent } from '../../../core/shared/components/icono/icono.component';
import { esErrorApi } from '../../../core/shared/services/api.service';
import { ClientesService } from '../../../core/shared/services/clientes.service';
import { NotificadorService } from '../../../core/shared/services/notificador.service';
import {
  PresupuestosObraService,
  aBase64,
  abrirPdf,
  comoLista,
  type EntradaPresupuestoObra,
  type PartidaPresupuestoObra,
  type PresupuestoObraVista,
} from '../../../core/shared/services/presupuestos-obra.service';
import { dolares, fechaNegocio, nombreCompleto, telefonoLegible } from '../../../core/shared/utilidades/formato';

/** Un capítulo de la hoja: sus partidas y lo que suman. */
export interface CapituloPresupuesto {
  nombre: string;
  partidas: PartidaPresupuestoObra[];
  subtotal: number;
}

/** Agrupa las partidas por capítulo, en el orden en que aparece cada uno. */
export function agruparPorCapitulo(partidas: readonly PartidaPresupuestoObra[]): CapituloPresupuesto[] {
  const capitulos = new Map<string, CapituloPresupuesto>();
  for (const partida of partidas) {
    const nombre = partida.capitulo?.trim() || 'Otros trabajos';
    const capitulo = capitulos.get(nombre) ?? { nombre, partidas: [], subtotal: 0 };
    capitulo.partidas.push(partida);
    capitulo.subtotal += partida.subtotal ?? 0;
    capitulos.set(nombre, capitulo);
  }
  return [...capitulos.values()];
}

interface FotoLocal {
  archivo: File;
  url: string;
}

type Trabajo = 'generar' | 'responder' | 'aprobar';

/** Tipos de audio que el navegador sabe grabar, del preferido al de respaldo. */
const TIPOS_AUDIO = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg'];
const FOTOS_MAXIMAS = 10;
/** Cada cuántos segundos avanza el paso que se muestra mientras la IA trabaja. */
const SEGUNDOS_POR_PASO = 14;

/**
 * Presupuestos de obra.
 *
 * Al salir de la visita, el contratista elige al cliente, graba lo que vio (o sube el audio), adjunta fotos y pide
 * el borrador. La IA arma las partidas con la lista de precios del negocio, pregunta lo que falta y deja anotados
 * los supuestos. Al aprobar, el presupuesto se vuelve una orden del CRM y su PDF.
 */
@Component({
  selector: 'app-presupuestos-obra',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    FormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    RouterLink,
    TranslateModule,
    BadgeEstadoComponent,
    CabeceraPaginaComponent,
    CargandoMarcaComponent,
    IconoComponent,
  ],
  templateUrl: './presupuestos-obra.component.html',
  styleUrl: './presupuestos-obra.component.scss',
})
export class PresupuestosObraComponent {
  private servicio = inject(PresupuestosObraService);
  private clientes = inject(ClientesService);
  private notificador = inject(NotificadorService);
  private destruir = inject(DestroyRef);
  private ruta = inject(ActivatedRoute);

  //**** Lista ****//
  readonly lista = signal<PresupuestoObraVista[]>([]);
  readonly cargandoLista = signal(true);
  readonly errorLista = signal(false);

  //**** Presupuesto abierto ****//
  readonly actual = signal<PresupuestoObraVista | null>(null);
  readonly capitulos = computed(() => agruparPorCapitulo(this.actual()?.partidas ?? []));

  //**** Lo que escribe el contratista ****//
  readonly busqueda = signal('');
  readonly resultados = signal<ClienteVista[]>([]);
  readonly cliente = signal<ClienteVista | null>(null);
  readonly obra = signal('');
  readonly texto = signal('');
  readonly audio = signal<Blob | null>(null);
  readonly audioUrl = signal<string | null>(null);
  readonly fotos = signal<FotoLocal[]>([]);
  readonly fotosMaximas = FOTOS_MAXIMAS;

  //**** Grabación ****//
  readonly grabando = signal(false);
  readonly segundos = signal(0);
  readonly sinMicrofono = signal(false);
  private grabadora: MediaRecorder | null = null;
  private pistas: Blob[] = [];
  private reloj: ReturnType<typeof setInterval> | null = null;

  //**** Trabajo de la IA ****//
  readonly trabajando = signal<Trabajo | null>(null);
  readonly paso = signal(0);
  readonly pasos = signal<string[]>([]);
  readonly error = signal('');
  private relojPasos: ReturnType<typeof setInterval> | null = null;

  readonly hayEntrada = computed(() => !!this.texto().trim() || !!this.audio() || this.fotos().length > 0);
  readonly puedeGenerar = computed(
    () => this.hayEntrada() && (!!this.cliente() || this.busqueda().trim().length > 1) && !this.trabajando() && !this.grabando(),
  );

  private readonly teclas = new Subject<string>();

  constructor() {
    this.teclas
      .pipe(
        debounceTime(280),
        distinctUntilChanged(),
        switchMap(texto =>
          texto.trim().length < 2
            ? of({ items: [] as ClienteVista[], siguienteCursor: null })
            : this.clientes.listar(texto, 10).pipe(catchError(() => of({ items: [] as ClienteVista[], siguienteCursor: null }))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(lista => this.resultados.set(lista.items));

    this.cargarLista();
    // Enlace desde WhatsApp: `/panel/presupuestos-obra?id=<id>` abre ese presupuesto.
    const id = this.ruta.snapshot.queryParamMap.get('id');
    if (id) {
      this.servicio.obtener(id).subscribe({
        next: vista => this.actual.set(vista),
        error: () => this.error.set('No encontramos ese presupuesto. Elige uno de la lista o crea uno nuevo.'),
      });
    }
    this.destruir.onDestroy(() => {
      this.detenerRelojes();
      this.grabadora?.stream.getTracks().forEach(p => p.stop());
      this.limpiarEntrada();
    });
  }

  //**** Lista ****//

  cargarLista(): void {
    this.errorLista.set(false);
    this.servicio.listar().subscribe({
      next: respuesta => {
        this.lista.set(comoLista(respuesta));
        this.cargandoLista.set(false);
      },
      error: () => {
        this.cargandoLista.set(false);
        this.errorLista.set(true);
      },
    });
  }

  abrir(presupuesto: PresupuestoObraVista): void {
    if (this.trabajando()) return;
    this.limpiarEntrada();
    this.error.set('');
    this.actual.set(presupuesto);
    // La vista de la lista puede venir resumida: se pide completa.
    this.servicio.obtener(presupuesto.id).subscribe({
      next: completo => {
        if (this.actual()?.id === completo.id) this.actual.set(completo);
      },
      error: () => undefined,
    });
  }

  nuevo(): void {
    if (this.trabajando()) return;
    this.actual.set(null);
    this.limpiarEntrada();
    this.cliente.set(null);
    this.busqueda.set('');
    this.obra.set('');
    this.error.set('');
  }

  //**** Cliente ****//

  alEscribir(valor: string): void {
    this.busqueda.set(valor);
    const elegido = this.cliente();
    if (elegido && valor === nombreCompleto(elegido)) return;
    this.cliente.set(null);
    this.teclas.next(valor);
  }

  elegir(cliente: ClienteVista): void {
    this.cliente.set(cliente);
    this.busqueda.set(nombreCompleto(cliente));
  }

  nombre(cliente: ClienteVista): string {
    return nombreCompleto(cliente);
  }

  telefono(valor: string): string {
    return telefonoLegible(valor);
  }

  //**** Nota de voz ****//

  async grabar(): Promise<void> {
    if (this.grabando()) return;
    this.sinMicrofono.set(false);
    try {
      const flujo = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tipo = TIPOS_AUDIO.find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
      this.grabadora = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
      this.pistas = [];
      this.grabadora.ondataavailable = evento => {
        if (evento.data.size) this.pistas.push(evento.data);
      };
      this.grabadora.onstop = () => {
        flujo.getTracks().forEach(p => p.stop());
        const blob = new Blob(this.pistas, { type: (this.grabadora?.mimeType || tipo || 'audio/webm').split(';')[0] });
        this.ponerAudio(blob);
      };
      this.grabadora.start();
      this.segundos.set(0);
      this.grabando.set(true);
      this.reloj = setInterval(() => this.segundos.update(s => s + 1), 1000);
    } catch {
      this.sinMicrofono.set(true);
    }
  }

  detener(): void {
    if (!this.grabando()) return;
    this.grabando.set(false);
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
    this.grabadora?.stop();
  }

  subirAudio(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    entrada.value = '';
    if (!archivo) return;
    if (!archivo.type.startsWith('audio/')) {
      this.error.set('Ese archivo no es de audio. Sube una nota de voz (por ejemplo .ogg, .webm, .m4a o .mp3).');
      return;
    }
    this.ponerAudio(archivo);
  }

  quitarAudio(): void {
    const url = this.audioUrl();
    if (url) URL.revokeObjectURL(url);
    this.audio.set(null);
    this.audioUrl.set(null);
  }

  private ponerAudio(blob: Blob): void {
    this.quitarAudio();
    this.audio.set(blob);
    this.audioUrl.set(URL.createObjectURL(blob));
  }

  duracion(segundos: number): string {
    return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`;
  }

  //**** Fotos ****//

  subirFotos(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivos = Array.from(entrada.files ?? []).filter(a => a.type.startsWith('image/'));
    entrada.value = '';
    const libres = FOTOS_MAXIMAS - this.fotos().length;
    if (archivos.length > libres) this.notificador.aviso(`Se adjuntan hasta ${FOTOS_MAXIMAS} fotos por envío.`);
    this.fotos.update(lista => [...lista, ...archivos.slice(0, Math.max(libres, 0)).map(archivo => ({ archivo, url: URL.createObjectURL(archivo) }))]);
  }

  quitarFoto(indice: number): void {
    const foto = this.fotos()[indice];
    if (foto) URL.revokeObjectURL(foto.url);
    this.fotos.update(lista => lista.filter((_, i) => i !== indice));
  }

  //**** Enviar ****//

  async generar(): Promise<void> {
    if (!this.puedeGenerar()) return;
    const entrada = await this.armarEntrada();
    const cliente = this.cliente();
    this.empezar('generar', entrada);
    this.servicio
      .crear({
        ...entrada,
        clienteId: cliente?.id,
        clienteNombre: cliente ? nombreCompleto(cliente) : this.busqueda().trim(),
        obra: this.obra().trim() || undefined,
      })
      .subscribe({
        next: vista => {
          this.terminar();
          this.limpiarEntrada();
          this.actual.set(vista);
          this.lista.update(lista => [vista, ...lista.filter(p => p.id !== vista.id)]);
        },
        error: fallo => this.fallar(fallo, 'No pudimos generar el borrador. Revisa la conexión e inténtalo de nuevo; lo que grabaste sigue aquí.'),
      });
  }

  async responder(): Promise<void> {
    const actual = this.actual();
    if (!actual || !this.hayEntrada() || this.trabajando() || this.grabando()) return;
    const entrada = await this.armarEntrada();
    this.empezar('responder', entrada);
    this.servicio.responder(actual.id, entrada).subscribe({
      next: vista => {
        this.terminar();
        this.limpiarEntrada();
        this.reemplazar(vista);
      },
      error: fallo => this.fallar(fallo, 'No pudimos enviar la respuesta. Inténtalo de nuevo; tu respuesta sigue aquí.'),
    });
  }

  aprobar(): void {
    const actual = this.actual();
    if (!actual || this.trabajando()) return;
    this.empezar('aprobar', {});
    this.servicio.aprobar(actual.id).subscribe({
      next: vista => {
        this.terminar();
        this.reemplazar(vista);
        this.notificador.exito(`Presupuesto ${vista.folio} aprobado.`);
      },
      error: fallo => this.fallar(fallo, 'No pudimos aprobar el presupuesto. Inténtalo de nuevo en un momento.'),
    });
  }

  verPdf(presupuesto: PresupuestoObraVista): void {
    this.servicio.pdf(presupuesto.id).subscribe({
      next: blob => abrirPdf(blob),
      error: () => {
        if (presupuesto.pdfUrl) window.open(presupuesto.pdfUrl, '_blank');
        else this.notificador.aviso('El PDF todavía no está listo. Vuelve a intentarlo en un momento.');
      },
    });
  }

  private async armarEntrada(): Promise<EntradaPresupuestoObra> {
    const entrada: EntradaPresupuestoObra = {};
    const texto = this.texto().trim();
    if (texto) entrada.texto = texto;
    const audio = this.audio();
    if (audio) {
      entrada.audioBase64 = await aBase64(audio);
      entrada.audioTipo = audio.type || 'audio/webm';
    }
    if (this.fotos().length) {
      entrada.fotos = await Promise.all(this.fotos().map(async f => ({ base64: await aBase64(f.archivo), tipo: f.archivo.type || 'image/jpeg' })));
    }
    return entrada;
  }

  private empezar(trabajo: Trabajo, entrada: EntradaPresupuestoObra): void {
    this.error.set('');
    const pasos: string[] = [];
    if (trabajo === 'aprobar') {
      pasos.push('Creando la orden en el CRM…', 'Preparando el PDF del presupuesto…');
    } else {
      if (entrada.audioBase64) pasos.push('Transcribiendo nota de voz…');
      if (entrada.fotos?.length) pasos.push(entrada.fotos.length === 1 ? 'Revisando la foto…' : `Revisando las ${entrada.fotos.length} fotos…`);
      pasos.push(trabajo === 'generar' ? 'Armando partidas con tu lista de precios…' : 'Ajustando las partidas con tu respuesta…');
      pasos.push('Calculando IVA y total…');
    }
    this.pasos.set(pasos);
    this.paso.set(0);
    this.trabajando.set(trabajo);
    this.relojPasos = setInterval(() => this.paso.update(p => Math.min(p + 1, pasos.length - 1)), SEGUNDOS_POR_PASO * 1000);
  }

  private terminar(): void {
    this.trabajando.set(null);
    this.detenerRelojes();
  }

  private fallar(fallo: unknown, respaldo: string): void {
    this.terminar();
    this.error.set(esErrorApi(fallo) && fallo.estado !== 404 && fallo.estado !== 0 && fallo.mensaje ? fallo.mensaje : respaldo);
  }

  private reemplazar(vista: PresupuestoObraVista): void {
    this.actual.set(vista);
    this.lista.update(lista => (lista.some(p => p.id === vista.id) ? lista.map(p => (p.id === vista.id ? vista : p)) : [vista, ...lista]));
  }

  private detenerRelojes(): void {
    if (this.relojPasos) clearInterval(this.relojPasos);
    if (this.reloj) clearInterval(this.reloj);
    this.relojPasos = null;
    this.reloj = null;
  }

  private limpiarEntrada(): void {
    this.quitarAudio();
    this.fotos().forEach(f => URL.revokeObjectURL(f.url));
    this.fotos.set([]);
    this.texto.set('');
  }

  //**** Formato ****//

  dinero(valor: number | null | undefined): string {
    return dolares(valor ?? 0);
  }

  cantidad(valor: number): string {
    return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(valor ?? 0);
  }

  fecha(iso: string | null): string {
    return iso ? fechaNegocio(iso) : '';
  }

  estado(p: PresupuestoObraVista): string {
    return p.estado === 'aprobado' ? 'Aprobado' : 'Borrador';
  }

  tono(p: PresupuestoObraVista): 'neutro' | 'exito' {
    return p.estado === 'aprobado' ? 'exito' : 'neutro';
  }
}
