/**
 * Fechas y horas de INSCRIPCIÓN en la interfaz: siempre en hora de America/Santiago.
 *
 * El servidor guarda y devuelve instantes en UTC (`"2026-12-19T23:01:00.000Z"`). Quien administra
 * escribe y lee hora de Chile: esas mismas 23:01 UTC son las 20:01 del 19-12-2026 en Santiago
 * (verano, UTC−3).
 *
 * Lo que corrige este módulo:
 *   - Recortar el texto ISO (`slice(0, 16)`) ponía en el formulario la hora UTC (23:01) como si
 *     fuera de Chile.
 *   - Enviar el texto de `<input type="datetime-local">` sin zona dejaba que el servidor lo
 *     interpretara con la suya (UTC).
 *   - `toLocaleString("es-CL")` sin `timeZone` mostraba la hora de la zona del NAVEGADOR.
 *
 * Aquí la zona es explícita y nada depende de la del navegador. La misma regla vive en el
 * servidor (`backend/src/shared/horaNegocio.util.ts`): una hora que no existe por el cambio al
 * horario de verano se rechaza, y una hora repetida al volver al de invierno se toma en su
 * PRIMERA ocurrencia.
 */

const ZONA = "America/Santiago";

/** `AAAA-MM-DDTHH:mm` (y segundos opcionales), SIN zona: la forma de `<input type="datetime-local">`. */
const HORA_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

const relojSantiago = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Reloj = { anio: string; mes: string; dia: string; hora: string; minuto: string; segundo: string };

function reloj(instante: number): Reloj {
  const partes = relojSantiago.formatToParts(new Date(instante));
  const v = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? "";
  return { anio: v("year"), mes: v("month"), dia: v("day"), hora: v("hour"), minuto: v("minute"), segundo: v("second") };
}

function relojComoUtc(instante: number): number {
  const r = reloj(instante);
  return Date.UTC(Number(r.anio), Number(r.mes) - 1, Number(r.dia), Number(r.hora), Number(r.minuto), Number(r.segundo));
}

function milisegundos(iso: string): number | null {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Instante ISO → `AAAA-MM-DDTHH:mm` en hora de Santiago, para `<input type="datetime-local">`. */
export function instanteAHoraSantiago(iso: string): string {
  const t = milisegundos(iso);
  if (t === null) return "";
  const r = reloj(t);
  return `${r.anio}-${r.mes}-${r.dia}T${r.hora}:${r.minuto}`;
}

export type ConversionHoraSantiago = { ok: true; iso: string } | { ok: false; motivo: "formato" | "inexistente" };

/**
 * `AAAA-MM-DDTHH:mm` (hora de reloj de Santiago) → instante ISO en UTC, con `Z`.
 *
 * Se prueban los desfases vigentes alrededor de esa hora y se queda con los instantes cuyo reloj en
 * Santiago es exactamente el escrito: ninguno = hora inexistente; dos = hora repetida, gana el más
 * temprano.
 */
export function horaSantiagoAInstante(texto: string): ConversionHoraSantiago {
  const m = HORA_LOCAL.exec(texto);
  if (!m) return { ok: false, motivo: "formato" };
  const [anio, mes, dia, hora, minuto] = m.slice(1, 6).map(Number) as [number, number, number, number, number];
  const segundo = m[6] ? Number(m[6]) : 0;
  const objetivo = Date.UTC(anio, mes - 1, dia, hora, minuto, segundo);
  const c = new Date(objetivo);
  if (c.getUTCFullYear() !== anio || c.getUTCMonth() !== mes - 1 || c.getUTCDate() !== dia || c.getUTCHours() !== hora || c.getUTCMinutes() !== minuto) {
    return { ok: false, motivo: "formato" };
  }
  const DIA_Y_MEDIO = 36 * 60 * 60 * 1000;
  const desfases = new Set([objetivo - DIA_Y_MEDIO, objetivo, objetivo + DIA_Y_MEDIO].map((t) => relojComoUtc(t) - t));
  const candidatos = [...desfases].map((d) => objetivo - d).filter((t) => relojComoUtc(t) === objetivo);
  if (candidatos.length === 0) return { ok: false, motivo: "inexistente" };
  return { ok: true, iso: new Date(Math.min(...candidatos)).toISOString() };
}

/** Instante ISO → `DD-MM-AAAA HH:mm` en hora de Santiago. */
export function formatearInstanteSantiago(iso: string): string {
  const t = milisegundos(iso);
  if (t === null) return iso;
  const r = reloj(t);
  return `${r.dia}-${r.mes}-${r.anio} ${r.hora}:${r.minuto}`;
}

/** Instante ISO → `DD-MM-AAAA`: el día que es en Santiago. */
export function formatearDiaSantiago(iso: string): string {
  const t = milisegundos(iso);
  if (t === null) return iso;
  const r = reloj(t);
  return `${r.dia}-${r.mes}-${r.anio}`;
}

/**
 * Convierte las dos horas de inscripción del formulario y devuelve el mensaje para la persona si
 * alguna no se puede usar. `null` en una entrada = no se envía (la conserva el servidor).
 */
export function convertirHorasDeInscripcion(
  horas: { inicio: string | null; fin: string | null }
): { ok: true; inicio?: string; fin?: string } | { ok: false; mensaje: string } {
  const salida: { inicio?: string; fin?: string } = {};
  for (const [clave, texto, nombre] of [
    ["inicio", horas.inicio, "inicio"],
    ["fin", horas.fin, "fin"],
  ] as const) {
    if (texto === null) continue;
    const r = horaSantiagoAInstante(texto);
    if (!r.ok) {
      return {
        ok: false,
        mensaje:
          r.motivo === "inexistente"
            ? `La hora de ${nombre} de inscripción (${texto.replace("T", " ")}) no existe en Santiago por el cambio al horario de verano. Elija otra hora.`
            : `Indique la fecha y hora de ${nombre} de inscripción.`,
      };
    }
    salida[clave] = r.iso;
  }
  return { ok: true, ...salida };
}
