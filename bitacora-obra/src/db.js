/**
 * Base de datos local SQLite (módulo node:sqlite incluido en Node 22.13+ / 24).
 * Archivo: data/obra.db. Sin servidores externos.
 */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { config } from './config.js'

export const db = new DatabaseSync(join(config.dataDir, 'obra.db'))
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')

db.exec(`
CREATE TABLE IF NOT EXISTS obras (
    id INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL,
    cliente TEXT,
    ubicacion TEXT,
    maestro TEXT,
    residente TEXT,
    constructora TEXT,
    fecha_inicio TEXT,
    fecha_fin TEXT,
    descripcion TEXT
);
CREATE TABLE IF NOT EXISTS etapas (
    id INTEGER PRIMARY KEY,
    obra_id INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
    orden INTEGER NOT NULL,
    clave TEXT NOT NULL,
    nombre TEXT NOT NULL,
    peso REAL NOT NULL DEFAULT 10,
    inicio_plan TEXT,
    fin_plan TEXT,
    avance REAL NOT NULL DEFAULT 0,
    actualizado TEXT
);
CREATE TABLE IF NOT EXISTS partes (
    id INTEGER PRIMARY KEY,
    obra_id INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
    fecha TEXT NOT NULL,
    creado_en TEXT NOT NULL,
    origen TEXT NOT NULL,
    remitente TEXT,
    tipo_entrada TEXT,
    transcripcion TEXT,
    datos_json TEXT NOT NULL,
    cambios_json TEXT,
    resumen TEXT,
    motor_ia TEXT,
    motor_transcripcion TEXT,
    audio TEXT
);
CREATE TABLE IF NOT EXISTS fotos (
    id INTEGER PRIMARY KEY,
    obra_id INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
    parte_id INTEGER REFERENCES partes(id) ON DELETE SET NULL,
    archivo TEXT NOT NULL,
    descripcion TEXT,
    remitente TEXT,
    creado_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alertas (
    id INTEGER PRIMARY KEY,
    obra_id INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
    parte_id INTEGER REFERENCES partes(id) ON DELETE SET NULL,
    tipo TEXT NOT NULL,
    severidad TEXT NOT NULL,
    titulo TEXT NOT NULL,
    detalle TEXT,
    clave TEXT,
    estado TEXT NOT NULL DEFAULT 'abierta',
    creado_en TEXT NOT NULL,
    atendida_en TEXT
);
CREATE TABLE IF NOT EXISTS resumenes (
    id INTEGER PRIMARY KEY,
    obra_id INTEGER NOT NULL REFERENCES obras(id) ON DELETE CASCADE,
    desde TEXT,
    hasta TEXT,
    texto TEXT NOT NULL,
    avance REAL,
    fotos_json TEXT,
    estado TEXT NOT NULL DEFAULT 'borrador',
    motor_ia TEXT,
    creado_en TEXT NOT NULL,
    enviado_en TEXT
);
CREATE TABLE IF NOT EXISTS mensajes (
    id INTEGER PRIMARY KEY,
    chat TEXT NOT NULL,
    direccion TEXT NOT NULL,
    tipo TEXT NOT NULL DEFAULT 'texto',
    texto TEXT,
    media TEXT,
    canal TEXT NOT NULL DEFAULT 'simulador',
    creado_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS automatizaciones (
    id INTEGER PRIMARY KEY,
    tipo TEXT NOT NULL,
    nombre TEXT NOT NULL,
    descripcion TEXT,
    activa INTEGER NOT NULL DEFAULT 1,
    hora TEXT,
    dias TEXT,
    destinatario TEXT,
    obra_id INTEGER,
    ultima_ejecucion TEXT,
    proxima_ejecucion TEXT,
    creado_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ejecuciones (
    id INTEGER PRIMARY KEY,
    automatizacion_id INTEGER NOT NULL REFERENCES automatizaciones(id) ON DELETE CASCADE,
    inicio TEXT NOT NULL,
    resultado TEXT NOT NULL,
    detalle TEXT
);
`)

export const ahoraISO = () => new Date().toISOString()

/** Fecha local AAAA-MM-DD (zona horaria del equipo). */
export function fechaLocal(d = new Date()) {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    return z.toISOString().slice(0, 10)
}

export const q = {
    all: (sql, ...p) => db.prepare(sql).all(...p),
    get: (sql, ...p) => db.prepare(sql).get(...p),
    run: (sql, ...p) => db.prepare(sql).run(...p),
}

export function transaccion(fn) {
    db.exec('BEGIN')
    try {
        const r = fn()
        db.exec('COMMIT')
        return r
    } catch (e) {
        db.exec('ROLLBACK')
        throw e
    }
}
