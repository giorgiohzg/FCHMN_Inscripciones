/**
 * Hora de RELOJ de Santiago ⇄ INSTANTE.
 *
 * Las fechas de inscripción de una competencia son instantes (columna `TIMESTAMP`, guardada en
 * UTC), pero quien las escribe piensa en la hora de Chile: «cierre el 19-12-2026 a las 20:01»
 * significa las 20:01 en Santiago, que en verano (UTC−3) es el instante `2026-12-19T23:01:00Z`.
 *
 * El error que corrige este módulo: el formulario enviaba `2026-12-19T20:01`, un texto SIN zona,
 * y `z.coerce.date` lo interpretaba con la zona DEL PROCESO. Render corre en UTC, así que se
 * guardaba `20:01Z` y la ficha mostraba 17:01. Aquí la zona es siempre explícita
 * (`ZONA_HORARIA_NEGOCIO`) y nada depende de la del servidor ni de la del navegador.
 *
 * CAMBIOS DE HORARIO (reglas del tzdata de `Intl`):
 *   - Al comenzar el horario de verano el reloj salta (en 2026, del 06-09 a las 00:00 a la 01:00):
 *     las horas del salto NO EXISTEN y se rechazan, en vez de moverlas en silencio.
 *   - Al terminar, el reloj retrocede (en 2026, del 05-04 a las 00:00 al 04-04 a las 23:00): las
 *     horas repetidas se resuelven con su PRIMERA ocurrencia, la más temprana.
 */
import { ZONA_HORARIA_NEGOCIO } from "./fecha.util";

/** `AAAA-MM-DDTHH:mm`, con segundos y milisegundos opcionales, y SIN zona: la forma de `<input type="datetime-local">`. */
const HORA_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

const relojSantiago = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_HORARIA_NEGOCIO,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Reloj = { anio: number; mes: number; dia: number; hora: number; minuto: number; segundo: number };

function relojEnSantiago(instante: number): Reloj {
  const partes = relojSantiago.formatToParts(new Date(instante));
  const v = (tipo: Intl.DateTimeFormatPartTypes) => Number(partes.find((p) => p.type === tipo)?.value);
  return { anio: v("year"), mes: v("month"), dia: v("day"), hora: v("hour"), minuto: v("minute"), segundo: v("second") };
}

/** La hora de reloj de Santiago de un instante, escrita como si fuera UTC (para compararla con aritmética simple). */
function relojComoUtc(instante: number): number {
  const r = relojEnSantiago(instante);
  const ms = ((instante % 1000) + 1000) % 1000;
  return Date.UTC(r.anio, r.mes - 1, r.dia, r.hora, r.minuto, r.segundo, ms);
}

export type ConversionHoraLocal = { ok: true; instante: Date } | { ok: false; motivo: "formato" | "inexistente" };

/**
 * `AAAA-MM-DDTHH:mm` (hora de reloj de Santiago) → instante.
 *
 * Se prueban los desfases vigentes alrededor de esa hora (antes, durante y después de un
 * posible cambio) y se queda con los instantes cuyo reloj en Santiago es exactamente el pedido:
 * ninguno = hora inexistente; dos = hora repetida, y gana el más temprano.
 */
export function horaSantiagoAInstante(texto: string): ConversionHoraLocal {
  const m = HORA_LOCAL.exec(texto);
  if (!m) return { ok: false, motivo: "formato" };
  const [anio, mes, dia, hora, minuto, segundo = 0] = m.slice(1, 7).map((x) => (x === undefined ? undefined : Number(x))) as number[];
  const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
  const objetivo = Date.UTC(anio!, mes! - 1, dia!, hora!, minuto!, segundo, ms);
  // Sin `Date` que normalice en silencio: 30-02 o 24:00 no son horas de reloj.
  const comprobacion = new Date(objetivo);
  if (
    comprobacion.getUTCFullYear() !== anio ||
    comprobacion.getUTCMonth() !== mes! - 1 ||
    comprobacion.getUTCDate() !== dia ||
    comprobacion.getUTCHours() !== hora ||
    comprobacion.getUTCMinutes() !== minuto ||
    comprobacion.getUTCSeconds() !== segundo
  ) {
    return { ok: false, motivo: "formato" };
  }
  const DIA_Y_MEDIO = 36 * 60 * 60 * 1000;
  const desfases = new Set([objetivo - DIA_Y_MEDIO, objetivo, objetivo + DIA_Y_MEDIO].map((t) => relojComoUtc(t) - t));
  const candidatos = [...desfases].map((d) => objetivo - d).filter((t) => relojComoUtc(t) === objetivo);
  if (candidatos.length === 0) return { ok: false, motivo: "inexistente" };
  return { ok: true, instante: new Date(Math.min(...candidatos)) };
}

const dos = (n: number) => String(n).padStart(2, "0");

/** Instante → `DD-MM-AAAA HH:mm` en hora de Santiago, para mensajes. */
export function formatearInstanteSantiago(instante: Date): string {
  const r = relojEnSantiago(instante.getTime());
  return `${dos(r.dia)}-${dos(r.mes)}-${r.anio} ${dos(r.hora)}:${dos(r.minuto)}`;
}
