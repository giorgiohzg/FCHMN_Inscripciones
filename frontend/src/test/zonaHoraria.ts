import { beforeAll, afterAll } from "vitest";

/**
 * Pone el proceso de prueba en otra ZONA HORARIA durante el bloque actual, como si el navegador
 * estuviera en ella, y la restaura al terminar. Node aplica `TZ` en caliente; cada prueba que use
 * esto debe comprobar el desfase esperado como precondición, para no pasar sin probar nada.
 *
 * `process` no está en los tipos del frontend (es código de navegador): se accede por `globalThis`.
 */
export function usarZonaHoraria(zona: string): void {
  const entorno = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
  let previa: string | undefined;
  beforeAll(() => {
    previa = entorno.TZ;
    entorno.TZ = zona;
  });
  afterAll(() => {
    if (previa === undefined) delete entorno.TZ;
    else entorno.TZ = previa;
  });
}
