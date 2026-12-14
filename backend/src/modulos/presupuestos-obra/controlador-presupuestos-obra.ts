import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Contexto } from '../../nucleo/contexto';
import { Permiso, Publico } from '../../nucleo/decoradores';
import { GuardiaServicio } from '../../nucleo/guardia-servicio';
import { CasosPresupuestosObra } from './casos-presupuestos-obra';

type Peticion = { contexto: Contexto };

/** `/api/presupuestos-obra`: presupuestos por partidas armados por la IA. Mismo permiso que las órdenes. */
@Controller('presupuestos-obra')
export class ControladorPresupuestosObra {
  constructor(private readonly casos: CasosPresupuestosObra) {}

  @Get()
  @Permiso('orden:leer')
  listar(@Req() p: Peticion, @Query('clienteId') clienteId?: string) {
    return this.casos.listar(p.contexto, clienteId);
  }

  @Post()
  @Permiso('orden:leer')
  crear(@Req() p: Peticion, @Body() cuerpo: unknown) {
    return this.casos.crear(p.contexto, cuerpo);
  }

  /** Va antes de `:id` para que «por-orden» no se lea como un id. */
  @Get('por-orden/:ordenId')
  @Permiso('orden:leer')
  porOrden(@Req() p: Peticion, @Param('ordenId') ordenId: string) {
    return this.casos.porOrden(p.contexto, ordenId);
  }

  @Get(':id')
  @Permiso('orden:leer')
  uno(@Req() p: Peticion, @Param('id') id: string) {
    return this.casos.obtener(p.contexto, id);
  }

  @Post(':id/mensajes')
  @HttpCode(200)
  @Permiso('orden:leer')
  mensaje(@Req() p: Peticion, @Param('id') id: string, @Body() cuerpo: unknown) {
    return this.casos.mensaje(p.contexto, id, cuerpo);
  }

  @Post(':id/aprobar')
  @HttpCode(200)
  @Permiso('orden:leer')
  aprobar(@Req() p: Peticion, @Param('id') id: string) {
    return this.casos.aprobar(p.contexto, id);
  }

  @Get(':id/pdf')
  @Permiso('orden:leer')
  async pdf(
    @Req() p: Peticion,
    @Param('id') id: string,
    @Res() res: { setHeader(nombre: string, valor: string): void; send(cuerpo: Buffer): void },
  ) {
    const { nombre, contenido } = await this.casos.pdf(p.contexto, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombre}"`);
    res.send(contenido);
  }
}

/**
 * Ruta interna del agente: el WhatsApp del contratista (`HORIZONTE_CONTRATISTAS`). Con el token de servicio.
 * Cuerpo: `{telefono, texto?, audioBase64?, audioTipo?, fotos?}` → `{vista, respuesta}`.
 */
@Controller('interno/agente/presupuestos-obra')
@Publico()
@UseGuards(GuardiaServicio)
export class ControladorInternoPresupuestosObra {
  constructor(private readonly casos: CasosPresupuestosObra) {}

  @Post('turno')
  @HttpCode(200)
  turno(@Body() cuerpo: unknown) {
    return this.casos.turnoContratista(cuerpo);
  }
}
