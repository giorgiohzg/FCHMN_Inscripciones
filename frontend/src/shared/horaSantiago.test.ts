/**
 * Hora de Santiago ⇄ instante, con el NAVEGADOR en distintas zonas horarias.
 *
 * Cada bloque cambia `process.env.TZ` (Node lo aplica en caliente) y comprueba primero que el
 * cambio surtió efecto: si no, la prueba fallaría por esa precondición en vez de pasar sin
 * probar nada.
 */
import { describe, it, expect } from "vitest";
import { usarZonaHoraria } from "../test/zonaHoraria";
import { convertirHorasDeInscripcion, formatearDiaSantiago, formatearInstanteSantiago, horaSantiagoAInstante, instanteAHoraSantiago } from "./horaSantiago";

/** Zona del navegador → minutos de `getTimezoneOffset()` el 19-12-2026 (precondición). */
const ZONAS: [string, number][] = [
  ["America/Santiago", 180],
  ["UTC", 0],
  ["Asia/Tokyo", -540],
  ["America/Los_Angeles", 480],
  ["Europe/Madrid", -60],
];

describe.each(ZONAS)("navegador en %s", (zona, desfaseEsperado) => {
  usarZonaHoraria(zona);

  it("precondición: el proceso está de verdad en esa zona", () => {
    expect(new Date("2026-12-19T23:01:00Z").getTimezoneOffset()).toBe(desfaseEsperado);
  });

  it("el caso informado: 19-12-2026 20:01 en Santiago es 2026-12-19T23:01:00Z (verano, UTC−3)", () => {
    expect(horaSantiagoAInstante("2026-12-19T20:01")).toEqual({ ok: true, iso: "2026-12-19T23:01:00.000Z" });
    expect(instanteAHoraSantiago("2026-12-19T23:01:00.000Z")).toBe("2026-12-19T20:01");
    expect(formatearInstanteSantiago("2026-12-19T23:01:00.000Z")).toBe("19-12-2026 20:01");
  });

  it("el valor desplazado (20:01Z) se ve como lo que realmente es: 17:01 en Santiago", () => {
    expect(instanteAHoraSantiago("2026-12-19T20:01:00.000Z")).toBe("2026-12-19T17:01");
    expect(formatearInstanteSantiago("2026-12-19T20:01:00.000Z")).toBe("19-12-2026 17:01");
  });

  it("invierno (UTC−4): 15-07-2026 08:00 → 12:00Z, y de vuelta", () => {
    expect(horaSantiagoAInstante("2026-07-15T08:00")).toEqual({ ok: true, iso: "2026-07-15T12:00:00.000Z" });
    expect(instanteAHoraSantiago("2026-07-15T12:00:00.000Z")).toBe("2026-07-15T08:00");
  });

  it("guardar y volver a abrir devuelve exactamente la hora escrita, en verano e invierno", () => {
    for (const hora of ["2026-12-19T20:01", "2026-07-15T08:00", "2026-01-01T00:00", "2026-12-31T23:59", "2027-03-15T12:30"]) {
      const r = horaSantiagoAInstante(hora);
      expect(r.ok, hora).toBe(true);
      if (r.ok) expect(instanteAHoraSantiago(r.iso), hora).toBe(hora);
    }
  });

  it("inicio del horario de verano: las 00:xx del 06-09-2026 no existen y se rechazan", () => {
    expect(horaSantiagoAInstante("2026-09-06T00:30")).toEqual({ ok: false, motivo: "inexistente" });
    // Justo antes y justo después del salto.
    expect(horaSantiagoAInstante("2026-09-05T23:59")).toEqual({ ok: true, iso: "2026-09-06T03:59:00.000Z" });
    expect(horaSantiagoAInstante("2026-09-06T01:00")).toEqual({ ok: true, iso: "2026-09-06T04:00:00.000Z" });
  });

  it("fin del horario de verano: las 23:xx del 04-04-2026 se repiten y se toma la primera", () => {
    expect(horaSantiagoAInstante("2026-04-04T23:30")).toEqual({ ok: true, iso: "2026-04-05T02:30:00.000Z" });
    expect(horaSantiagoAInstante("2026-04-05T00:30")).toEqual({ ok: true, iso: "2026-04-05T04:30:00.000Z" });
  });

  it("el listado muestra el día de Santiago, no el UTC ni el del navegador", () => {
    // 22:30 del 19 en Santiago = 01:30Z del 20.
    expect(formatearDiaSantiago("2026-12-20T01:30:00.000Z")).toBe("19-12-2026");
  });
});

describe("validación de lo escrito", () => {
  it("rechaza formatos y horas imposibles sin normalizarlas", () => {
    for (const texto of ["", "2026-12-19", "2026-02-30T10:00", "2026-12-19T24:00", "19-12-2026 20:01", "2026-12-19T20:01Z"]) {
      expect(horaSantiagoAInstante(texto), texto).toEqual({ ok: false, motivo: "formato" });
    }
  });

  it("convertirHorasDeInscripcion: null no se envía; la hora inexistente da un mensaje claro", () => {
    expect(convertirHorasDeInscripcion({ inicio: null, fin: "2026-12-19T20:01" })).toEqual({ ok: true, fin: "2026-12-19T23:01:00.000Z" });
    const r = convertirHorasDeInscripcion({ inicio: "2026-09-06T00:15", fin: null });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.mensaje).toMatch(/no existe en Santiago por el cambio al horario de verano/);
    const vacia = convertirHorasDeInscripcion({ inicio: "", fin: "2026-12-19T20:01" });
    expect(vacia).toEqual({ ok: false, mensaje: "Indique la fecha y hora de inicio de inscripción." });
  });
});
