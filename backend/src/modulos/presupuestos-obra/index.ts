import { CasosPresupuestosObra } from './casos-presupuestos-obra';
import { ControladorInternoPresupuestosObra, ControladorPresupuestosObra } from './controlador-presupuestos-obra';

/**
 * Presupuestos de obra por partidas (Constructora Horizonte). La respuesta al contratista por WhatsApp la manda el
 * agente; al aprobar, el CRM manda además el PDF a la conversación de Chatwoot del cliente asociado (`enviarAlCliente`).
 */
export const CONTROLADORES_PRESUPUESTOS_OBRA = [ControladorPresupuestosObra, ControladorInternoPresupuestosObra];
export const PROVEEDORES_PRESUPUESTOS_OBRA = [CasosPresupuestosObra];
