/**
 * Fechas y horas de INSCRIPCIÓN: hora de America/Santiago ⇄ instante, sin depender de la zona
 * del servidor.
 *
 * El caso real: el formulario enviaba `2026-12-19T20:01` sin zona, `z.coerce.date` lo leía con la
 * zona del proceso (UTC en Render) y se guardaba `20:01Z`, que en Santiago son las 17:01.
 *
 * Cada bloque cambia `process.env.TZ` (Node lo aplica en caliente) y comprueba primero que el
 * cambio surtió efecto, para que la prueba no pase sin probar nada.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { formatearInstanteSantiago, horaSantiagoAInstante } from "../src/shared/horaNegocio.util";
import {
  competitionCreateSchema,
  competitionUpdateSchema,
  duplicateCompetitionSchema,
} from "../src/modules/competitions/competitions.schemas";

const BASE = { name: "Campeonato de Prueba", ageCutoffDate: "2026-12-31", maxIndividualEventsPerSwimmer: 5 };
const iso = (d: unknown) => (d as Date).toISOString();

const ZONAS: [string, number][] = [
  ["UTC", 0],
  ["America/Santiago", 180],
  ["Asia/Tokyo", -540],
  ["America/Los_Angeles", 480],
];

describe.each(ZONAS)("servidor en %s", (zona, desfaseEsperado) => {
  let previa: string | undefined;
  beforeAll(() => {
    previa = process.env.TZ;
    process.env.TZ = zona;
  });
  afterAll(() => {
    if (previa === undefined) delete process.env.TZ;
    else process.env.TZ = previa;
  });

  it("precondición: el proceso está de verdad en esa zona", () => {
    expect(new Date("2026-12-19T23:01:00Z").getTimezoneOffset()).toBe(desfaseEsperado);
  });

  it("verano (UTC−3): 19-12-2026 20:01 → 2026-12-19T23:01:00Z", () => {
    const r = horaSantiagoAInstante("2026-12-19T20:01");
    expect(r.ok && r.instante.toISOString()).toBe("2026-12-19T23:01:00.000Z");
    expect(formatearInstanteSantiago(new Date("2026-12-19T23:01:00Z"))).toBe("19-12-2026 20:01");
  });

  it("invierno (UTC−4): 15-07-2026 08:00 → 12:00Z", () => {
    const r = horaSantiagoAInstante("2026-07-15T08:00");
    expect(r.ok && r.instante.toISOString()).toBe("2026-07-15T12:00:00.000Z");
  });

  it("inicio del verano: 06-09-2026 00:30 no existe; fin del verano: 04-04-2026 23:30 se repite y gana la primera", () => {
    expect(horaSantiagoAInstante("2026-09-06T00:30")).toEqual({ ok: false, motivo: "inexistente" });
    const repetida = horaSantiagoAInstante("2026-04-04T23:30");
    expect(repetida.ok && repetida.instante.toISOString()).toBe("2026-04-05T02:30:00.000Z");
  });

  it("alta: la hora sin zona es de Santiago; un instante con zona se respeta", () => {
    const sinZona = competitionCreateSchema.parse({
      ...BASE,
      registrationStartAt: "2026-12-01T09:00",
      registrationEndAt: "2026-12-19T20:01",
    });
    expect(iso(sinZona.registrationStartAt)).toBe("2026-12-01T12:00:00.000Z");
    expect(iso(sinZona.registrationEndAt)).toBe("2026-12-19T23:01:00.000Z");

    const conZona = competitionCreateSchema.parse({
      ...BASE,
      registrationStartAt: "2026-12-01T12:00:00.000Z",
      registrationEndAt: "2026-12-19T20:01:00-03:00",
    });
    expect(iso(conZona.registrationStartAt)).toBe("2026-12-01T12:00:00.000Z");
    expect(iso(conZona.registrationEndAt)).toBe("2026-12-19T23:01:00.000Z");
  });

  it("edición: omitir las fechas no las toca; enviarlas las convierte", () => {
    const sinFechas = competitionUpdateSchema.parse({ name: "Otro nombre" });
    expect(sinFechas.registrationStartAt).toBeUndefined();
    expect(sinFechas.registrationEndAt).toBeUndefined();
    const conFin = competitionUpdateSchema.parse({ registrationEndAt: "2026-12-19T20:01" });
    expect(iso(conFin.registrationEndAt)).toBe("2026-12-19T23:01:00.000Z");
  });

  it("duplicación: mismas reglas", () => {
    const d = duplicateCompetitionSchema.parse({
      name: "Copia de prueba",
      registrationStartAt: "2026-07-15T08:00",
      registrationEndAt: "2026-12-19T23:01:00Z",
    });
    expect(iso(d.registrationStartAt)).toBe("2026-07-15T12:00:00.000Z");
    expect(iso(d.registrationEndAt)).toBe("2026-12-19T23:01:00.000Z");
  });
});

describe("rechazos", () => {
  it("la hora inexistente se rechaza con un mensaje que lo explica", () => {
    const r = competitionUpdateSchema.safeParse({ registrationStartAt: "2026-09-06T00:30" });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toMatch(/no existe en Santiago por el cambio al horario de verano/);
  });

  it("fechas imposibles o textos que no son fecha no se normalizan en silencio", () => {
    for (const valor of ["2026-02-30T10:00", "2026-12-19T24:00", "x", "", 1766185260000]) {
      const r = competitionUpdateSchema.safeParse({ registrationEndAt: valor });
      expect(r.success, String(valor)).toBe(false);
      expect(r.error!.issues[0]!.message, String(valor)).toBe("Fecha de fin de inscripción inválida");
    }
  });
});
