/**
 * Atribución de gestor en pagos, consistente con Recuperación por clientes.
 *
 * Prioridad: gestor guardado en el pago → gestor asignado al préstamo.
 */

export function resolverIdGestorPago(pago: {
  idgestor?: number | null;
  prestamo: { idgestorAsignado: number | null };
}): number | null {
  return pago.idgestor ?? pago.prestamo.idgestorAsignado ?? null;
}

/** Día calendario UTC (YYYY-MM-DD) para fechas de negocio sin TZ. */
export function fechaCalendarioUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}
