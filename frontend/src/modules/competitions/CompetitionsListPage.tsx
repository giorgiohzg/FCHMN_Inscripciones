import { useEffect, useState, useCallback } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AppShell } from "../../shared/AppShell";
import { useCompetitionsApi, type Competition, type CompetitionStatus } from "./competitionsApi";
import { useSort, sortItems, SortableTh } from "../../shared/sortableTable";
import { usePoolsApi, type Pool } from "../pools/poolsApi";
import { useOperacionUnica } from "../../shared/useOperacionUnica";
import { convertirHorasDeInscripcion, formatearDiaSantiago } from "../../shared/horaSantiago";
import { advertenciaDeEliminacion, comprobarEstadoDeCompetencia, eliminarYConfirmar, mensajeDeEliminacion, type MensajeDeEliminacion } from "./eliminacionDeCompetencia";

const STATUS_LABELS: Record<CompetitionStatus, string> = {
  draft: "Borrador",
  scheduled: "Inscripciones programadas",
  open: "Inscripciones abiertas",
  individual_closed: "Inscripciones individuales cerradas",
  closed: "Inscripciones cerradas",
  in_progress: "En ejecución",
  finished: "Finalizada",
  cancelled: "Cancelada",
};
const STATUS_BADGE: Record<CompetitionStatus, string> = {
  draft: "badge-locked",
  scheduled: "badge-locked",
  open: "badge-active",
  // Cierre PARCIAL: ni activa ni inactiva del todo. Se usa la insignia de
  // AVISO —la misma que 'scheduled'—, no la de deshabilitado: los relevos
  // siguen abiertos, y pintarla como una competencia cerrada haría que nadie
  // entrara a armar equipos.
  individual_closed: "badge-locked",
  closed: "badge-disabled",
  in_progress: "badge-active",
  finished: "badge-disabled",
  cancelled: "badge-disabled",
};

export function CompetitionsListPage() {
  const api = useCompetitionsApi();
  const poolsApi = usePoolsApi();
  const [pools, setPools] = useState<Pool[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  // Resultado real de la última eliminación (desde aquí o desde la propia competencia).
  // Resultado de la última eliminación (desde aquí o desde la propia competencia), con la
  // competencia que queda por comprobar si el resultado no se pudo confirmar.
  const [eliminacion, setEliminacion] = useState<(MensajeDeEliminacion & { pendiente?: { id: string; nombre: string } }) | null>(() => {
    const estado = location.state as { eliminacion?: string; tono?: MensajeDeEliminacion["tono"] } | null;
    return estado?.eliminacion ? { texto: estado.eliminacion, tono: estado.tono ?? "exito", comprobarDeNuevo: false } : null;
  });
  // Una eliminación (o comprobación) a la vez: evita dos envíos desde el mismo control.
  const operacionEliminar = useOperacionUnica();
  const [status, setStatus] = useState<CompetitionStatus | "">("");
  const { sortKey, sortDir, onSort } = useSort<"name" | "registrationStartAt" | "status">();
  /**
   * La respuesta trae también `page` y `pageSize`: se guardan porque el pie de
   * página los necesita. Antes se descartaban, la llamada no enviaba `page` y la
   * tabla mostraba solo las 20 primeras competencias —el tamaño por omisión del
   * backend— sin ningún control para ver el resto.
   */
  const [data, setData] = useState<{ items: Competition[]; total: number; page: number; pageSize: number } | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", registrationStartAt: "", registrationEndAt: "", ageCutoffDate: "", maxIndividualEventsPerSwimmer: "", maxRelayEventsPerSwimmerPerSession: "1", maxSwimmers: "", maxSwimmersPerClub: "", poolId: "", ocultar: false, exigirIndividual: true });

  useEffect(() => {
    poolsApi.list().then(setPools);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    try {
      setData(await api.list({ status: (status || undefined) as CompetitionStatus | undefined, page }));
      // Una carga correcta BORRA el error anterior: si no, un fallo puntual
      // dejaba el mensaje pegado sobre datos que ya se habían cargado bien.
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cargar competencias");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, page]);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * COMPETENCIA POR DEFECTO de los paneles (como máximo una, global). Una sola escritura a la
   * vez; tras cada una se recarga la lista, porque marcar una desmarca la anterior (que puede
   * estar en otra página) y otra administración pudo cambiarla entretanto.
   */
  const operacionPredeterminada = useOperacionUnica();
  async function cambiarPredeterminada(competition: Competition, marcar: boolean) {
    const testigo = operacionPredeterminada.iniciar();
    if (testigo === null) return;
    // El aviso se muestra DESPUÉS de recargar: una carga correcta borra el error anterior.
    let aviso: string | null = null;
    try {
      const r = marcar ? await api.marcarPredeterminada(competition.id) : await api.quitarPredeterminada(competition.id);
      if (!marcar && !r.cambio) aviso = "Esta competencia ya no era la predeterminada: otra persona la cambió. Se actualizó la lista.";
    } catch (err) {
      aviso = err instanceof Error ? err.message : "No se pudo cambiar la competencia por defecto";
    } finally {
      operacionPredeterminada.terminar(testigo);
    }
    await load();
    if (aviso) setError(aviso);
  }

  async function handleDelete(competition: Competition) {
    if (operacionEliminar.ocupada()) return;
    if (!window.confirm(advertenciaDeEliminacion(competition.name))) return;
    const testigo = operacionEliminar.iniciar();
    if (testigo === null) return;
    setEliminacion(null);
    try {
      // Un solo DELETE; si la respuesta no es concluyente, se comprueba por lectura.
      const desenlace = await eliminarYConfirmar({ eliminar: api.remove, leer: api.get }, competition.id);
      const mensaje = mensajeDeEliminacion(desenlace, competition.name);
      setEliminacion({ ...mensaje, pendiente: mensaje.comprobarDeNuevo ? { id: competition.id, nombre: competition.name } : undefined });
    } finally {
      operacionEliminar.terminar(testigo);
    }
    load();
  }

  /** Solo LEE: nunca repite el DELETE. */
  async function comprobarDeNuevo(pendiente: { id: string; nombre: string }) {
    const testigo = operacionEliminar.iniciar();
    if (testigo === null) return;
    try {
      const mensaje = mensajeDeEliminacion(await comprobarEstadoDeCompetencia(api.get, pendiente.id), pendiente.nombre);
      setEliminacion({ ...mensaje, pendiente: mensaje.comprobarDeNuevo ? pendiente : undefined });
    } finally {
      operacionEliminar.terminar(testigo);
    }
    load();
  }

  async function handleCreate() {
    setError(null);
    // Lo escrito es hora de Santiago; viaja como instante UTC explícito, sin depender de la zona del servidor ni del navegador.
    const horas = convertirHorasDeInscripcion({ inicio: form.registrationStartAt, fin: form.registrationEndAt });
    if (!horas.ok) {
      setError(horas.mensaje);
      return;
    }
    try {
      const c = await api.create({
        ...form,
        registrationStartAt: horas.inicio!,
        registrationEndAt: horas.fin!,
        maxIndividualEventsPerSwimmer: Number(form.maxIndividualEventsPerSwimmer),
        maxRelayEventsPerSwimmerPerSession: Number(form.maxRelayEventsPerSwimmerPerSession || 1),
        // Vacío = sin cupo. Se envía null, no undefined, para que el campo
        // quede explícitamente sin límite.
        maxSwimmers: form.maxSwimmers !== "" ? Number(form.maxSwimmers) : null,
        maxSwimmersPerClub: form.maxSwimmersPerClub !== "" ? Number(form.maxSwimmersPerClub) : null,
        // La casilla dice «Ocultar…» (desmarcada por omisión); lo guardado es el sentido positivo.
        visibleInRegistrationPanels: !form.ocultar,
        requireIndividualForRelay: form.exigirIndividual,
        poolId: form.poolId || undefined,
      });
      setShowCreate(false);
      setForm({ name: "", description: "", registrationStartAt: "", registrationEndAt: "", ageCutoffDate: "", maxIndividualEventsPerSwimmer: "", maxRelayEventsPerSwimmerPerSession: "1", maxSwimmers: "", maxSwimmersPerClub: "", poolId: "", ocultar: false, exigirIndividual: true });
      navigate(`/competencias/${c.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la competencia");
    }
  }

  return (
    <AppShell>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
        <h1 style={{ color: "var(--brand-navy)" }}>Competencias</h1>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <Link to="/competencias/importar" className="btn-secondary" style={{ textDecoration: "none" }}>
            Importar desde Team Manager
          </Link>
          <button className="btn-primary" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? "Cancelar" : "+ Nueva competencia"}
          </button>
        </div>
      </div>

      {showCreate && (
        <div style={{ maxWidth: 560, marginBottom: "1.5rem", background: "var(--brand-bg)", padding: "1rem", borderRadius: 8 }}>
          <label>Nombre</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label>Descripción (opcional)</label>
          <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div>
              <label>Inicio de inscripción</label>
              <input type="datetime-local" value={form.registrationStartAt} onChange={(e) => setForm({ ...form, registrationStartAt: e.target.value })} />
            </div>
            <div>
              <label>Fin de inscripción</label>
              <input type="datetime-local" value={form.registrationEndAt} onChange={(e) => setForm({ ...form, registrationEndAt: e.target.value })} />
            </div>
          </div>
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "-0.4rem" }}>Fecha y hora de Santiago de Chile.</p>
          <label>Fecha de corte para el cálculo de edad de categoría</label>
          <input type="date" value={form.ageCutoffDate} onChange={(e) => setForm({ ...form, ageCutoffDate: e.target.value })} />
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "0.2rem" }}>
            La edad de cada nadador se calcula restando su año de nacimiento al año de esta fecha (ej.: nace en 1972, fecha de corte 31-12-2025 → 53 años). Es una sola fecha para toda la competencia.
          </p>
          <label>Máximo de pruebas individuales por nadador (para toda la competencia; no aplica a relevos)</label>
          <input
            type="number"
            min={1}
            value={form.maxIndividualEventsPerSwimmer}
            onChange={(e) => setForm({ ...form, maxIndividualEventsPerSwimmer: e.target.value })}
          />
          <label>Máximo de relevos por nadador en cada jornada</label>
          <input
            type="number"
            min={0}
            value={form.maxRelayEventsPerSwimmerPerSession}
            onChange={(e) => setForm({ ...form, maxRelayEventsPerSwimmerPerSession: e.target.value })}
          />
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "0.2rem" }}>
            Cuántos relevos puede nadar una misma persona dentro de una fecha y jornada. Por defecto 1. Use 0 si la competencia no admite relevos. El
            límite por jornada (en la ficha de cada jornada) puede restringirlo más, nunca ampliarlo.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div>
              <label htmlFor="nuevo-cupo-total">Cupo de nadadores (opcional)</label>
              <input
                id="nuevo-cupo-total"
                type="number"
                min={1}
                placeholder="Sin límite"
                value={form.maxSwimmers}
                onChange={(e) => setForm({ ...form, maxSwimmers: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="nuevo-cupo-club">Cupo por club (opcional)</label>
              <input
                id="nuevo-cupo-club"
                type="number"
                min={1}
                placeholder="Sin límite"
                value={form.maxSwimmersPerClub}
                onChange={(e) => setForm({ ...form, maxSwimmersPerClub: e.target.value })}
              />
            </div>
          </div>
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "0.2rem" }}>
            Cuentan <strong>nadadores distintos</strong>, no pruebas. Al llenarse el cupo total, las inscripciones se cierran automáticamente. Deje
            los campos vacíos para no poner límite.
          </p>
          <label>Piscina (opcional)</label>
          <select value={form.poolId} onChange={(e) => setForm({ ...form, poolId: e.target.value })}>
            <option value="">Sin especificar</option>
            {pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 400 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={form.ocultar}
              onChange={(e) => setForm({ ...form, ocultar: e.target.checked })}
            />
            Ocultar esta competencia del panel de inscripción, del panel de relevos y de Reportes
          </label>
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "0.2rem" }}>
            Solo quita la competencia de los selectores de Inscripción, Relevos y Reportes para quienes no son administradores; la administración la sigue viendo en esos tres
            selectores. <strong>No es una medida de protección</strong>: no cambia permisos, reglas de inscripción ni el acceso directo, y la competencia sigue apareciendo en
            Competencias y en los asistentes de inscripción.
          </p>
          <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 400 }}>
            <input
              type="checkbox"
              style={{ width: "auto" }}
              checked={form.exigirIndividual}
              onChange={(e) => setForm({ ...form, exigirIndividual: e.target.checked })}
            />
            Exigir al menos una inscripción individual confirmada antes de participar en relevos
          </label>
          <p style={{ fontSize: "0.78rem", color: "var(--brand-gray-600)", marginTop: "0.2rem" }}>
            Marcada (valor por defecto): formar o modificar un equipo exige que todos sus integrantes tengan una inscripción individual confirmada en esta
            competencia, y <strong>no se podrá cancelar la última inscripción individual</strong> de quien integre un relevo confirmado. Desmarcada: ninguna
            de las dos cosas se exige. Cambiarla <strong>no modifica ni cancela</strong> equipos ya formados.
          </p>
          <button className="btn-primary" style={{ marginTop: "0.75rem" }} onClick={handleCreate}>Crear (borrador)</button>
        </div>
      )}

      <div style={{ marginBottom: "1rem" }}>
        <select value={status} onChange={(e) => {
            // Cambiar el filtro vuelve a la primera página: la 3 del filtro
            // anterior puede no existir en el nuevo.
            setPage(1);
            setStatus(e.target.value as CompetitionStatus | "");
          }} style={{ maxWidth: 260 }}>
          <option value="">Todos los estados</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      {error && <p className="error-message">{error}</p>}
      {eliminacion && (
        <div
          role={eliminacion.tono === "exito" ? "status" : "alert"}
          style={{ background: "var(--brand-bg)", padding: "0.75rem", borderRadius: 6, marginBottom: "0.75rem" }}
        >
          <p style={{ margin: 0 }}>{eliminacion.texto}</p>
          {eliminacion.pendiente && (
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: "0.5rem" }}
              onClick={() => void comprobarDeNuevo(eliminacion.pendiente!)}
              disabled={operacionEliminar.enCurso}
            >
              Comprobar de nuevo
            </button>
          )}
        </div>
      )}

      {data && (
        <table className="data-table">
          <thead><tr>
            <SortableTh label="Competencia" sortKey="name" activeKey={sortKey} activeDir={sortDir} onSort={onSort} />
            <SortableTh label="Período de inscripción" sortKey="registrationStartAt" activeKey={sortKey} activeDir={sortDir} onSort={onSort} />
            <SortableTh label="Estado" sortKey="status" activeKey={sortKey} activeDir={sortDir} onSort={onSort} />
            <th></th>
            <th title="Se preselecciona al entrar al Panel de Inscripción y al Panel de Relevos, si la cuenta puede verla. No abre inscripciones.">Por defecto</th>
            {/* Título exacto pedido y ÚLTIMA columna; el `title` aclara QUÉ se muestra (ver README, Módulo 6). */}
            <th title="Aparece en el selector del Panel de Inscripción y del Panel de Relevos">Mostrar en competencia</th>
          </tr></thead>
          <tbody>
            {sortItems(data.items, sortKey, sortDir, (c, key) => {
              switch (key) {
                case "name": return c.name;
                case "registrationStartAt": return new Date(c.registrationStartAt);
                case "status": return STATUS_LABELS[c.status];
              }
            }).map((c) => (
              <tr key={c.id}>
                <td><Link to={`/competencias/${c.id}`}>{c.name}</Link></td>
                <td>
                  {formatearDiaSantiago(c.registrationStartAt)} — {formatearDiaSantiago(c.registrationEndAt)}
                </td>
                <td><span className={`badge ${STATUS_BADGE[c.status]}`}>{STATUS_LABELS[c.status]}</span></td>
                <td>
                  <button className="btn-danger" onClick={() => void handleDelete(c)} disabled={operacionEliminar.enCurso}>Eliminar</button>
                </td>
                <td>
                  {c.esPredeterminada ? (
                    <span style={{ display: "inline-flex", gap: "0.4rem", alignItems: "center" }}>
                      <span className="badge badge-active">Predeterminada</span>
                      <button
                        className="btn-secondary"
                        onClick={() => void cambiarPredeterminada(c, false)}
                        disabled={operacionPredeterminada.enCurso}
                        aria-label={`Quitar «${c.name}» como competencia por defecto`}
                      >
                        Quitar
                      </button>
                    </span>
                  ) : (
                    <button
                      className="btn-secondary"
                      onClick={() => void cambiarPredeterminada(c, true)}
                      disabled={operacionPredeterminada.enCurso}
                      aria-label={`Marcar «${c.name}» como competencia por defecto`}
                    >
                      Marcar
                    </button>
                  )}
                </td>
                <td>
                  <span className={`badge ${c.visibleInRegistrationPanels ? "badge-active" : "badge-disabled"}`}>
                    {c.visibleInRegistrationPanels ? "Sí" : "No"}
                  </span>
                </td>
              </tr>
            ))}
            {data.items.length === 0 && (
              <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--brand-gray-600)", padding: "1.5rem" }}>No hay competencias con este filtro.</td></tr>
            )}
          </tbody>
        </table>
      )}

      {data && data.total > 0 && (
        <div style={{ marginTop: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: "0.85rem", color: "var(--brand-gray-600)" }}>
            {data.total} competencia(s) — página {data.page}
          </span>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Anterior
            </button>
            <button
              className="btn-secondary"
              disabled={page * data.pageSize >= data.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Siguiente
            </button>
          </div>
        </div>
      )}
    </AppShell>
  );
}
