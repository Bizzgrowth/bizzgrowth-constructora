-- El lead (prospecto) del presupuesto de obra: al aprobar, ese lead pasa a «Presupuesto enviado».
ALTER TABLE presupuestos_obra ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES leads(id) ON DELETE SET NULL;
