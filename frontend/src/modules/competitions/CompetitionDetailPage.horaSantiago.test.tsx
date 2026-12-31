/**
 * Fechas de inscripción en hora de Santiago: GUARDAR Y VOLVER A ABRIR, con el navegador en
 * Tokio (UTC+9), para que nada dependa de su zona.
 *
 * El caso real: se escribió cierre 19-12-2026 20:01 y quedó guardado `2026-12-19T20:01:00Z`, que
 * en Santiago son las 17:01. La hora correcta es `2026-12-19T23:01:00Z`.
 *
 * El «servidor» tiene memoria y aplica el payload como el backend (omitido = no se toca).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { CompetitionDetailPage } from "./CompetitionDetailPage";
import { usarZonaHoraria } from "../../test/zonaHoraria";

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ user: { username: "admin" }, logout: vi.fn(), hasRole: () => true }),
}));
vi.mock("../../shared/AvisosTerceros", () => ({ AvisosTerceros: () => null }));

const get = vi.fn();
const update = vi.fn();

vi.mock("./competitionsApi", () => ({
  useCompetitionsApi: () => ({
    get,
    update,
    reopenRegistrations: vi.fn(),
    getCapacity: vi.fn().mockResolvedValue(null),
    transition: vi.fn(),
    listSessionTypes: vi.fn().mockResolvedValue([]),
    listCompetitionEvents: vi.fn().mockResolvedValue([]),
    addDate: vi.fn(),
    removeDate: vi.fn(),
    addSession: vi.fn(),
    removeSession: vi.fn(),
    setSessionLimit: vi.fn(),
    addCompetitionEvent: vi.fn(),
    removeCompetitionEvent: vi.fn(),
    updateCompetitionEvent: vi.fn(),
    reorderCompetitionEvents: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock("../catalogs/catalogsApi", () => ({
  useCatalogsApi: () => ({
    listEvents: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listCategories: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listCategoryGroups: vi.fn().mockResolvedValue([]),
  }),
}));
vi.mock("../pools/poolsApi", () => ({ usePoolsApi: () => ({ list: vi.fn().mockResolvedValue([]) }) }));

const NOMBRE = "Campeonato de Prueba";
const INICIO = "2026-12-01T12:00:00.000Z"; // 01-12-2026 09:00 en Santiago
const FIN_DESPLAZADO = "2026-12-19T20:01:00.000Z"; // lo que quedó guardado: 17:01 en Santiago
const FIN_CORRECTO = "2026-12-19T23:01:00.000Z"; // 20:01 en Santiago

usarZonaHoraria("Asia/Tokyo");

function servidorConMemoria() {
  const guardada = {
    id: "c-1",
    name: NOMBRE,
    description: "",
    status: "open",
    registrationStartAt: INICIO,
    registrationEndAt: FIN_DESPLAZADO,
    ageCutoffDate: "2026-12-31",
    maxIndividualEventsPerSwimmer: 5,
    maxRelayEventsPerSwimmerPerSession: 1,
    maxSwimmers: null,
    maxSwimmersPerClub: null,
    registrationsClosedReason: null,
    registrationsClosedAt: null,
    visibleInRegistrationPanels: true,
    poolId: null,
    dates: [],
  };
  get.mockImplementation(async () => ({ ...guardada }));
  update.mockImplementation(async (_id: string, payload: Record<string, unknown>) => {
    // Como el backend: un instante con zona explícita se guarda tal cual.
    if (payload.registrationStartAt !== undefined) guardada.registrationStartAt = new Date(payload.registrationStartAt as string).toISOString();
    if (payload.registrationEndAt !== undefined) guardada.registrationEndAt = new Date(payload.registrationEndAt as string).toISOString();
    if (payload.name !== undefined) guardada.name = payload.name as string;
    return { ...guardada };
  });
  return guardada;
}

function montar() {
  return render(
    <MemoryRouter initialEntries={["/competencias/c-1"]}>
      <Routes>
        <Route path="/competencias/:id" element={<CompetitionDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

async function abrirEdicion() {
  await screen.findByText(NOMBRE);
  fireEvent.click(screen.getByRole("button", { name: /^Editar$/i }));
  await waitFor(() => expect(document.querySelectorAll('input[type="datetime-local"]')).toHaveLength(2));
  return Array.from(document.querySelectorAll('input[type="datetime-local"]')) as [HTMLInputElement, HTMLInputElement];
}

const guardar = () => fireEvent.click(screen.getByRole("button", { name: /Guardar/i }));

beforeEach(() => {
  get.mockReset();
  update.mockReset();
});

describe("fechas de inscripción en hora de Santiago (navegador en Tokio)", () => {
  it("precondición: el proceso está de verdad en Tokio", () => {
    expect(new Date(FIN_CORRECTO).getTimezoneOffset()).toBe(-540);
  });

  it("la ficha y el formulario muestran la hora de Santiago del valor guardado, no la UTC ni la de Tokio", async () => {
    servidorConMemoria();
    montar();
    expect(await screen.findByText("Inscripciones: 01-12-2026 09:00 — 19-12-2026 17:01 (hora de Santiago)")).toBeInTheDocument();
    const [inicio, fin] = await abrirEdicion();
    expect(inicio.value).toBe("2026-12-01T09:00");
    expect(fin.value).toBe("2026-12-19T17:01");
  });

  it("corregir el cierre a 20:01, guardar y volver a abrir: se guarda 23:01Z y se ve 20:01", async () => {
    const guardada = servidorConMemoria();
    montar();
    const [, fin] = await abrirEdicion();
    fireEvent.change(fin, { target: { value: "2026-12-19T20:01" } });
    guardar();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const payload = update.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload.registrationEndAt).toBe(FIN_CORRECTO);
    expect(payload.registrationStartAt, "el inicio no se tocó").toBeUndefined();
    expect(guardada.registrationEndAt).toBe(FIN_CORRECTO);
    expect(guardada.registrationStartAt).toBe(INICIO);

    // Volver a abrir: la ficha y el formulario dicen 20:01.
    expect(await screen.findByText("Inscripciones: 01-12-2026 09:00 — 19-12-2026 20:01 (hora de Santiago)")).toBeInTheDocument();
    const [inicio2, fin2] = await abrirEdicion();
    expect(fin2.value).toBe("2026-12-19T20:01");
    expect(inicio2.value).toBe("2026-12-01T09:00");

    // Guardar otro campo sin tocar las fechas conserva ambos instantes.
    fireEvent.change(screen.getByDisplayValue(NOMBRE), { target: { value: `${NOMBRE} 2` } });
    guardar();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    const segundo = update.mock.calls[1]![1] as Record<string, unknown>;
    expect(segundo.registrationStartAt).toBeUndefined();
    expect(segundo.registrationEndAt).toBeUndefined();
    expect(guardada.registrationEndAt).toBe(FIN_CORRECTO);
    expect(guardada.registrationStartAt).toBe(INICIO);
  });

  it("una hora de invierno se convierte con UTC−4", async () => {
    servidorConMemoria();
    montar();
    const [inicio] = await abrirEdicion();
    fireEvent.change(inicio, { target: { value: "2026-06-15T09:00" } });
    guardar();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect((update.mock.calls[0]![1] as Record<string, unknown>).registrationStartAt).toBe("2026-06-15T13:00:00.000Z");
  });

  it("una hora inexistente por el cambio al horario de verano no se envía y se explica", async () => {
    servidorConMemoria();
    montar();
    const [inicio] = await abrirEdicion();
    fireEvent.change(inicio, { target: { value: "2026-09-06T00:30" } });
    guardar();
    expect(await screen.findByText(/no existe en Santiago por el cambio al horario de verano/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });
});
