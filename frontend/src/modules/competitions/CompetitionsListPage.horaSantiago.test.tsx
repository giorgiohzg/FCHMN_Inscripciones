/**
 * ALTA de competencia y listado: las fechas de inscripción se escriben y se muestran en hora de
 * Santiago, con el navegador en Tokio (UTC+9) para que nada dependa de su zona.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CompetitionsListPage } from "./CompetitionsListPage";
import { usarZonaHoraria } from "../../test/zonaHoraria";

const list = vi.fn();
const create = vi.fn();

vi.mock("./competitionsApi", () => ({
  useCompetitionsApi: () => ({ list, create, remove: vi.fn() }),
}));
vi.mock("../pools/poolsApi", () => ({ usePoolsApi: () => ({ list: vi.fn(async () => []) }) }));
vi.mock("../auth/AuthContext", async () => {
  const real = await vi.importActual<typeof import("../auth/AuthContext")>("../auth/AuthContext");
  return {
    ...real,
    useAuth: () => ({
      user: { id: "u1", username: "admin", ownerType: "system", personId: null, clubId: null, roles: ["admin"] },
      accessToken: "t",
      permissions: [],
      mustChangePassword: false,
      hasRole: () => true,
      hasPermission: () => true,
      restaurando: false,
      restauracionFallida: false,
      login: vi.fn(),
      logout: vi.fn(),
      changePassword: vi.fn(),
      reintentarRestauracion: vi.fn(),
    }),
  };
});

usarZonaHoraria("Asia/Tokyo");

beforeEach(() => {
  list.mockReset().mockResolvedValue({
    items: [
      {
        id: "c-1",
        name: "Copa Existente",
        description: "",
        status: "open",
        // 01-12-2026 09:00 y 19-12-2026 22:30 en Santiago (el cierre ya es día 20 en UTC y en Tokio).
        registrationStartAt: "2026-12-01T12:00:00.000Z",
        registrationEndAt: "2026-12-20T01:30:00.000Z",
        ageCutoffDate: "2026-12-31",
        maxIndividualEventsPerSwimmer: null,
        maxRelayEventsPerSwimmerPerSession: 1,
        visibleInRegistrationPanels: true,
        pool: null,
        dates: [],
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  });
  create.mockReset().mockResolvedValue({ id: "c-nueva" });
});

const montar = () =>
  render(
    <MemoryRouter>
      <CompetitionsListPage />
    </MemoryRouter>
  );

async function completarAlta(inicio: string, fin: string) {
  montar();
  await screen.findByText("Copa Existente");
  fireEvent.click(screen.getByRole("button", { name: "+ Nueva competencia" }));
  const [nombre] = screen.getAllByRole("textbox");
  fireEvent.change(nombre!, { target: { value: "Campeonato de Prueba" } });
  const [campoInicio, campoFin] = Array.from(document.querySelectorAll('input[type="datetime-local"]')) as HTMLInputElement[];
  fireEvent.change(campoInicio!, { target: { value: inicio } });
  fireEvent.change(campoFin!, { target: { value: fin } });
  fireEvent.change(document.querySelector('input[type="date"]')!, { target: { value: "2026-12-31" } });
  fireEvent.change(screen.getAllByRole("spinbutton")[0]!, { target: { value: "5" } });
  fireEvent.click(screen.getByRole("button", { name: /Crear \(borrador\)/ }));
}

describe("alta y listado en hora de Santiago (navegador en Tokio)", () => {
  it("precondición: el proceso está de verdad en Tokio", () => {
    expect(new Date("2026-12-19T23:01:00Z").getTimezoneOffset()).toBe(-540);
  });

  it("el alta envía instantes UTC explícitos: 19-12-2026 20:01 → 2026-12-19T23:01:00.000Z", async () => {
    await completarAlta("2026-12-01T09:00", "2026-12-19T20:01");
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({
      registrationStartAt: "2026-12-01T12:00:00.000Z",
      registrationEndAt: "2026-12-19T23:01:00.000Z",
    });
  });

  it("invierno: 15-07-2026 08:00 → 12:00Z", async () => {
    await completarAlta("2026-07-15T08:00", "2026-07-30T20:00");
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({
      registrationStartAt: "2026-07-15T12:00:00.000Z",
      registrationEndAt: "2026-07-31T00:00:00.000Z",
    });
  });

  it("una hora inexistente por el cambio de horario no se envía", async () => {
    await completarAlta("2026-09-06T00:30", "2026-09-30T20:00");
    expect(await screen.findByText(/no existe en Santiago por el cambio al horario de verano/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("el listado muestra los días de Santiago", async () => {
    montar();
    expect(await screen.findByText("01-12-2026 — 19-12-2026")).toBeInTheDocument();
  });
});
