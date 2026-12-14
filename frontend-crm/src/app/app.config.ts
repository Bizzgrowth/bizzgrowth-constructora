import { ApplicationConfig, LOCALE_ID, importProvidersFrom, provideZoneChangeDetection } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEsCO from '@angular/common/locales/es-CO';
import { MAT_DATE_LOCALE } from '@angular/material/core';
import {
  HTTP_INTERCEPTORS,
  HttpClient,
  provideHttpClient,
  withFetch,
  withInterceptors,
  withInterceptorsFromDi,
} from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { routes } from './app.routes';
import { SpinnerInterceptor } from './core/interceptors/spinner/spinner.interceptor';
import { SpinnerService } from './core/shared/services/spinner.service';
import { abortSignalInterceptor } from './core/interceptors/abort-signal.interceptor';
import { tokenInterceptor } from './core/interceptors/token.interceptor';

const cargadorTraducciones: (http: HttpClient) => TranslateHttpLoader = (http: HttpClient) =>
  new TranslateHttpLoader(http, './assets/i18n/', '.json');

// Español latinoamericano en toda la aplicación: fechas, números y el calendario
// de Material. Sin esto el selector de fecha salía en inglés («S M T W T F S»,
// «9/24/2026») dentro de un panel que está todo en español.
registerLocaleData(localeEsCO);

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'es-CO' },
    { provide: MAT_DATE_LOCALE, useValue: 'es-CO' },
    provideAnimations(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes),
    SpinnerService,
    provideHttpClient(
      withFetch(),
      withInterceptorsFromDi(),
      withInterceptors([abortSignalInterceptor, tokenInterceptor]),
    ),
    { provide: HTTP_INTERCEPTORS, useClass: SpinnerInterceptor, multi: true },
    importProvidersFrom([
      TranslateModule.forRoot({
        defaultLanguage: 'es',
        loader: {
          provide: TranslateLoader,
          useFactory: cargadorTraducciones,
          deps: [HttpClient],
        },
      }),
    ]),
    importProvidersFrom(MatSnackBarModule),
  ],
};
