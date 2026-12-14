import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

/**
 * Logotipo del CRM: isotipo (tres barras ascendentes sobre baldosa azul de la marca) y, opcional,
 * el nombre. Va inline como SVG para que herede el color del contexto y no
 * dependa de ninguna descarga externa.
 *
 * El texto se ajusta desde fuera con variables CSS (heredan a través del
 * encapsulamiento): --logotipo-espacio, --logotipo-nombre, --logotipo-sufijo,
 * --logotipo-sufijo-color y --logotipo-sufijo-opacidad. Sin ellas se ve como
 * siempre (sidebar y restablecer).
 */
@Component({
  selector: 'app-logotipo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="logotipo" [class.logotipo--compacto]="!conTexto" [class.logotipo--negocio]="!!nombre">
      @if (logo) {
        <img
          class="logotipo__marca logotipo__imagen"
          [src]="logo"
          [width]="tamano"
          [height]="tamano"
          [alt]="conTexto ? '' : nombre || 'Bizzgrowth CRM'"
        />
      } @else {
      <svg
        class="logotipo__marca"
        [style.width.px]="tamano"
        [style.height.px]="tamano"
        viewBox="0 0 48 48"
        role="img"
        aria-label="Bizzgrowth CRM"
      >
        <rect width="48" height="48" rx="12" fill="#9a3412" />
        <rect x="11" y="26" width="7" height="11" rx="2.5" fill="#ffffff" fill-opacity="0.7" />
        <rect x="20.5" y="19" width="7" height="18" rx="2.5" fill="#ffffff" fill-opacity="0.85" />
        <rect x="30" y="11" width="7" height="26" rx="2.5" fill="#ffffff" />
      </svg>
      }
      @if (conTexto) {
        @if (nombre) {
          <span class="logotipo__texto">
            <span class="logotipo__nombre">{{ nombre }}</span>
            @if (subtitulo) {
              <span class="logotipo__subtitulo">{{ subtitulo }}</span>
            }
          </span>
        } @else {
          <span class="logotipo__texto">
            <span class="logotipo__nombre">Bizzgrowth</span>
            <span class="logotipo__sufijo">CRM</span>
          </span>
        }
      }
    </span>
  `,
  styles: [
    `
      .logotipo {
        display: inline-flex;
        align-items: center;
        gap: var(--logotipo-espacio, 0.625rem);
        color: inherit;
      }
      .logotipo__marca {
        flex: none;
      }
      .logotipo__texto {
        display: flex;
        flex-direction: column;
        line-height: 1.15;
        min-width: 0;
      }
      .logotipo__nombre {
        font-size: var(--logotipo-nombre, 0.9375rem);
        font-weight: 700;
        letter-spacing: 0.01em;
        white-space: nowrap;
      }
      .logotipo__imagen {
        display: block;
        object-fit: contain;
        /* Anillo opcional para que un logo oscuro se distinga sobre la barra oscura. */
        border-radius: 22%;
        box-shadow: var(--logotipo-anillo, none);
      }
      /* Nombre del negocio: puede ser más largo que «Bizzgrowth»; parte en dos líneas antes que cortarse. */
      .logotipo--negocio .logotipo__nombre {
        white-space: normal;
        line-height: 1.2;
      }
      .logotipo__subtitulo {
        margin-top: 0.125rem;
        font-size: var(--logotipo-sufijo, 0.6875rem);
        font-weight: 600;
        line-height: 1.3;
        color: var(--logotipo-subtitulo-color, inherit);
        opacity: var(--logotipo-subtitulo-opacidad, 0.72);
      }
      .logotipo__sufijo {
        font-size: var(--logotipo-sufijo, 0.6875rem);
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--logotipo-sufijo-color, inherit);
        opacity: var(--logotipo-sufijo-opacidad, 0.72);
        white-space: nowrap;
      }
    `,
  ],
})
export class LogotipoComponent {
  /** Lado del isotipo en píxeles. */
  @Input() tamano = 32;
  /** Muestra el nombre junto al isotipo (se oculta en el sidebar plegado). */
  @Input() conTexto = true;
  /** Nombre del negocio (marca por instalación). Sin él, «Bizzgrowth CRM». */
  @Input() nombre: string | null = null;
  /** Línea corta bajo el nombre del negocio. */
  @Input() subtitulo: string | null = null;
  /** Ruta del logo cuadrado del negocio. Sin ella, el isotipo del producto. */
  @Input() logo: string | null = null;
}
