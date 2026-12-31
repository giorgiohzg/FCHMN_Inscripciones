/**
 * Fechas de inscripción por HTTP, contra la base DESECHABLE: lo que se envía, lo que queda en la
 * columna y lo que devuelve la API.
 *
 * El caso real: el formulario enviaba `2026-12-19T20:01` sin zona y el servidor (UTC) guardaba
 * `20:01Z`, las 17:01 de Santiago. Una hora sin zona es ahora hora de America/Santiago, y un
 * instante con zona se guarda tal cual.
 *
 * El proceso corre en Tokio (UTC+9) durante todo el archivo: si algo dependiera de la zona del
 * servidor, los instantes saldrían desplazados nueve horas.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { prisma } from "../src/shared/prisma.client";
import { truncateAllTables } from "./helpers/testDb";
import { buildServer } from "../src/server";
import { seedRolesAndPermissions, createUser, TEST_PASSWORD } from "./helpers/seedRbac";

let app: FastifyInstance;
let token: string;
let zonaPrevia: string | undefined;

const auth = () => ({ authorization: `Bearer ${token}` });
const BASE = { ageCutoffDate: "2026-12-31", maxIndividualEventsPerSwimmer: 5 };

/** La columna tal como la guarda PostgreSQL (`timestamp` en UTC), sin pasar por Prisma ni por `Date`. */
async function columna(id: string): Promise<{ inicio: string; fin: string }> {
  const [fila] = await prisma.$queryRaw<{ inicio: string; fin: string }[]>`
    SELECT to_char(registration_start_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS inicio,
           to_char(registration_end_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS fin
    FROM competitions WHERE id = ${id}`;
  return fila!;
}

async function leer(id: string) {
  const res = await app.inject({ method: "GET", url: `/competitions/${id}`, headers: auth() });
  expect(res.statusCode).toBe(200);
  const c = res.json() as { registrationStartAt: string; registrationEndAt: string };
  return { inicio: c.registrationStartAt, fin: c.registrationEndAt };
}

async function crear(nombre: string, inicio: string, fin: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/competitions",
    headers: auth(),
    payload: { ...BASE, name: nombre, registrationStartAt: inicio, registrationEndAt: fin },
  });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: string }).id;
}

beforeAll(async () => {
  zonaPrevia = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
  await truncateAllTables(prisma);
  await seedRolesAndPermissions();
  app = await buildServer();
  await app.ready();
  await createUser({ username: "admin_hora_santiago", roleNames: ["admin"] });
  const res = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { username: "admin_hora_santiago", password: TEST_PASSWORD },
  });
  expect(res.statusCode, res.body).toBe(200);
  token = (res.json() as { accessToken: string }).accessToken;
});

afterAll(async () => {
  await app?.close();
  if (zonaPrevia === undefined) delete process.env.TZ;
  else process.env.TZ = zonaPrevia;
});

describe("fechas de inscripción en hora de Santiago (servidor en Tokio)", () => {
  it("precondición: el proceso está de verdad en Tokio", () => {
    expect(new Date("2026-12-19T23:01:00Z").getTimezoneOffset()).toBe(-540);
  });

  it("alta con hora sin zona (lo que envía un datetime-local): 19-12-2026 20:01 Santiago → 23:01Z en la columna y en la API", async () => {
    const id = await crear("Alta sin zona", "2026-12-01T09:00", "2026-12-19T20:01");
    expect(await columna(id)).toEqual({ inicio: "2026-12-01T12:00:00.000", fin: "2026-12-19T23:01:00.000" });
    expect(await leer(id)).toEqual({ inicio: "2026-12-01T12:00:00.000Z", fin: "2026-12-19T23:01:00.000Z" });
  });

  it("alta con instante explícito (lo que envía la interfaz corregida): se guarda tal cual", async () => {
    const id = await crear("Alta con zona", "2026-12-01T12:00:00.000Z", "2026-12-19T20:01:00-03:00");
    expect(await columna(id)).toEqual({ inicio: "2026-12-01T12:00:00.000", fin: "2026-12-19T23:01:00.000" });
    expect(await leer(id)).toEqual({ inicio: "2026-12-01T12:00:00.000Z", fin: "2026-12-19T23:01:00.000Z" });
  });

  it("invierno (UTC−4): 15-07-2027 08:00 → 12:00Z", async () => {
    const id = await crear("Alta invierno", "2027-07-15T08:00", "2027-07-30T20:00");
    expect(await columna(id)).toEqual({ inicio: "2027-07-15T12:00:00.000", fin: "2027-07-31T00:00:00.000" });
  });

  it("editar otros campos sin enviar fechas conserva los instantes al milisegundo", async () => {
    const id = await crear("Edición sin fechas", "2026-12-01T12:00:00.000Z", "2026-12-19T23:01:30.123Z");
    const antes = await columna(id);
    const res = await app.inject({
      method: "PUT",
      url: `/competitions/${id}`,
      headers: auth(),
      payload: { name: "Edición sin fechas, renombrada" },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await columna(id)).toEqual(antes);
    expect(await leer(id)).toEqual({ inicio: "2026-12-01T12:00:00.000Z", fin: "2026-12-19T23:01:30.123Z" });
  });

  it("corregir solo el cierre: de 20:01Z (17:01 Santiago) a 23:01Z, guardar y volver a leer", async () => {
    const id = await crear("Cierre desplazado", "2026-12-01T12:00:00.000Z", "2026-12-19T20:01:00.000Z");
    const res = await app.inject({
      method: "PUT",
      url: `/competitions/${id}`,
      headers: auth(),
      payload: { registrationEndAt: "2026-12-19T23:01:00.000Z" },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as { registrationEndAt: string }).registrationEndAt).toBe("2026-12-19T23:01:00.000Z");
    expect(await columna(id)).toEqual({ inicio: "2026-12-01T12:00:00.000", fin: "2026-12-19T23:01:00.000" });
    expect(await leer(id)).toEqual({ inicio: "2026-12-01T12:00:00.000Z", fin: "2026-12-19T23:01:00.000Z" });
  });

  it("una hora inexistente por el cambio al horario de verano responde 400 y no cambia nada", async () => {
    const id = await crear("Hora inexistente", "2026-08-01T12:00:00.000Z", "2026-09-30T23:00:00.000Z");
    const antes = await columna(id);
    const res = await app.inject({
      method: "PUT",
      url: `/competitions/${id}`,
      headers: auth(),
      payload: { registrationStartAt: "2026-09-06T00:30" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/no existe en Santiago por el cambio al horario de verano/);
    expect(await columna(id)).toEqual(antes);
  });

  it("una hora repetida al volver al horario de invierno se guarda en su primera ocurrencia (UTC−3)", async () => {
    const id = await crear("Hora repetida", "2026-03-01T12:00:00.000Z", "2026-04-04T23:30");
    expect((await columna(id)).fin).toBe("2026-04-05T02:30:00.000");
  });

  it("duplicar con horas sin zona aplica la misma regla", async () => {
    const origen = await crear("Origen de copia", "2026-12-01T12:00:00.000Z", "2026-12-19T23:01:00.000Z");
    const res = await app.inject({
      method: "POST",
      url: `/competitions/${origen}/duplicate`,
      headers: auth(),
      payload: { name: "Copia de prueba", registrationStartAt: "2027-07-15T08:00", registrationEndAt: "2027-12-19T20:01" },
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = (res.json() as { id: string }).id;
    expect(await columna(id)).toEqual({ inicio: "2027-07-15T12:00:00.000", fin: "2027-12-19T23:01:00.000" });
    expect(await leer(id)).toEqual({ inicio: "2027-07-15T12:00:00.000Z", fin: "2027-12-19T23:01:00.000Z" });
  });
});
