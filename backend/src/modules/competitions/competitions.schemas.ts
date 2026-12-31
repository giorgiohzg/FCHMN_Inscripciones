import { z } from "zod";
import { uuidField } from "../../shared/uuid.schema";
import { listaAcotada } from "../../shared/listaAcotada";
import { LIMITES_LISTAS } from "../../shared/limites-listas";
import { horaSantiagoAInstante } from "../../shared/horaNegocio.util";

const MENSAJE_MAXIMO_CATEGORIAS = `Se admiten como máximo ${LIMITES_LISTAS.categoriasPorPrueba} categorías por prueba`;

/** Instante con zona explícita: `Z` o `±HH:MM` al final de una fecha y hora ISO. */
const INSTANTE_CON_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const FECHA_SOLA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fecha y hora de INSCRIPCIÓN (inicio o fin). Reemplaza a `z.coerce.date`, que interpretaba un
 * texto sin zona con la zona del PROCESO (UTC en Render) y desplazaba la hora escrita.
 *
 *   - Con zona explícita (`…Z`, `…-03:00`): es un instante y se toma tal cual.
 *   - Sin zona (`2026-12-19T20:01`, lo que da `<input type="datetime-local">`): es hora de reloj
 *     de America/Santiago, con su horario de verano. Una hora que no existe por el cambio de
 *     horario se rechaza.
 *   - Solo la fecha (`2026-12-19`): las 00:00 de ese día en Santiago.
 *   - Un `Date` (llamadas internas): tal cual.
 */
function instanteDeInscripcion(mensaje: string) {
  return z.union([z.date(), z.string()], { error: mensaje }).transform((valor, ctx): Date => {
    if (valor instanceof Date) {
      if (!Number.isNaN(valor.getTime())) return valor;
      ctx.issues.push({ code: "custom", message: mensaje, input: valor });
      return z.NEVER;
    }
    const texto = valor.trim();
    if (INSTANTE_CON_ZONA.test(texto)) {
      const d = new Date(texto);
      if (!Number.isNaN(d.getTime())) return d;
      ctx.issues.push({ code: "custom", message: mensaje, input: valor });
      return z.NEVER;
    }
    const conversion = horaSantiagoAInstante(FECHA_SOLA.test(texto) ? `${texto}T00:00` : texto);
    if (conversion.ok) return conversion.instante;
    ctx.issues.push({
      code: "custom",
      message:
        conversion.motivo === "inexistente"
          ? `${mensaje}: esa hora no existe en Santiago por el cambio al horario de verano. Elija otra hora.`
          : mensaje,
      input: valor,
    });
    return z.NEVER;
  });
}

export const competitionCreateSchema = z
  .object({
    name: z.string().trim().min(3, "El nombre de la competencia es obligatorio"),
    description: z.string().trim().optional(),
    registrationStartAt: instanteDeInscripcion("Fecha de inicio de inscripción inválida"),
    registrationEndAt: instanteDeInscripcion("Fecha de fin de inscripción inválida"),
    ageCutoffDate: z.coerce.date({ error: "Fecha de corte de edad inválida" }),
    // Con Zod 3 el mensaje del esquema también cubría a `.int()` (que no trae el suyo); en Zod 4 hay que darlo explícitamente.
    maxIndividualEventsPerSwimmer: z.coerce
      .number({ error: "Debe ingresar la cantidad máxima de pruebas individuales por nadador" })
      .int("Debe ingresar la cantidad máxima de pruebas individuales por nadador")
      .min(1, "Debe ser al menos 1"),
    /**
     * Máximo de relevos por nadador y jornada. Antes era una constante "1"
     * escondida en el validador de relevos; ahora se define al crear la
     * competencia. 0 = no se admiten relevos en esta competencia.
     */
    maxRelayEventsPerSwimmerPerSession: z.coerce
      .number({ error: "Debe indicar el máximo de relevos por nadador y jornada" })
      .int("Debe indicar el máximo de relevos por nadador y jornada")
      .min(0, "No puede ser negativo")
      .default(1),
    /**
     * Cupos de NADADORES DISTINTOS, ambos opcionales. Omitirlos o enviarlos
     * nulos significa "sin límite", que es el comportamiento histórico y el
     * que conservan todas las competencias anteriores a estos campos.
     *
     * `nullable` además de `optional` a propósito: el formulario necesita
     * poder QUITAR un cupo ya puesto, y para eso tiene que enviar null
     * explícitamente, no limitarse a omitir el campo.
     */
    maxSwimmers: z.coerce.number().int().min(1, "El cupo debe ser al menos 1").optional().nullable(),
    maxSwimmersPerClub: z.coerce.number().int().min(1, "El cupo por club debe ser al menos 1").optional().nullable(),
    // Opcional: si no se selecciona, la exportación a Team Manager usa
    // piscina larga por defecto (comportamiento previo, sin cambios).
    poolId: uuidField().optional().nullable(),
    /**
     * `false` oculta la competencia SOLO de los desplegables del Panel de
     * Inscripción y del Panel de Relevos. Omitido = visible. Booleano estricto:
     * no se coacciona texto, para que `"false"` no se vuelva `true`.
     */
    visibleInRegistrationPanels: z.boolean().optional(),
    /** Exigir una individual confirmada antes de participar en relevos. Omitido = `true`. Booleano estricto. */
    requireIndividualForRelay: z.boolean().optional(),
  })
  .refine((d) => d.maxSwimmers == null || d.maxSwimmersPerClub == null || d.maxSwimmersPerClub <= d.maxSwimmers, {
    message: "El cupo por club no puede superar el cupo total de la competencia",
    path: ["maxSwimmersPerClub"],
  })
  .refine((d) => d.registrationEndAt > d.registrationStartAt, {
    message: "La fecha de fin de inscripción debe ser posterior a la de inicio",
    path: ["registrationEndAt"],
  });
export type CompetitionCreateInput = z.infer<typeof competitionCreateSchema>;

export const competitionUpdateSchema = z
  .object({
    name: z.string().trim().min(3).optional(),
    description: z.string().trim().optional(),
    // Omitidas = no se tocan: el instante guardado se conserva exacto.
    registrationStartAt: instanteDeInscripcion("Fecha de inicio de inscripción inválida").optional(),
    registrationEndAt: instanteDeInscripcion("Fecha de fin de inscripción inválida").optional(),
    ageCutoffDate: z.coerce.date().optional(),
    maxIndividualEventsPerSwimmer: z.coerce.number().int().min(1).optional(),
    maxRelayEventsPerSwimmerPerSession: z.coerce.number().int().min(0).optional(),
    // Igual que en el alta: null = quitar el cupo. La coherencia entre los
    // dos cupos se comprueba en el servicio, con los valores ya combinados
    // con lo guardado — aquí solo llegaría la mitad del par.
    maxSwimmers: z.coerce.number().int().min(1).optional().nullable(),
    maxSwimmersPerClub: z.coerce.number().int().min(1).optional().nullable(),
    poolId: uuidField().optional().nullable(),
    // Omitido = no se toca. Booleano estricto (ver el alta).
    visibleInRegistrationPanels: z.boolean().optional(),
    // Omitido = no se toca. Booleano estricto (ver el alta).
    requireIndividualForRelay: z.boolean().optional(),
  })
  /**
   * Esta comprobación solo alcanza cuando AMBAS fechas vienen en la misma
   * solicitud. La validación que realmente protege el rango se hace en el
   * servicio, DESPUÉS de combinar lo enviado con lo ya guardado (hallazgo
   * 12): enviar solo `registrationStartAt` con una fecha posterior al fin
   * ya almacenado pasaba por aquí sin problema.
   */
  .refine((d) => !d.registrationStartAt || !d.registrationEndAt || d.registrationEndAt > d.registrationStartAt, {
    message: "La fecha de fin de inscripción debe ser posterior a la de inicio",
    path: ["registrationEndAt"],
  });
export type CompetitionUpdateInput = z.infer<typeof competitionUpdateSchema>;

export const competitionListQuerySchema = z.object({
  search: z.string().trim().optional(),
  status: z.enum(["draft", "scheduled", "open", "closed", "in_progress", "finished", "cancelled"]).optional(),
  /**
   * FILTRO EXPLÍCITO por visibilidad en los paneles de inscripción y relevos.
   *
   * Omitido = sin filtro (el comportamiento de siempre del listado general).
   * `true` = solo las visibles, que es lo que piden los dos paneles. `false` =
   * solo las ocultas.
   *
   * Se enumeran los dos textos en vez de usar `z.coerce.boolean()`, que
   * convierte CUALQUIER texto no vacío —incluido «false»— en `true`. Cualquier
   * otro valor se rechaza con 400.
   */
  visibleInRegistrationPanels: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type CompetitionListQuery = z.infer<typeof competitionListQuerySchema>;

export const duplicateCompetitionSchema = z
  .object({
    name: z.string().trim().min(3, "El nombre de la nueva competencia es obligatorio"),
    registrationStartAt: instanteDeInscripcion("Fecha de inicio de inscripción inválida"),
    registrationEndAt: instanteDeInscripcion("Fecha de fin de inscripción inválida"),
    ageCutoffDate: z.coerce.date().optional(), // si se omite, se copia de la competencia original
    maxIndividualEventsPerSwimmer: z.coerce.number().int().min(1).optional(), // si se omite, se copia de la original
    maxRelayEventsPerSwimmerPerSession: z.coerce.number().int().min(0).optional(), // si se omite, se copia de la original
    poolId: uuidField().optional().nullable(), // si se omite, se copia de la original
  })
  .refine((d) => d.registrationEndAt > d.registrationStartAt, {
    message: "La fecha de fin de inscripción debe ser posterior a la de inicio",
    path: ["registrationEndAt"],
  });
export type DuplicateCompetitionInput = z.infer<typeof duplicateCompetitionSchema>;

// ---------------- Fechas y Jornadas ----------------

export const addDateSchema = z.object({
  date: z.coerce.date({ error: "Fecha inválida" }),
});
export type AddDateInput = z.infer<typeof addDateSchema>;

export const addSessionSchema = z.object({
  sessionTypeId: uuidField("Tipo de jornada inválido"),
});
export type AddSessionInput = z.infer<typeof addSessionSchema>;

export const sessionLimitSchema = z.object({
  maxIndividualEvents: z.coerce.number().int().min(0).nullable(),
  maxRelayEvents: z.coerce.number().int().min(0).nullable(),
});
export type SessionLimitInput = z.infer<typeof sessionLimitSchema>;

export const sessionTypeCreateSchema = z.object({
  name: z.string().trim().min(2, "El nombre de la jornada es obligatorio"),
});
export type SessionTypeCreateInput = z.infer<typeof sessionTypeCreateSchema>;

// ---------------- Pruebas asignadas a la competencia ----------------

export const addCompetitionEventSchema = z.object({
  eventId: uuidField("Prueba inválida"),
  competitionSessionId: uuidField("Jornada inválida"),
  categoryIds: listaAcotada(LIMITES_LISTAS.categoriasPorPrueba, z.array(uuidField()).min(1, "Debe habilitar al menos una categoría"), MENSAJE_MAXIMO_CATEGORIAS),
  displayOrder: z.coerce.number().int().optional(),
  /**
   * Máximo de nadadores por club en esta prueba INDIVIDUAL. Omitido o `null` =
   * «Sin límite». Con valor, entero positivo. En una prueba de relevo se rechaza
   * (lo comprueba el servicio, que conoce el tipo de la prueba).
   */
  maxSwimmersPerClub: z.coerce.number().int("Debe ser un número entero").min(1, "El máximo por club debe ser al menos 1").optional().nullable(),
});
export type AddCompetitionEventInput = z.infer<typeof addCompetitionEventSchema>;

export const updateCompetitionEventSchema = z.object({
  competitionSessionId: uuidField().optional(),
  categoryIds: listaAcotada(LIMITES_LISTAS.categoriasPorPrueba, z.array(uuidField()).min(1), MENSAJE_MAXIMO_CATEGORIAS).optional(),
  status: z.enum(["enabled", "disabled"]).optional(),
  displayOrder: z.coerce.number().int().nullable().optional(),
  // `null` QUITA el límite; omitido no lo toca. Igual que en el alta.
  maxSwimmersPerClub: z.coerce.number().int("Debe ser un número entero").min(1, "El máximo por club debe ser al menos 1").optional().nullable(),
});
export type UpdateCompetitionEventInput = z.infer<typeof updateCompetitionEventSchema>;

export const reorderCompetitionEventsSchema = z.object({
  // Tope de longitud comprobado ANTES de validar elementos (SEC-01).
  updates: listaAcotada(
    LIMITES_LISTAS.reordenamientos,
    z.array(z.object({ id: uuidField(), displayOrder: z.coerce.number().int() })).min(1, "Debe incluir al menos una prueba a renumerar"),
    "Se pueden renumerar como máximo 1.000 pruebas por operación"
  ),
});
export type ReorderCompetitionEventsInput = z.infer<typeof reorderCompetitionEventsSchema>;
