-- Presupuestos de obra por partidas (Constructora Horizonte): borrador armado por la IA desde una nota de voz,
-- texto o fotos del contratista; al aprobarse genera una orden del CRM y su PDF.
CREATE SEQUENCE IF NOT EXISTS presupuestos_obra_folio START 133;

CREATE TABLE IF NOT EXISTS presupuestos_obra (
  id uuid PRIMARY KEY,
  cuenta_id uuid NOT NULL REFERENCES cuentas(id) ON DELETE CASCADE,
  folio integer NOT NULL DEFAULT nextval('presupuestos_obra_folio'),
  cliente_id uuid REFERENCES clientes(id) ON DELETE SET NULL,
  cliente_nombre varchar(160),
  obra varchar(200),
  estado varchar(12) NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'aprobado')),
  transcripcion text,
  borrador jsonb NOT NULL DEFAULT '{}'::jsonb,
  historial jsonb NOT NULL DEFAULT '[]'::jsonb,
  fotos jsonb NOT NULL DEFAULT '[]'::jsonb,
  contratista_telefono varchar(20),
  orden_id uuid REFERENCES ordenes_servicio(id) ON DELETE SET NULL,
  pdf bytea,
  creado_en timestamptz NOT NULL DEFAULT now(),
  aprobado_en timestamptz,
  UNIQUE (cuenta_id, folio)
);

CREATE INDEX IF NOT EXISTS presupuestos_obra_cuenta_idx ON presupuestos_obra (cuenta_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS presupuestos_obra_contratista_idx ON presupuestos_obra (cuenta_id, contratista_telefono, estado);
