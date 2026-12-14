import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';
import { marcaNegocio } from './app/core/configuracion/marca-negocio';

// Pestaña con la marca de la instalación (BIZZ_CONFIG.marca.nombre). Sin ella queda el <title> de index.html.
// Va aquí y no en un <script> de index.html: la CSP del panel (nginx.conf) no deja scripts en línea.
const marca = marcaNegocio();
if (marca) document.title = marca.nombre;

bootstrapApplication(AppComponent, appConfig).catch((err) =>
  console.error(err)
);
