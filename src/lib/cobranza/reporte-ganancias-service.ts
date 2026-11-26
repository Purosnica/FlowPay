import { prisma } from '@/lib/prisma';
import { requerirAccesoMandante } from './mandante-scope';
import { roundMoney } from './decimal-utils';
import { obtenerSimulacionReporteFinanciero } from './liquidacion-service';
import {
  cargarTramosRecuperacionMandante,
  comisionTramosADefs,
} from './comision-cobro-service';
import { resolverTramoMoraDef } from './tramos-mora';
import type {
  ReporteGanancias,
  ReporteGananciasGestorItem,
  ReporteGananciasGestorTramoItem,
  ReporteGananciasTramoItem,
} from '@/types/cobranza';

function margenPct(gananciaNeta: number, ingreso: number): number {
  if (ingreso <= 0) {
    return 0;
  }
  return roundMoney((gananciaNeta / ingreso) * 100);
}

/**
 * Reporte de ganancias del periodo a partir de la liquidación existente o,
 * si aún no se ha generado, de los pagos aplicados
 * (misma fórmula que liquidación: ingresoEmpresa − comisión).
 * Por tramo usa la config de % recuperación del Mandante.
 */
export async function obtenerReporteGanancias(
  idmandante: number,
  idusuario: number,
  periodo: string,
): Promise<ReporteGanancias> {
  await requerirAccesoMandante(idusuario, idmandante);

  const mandante = await prisma.tbl_mandante.findFirst({
    where: { idmandante, deletedAt: null },
    select: { codigo: true, nombre: true },
  });
  if (!mandante) {
    throw new Error('Mandante no encontrado.');
  }

  const [sim, tramosRecuperacion] = await Promise.all([
    obtenerSimulacionReporteFinanciero(idmandante, periodo, idusuario),
    cargarTramosRecuperacionMandante(idmandante),
  ]);

  if (sim.detalleHistoricoIncompleto) {
    return {
      idmandante,
      mandanteCodigo: mandante.codigo,
      mandanteNombre: mandante.nombre,
      periodo: sim.periodo,
      cantidadPagos: null,
      totalRecuperado: sim.totalRecuperado,
      totalIngresoEmpresa: null,
      totalComision: sim.totalComision,
      gananciaNeta: null,
      margenPct: null,
      detalleHistoricoIncompleto: true,
      porGestor: [],
      porTramoMora: [],
      porGestorTramo: [],
    };
  }

  const gananciaNeta = roundMoney(
    sim.totalIngresoEmpresa - sim.totalComision,
  );

  const porGestorMap = new Map<
    string,
    {
      idgestor: number | null;
      nombre: string;
      cantidadPagos: number;
      totalRecuperado: number;
      totalIngresoEmpresa: number;
      totalComision: number;
    }
  >();

  for (const d of sim.detalle) {
    const key = d.idgestor != null ? String(d.idgestor) : 'null';
    const prev = porGestorMap.get(key) ?? {
      idgestor: d.idgestor,
      nombre: d.nombreGestor ?? 'Sin gestor',
      cantidadPagos: 0,
      totalRecuperado: 0,
      totalIngresoEmpresa: 0,
      totalComision: 0,
    };
    prev.cantidadPagos += 1;
    prev.totalRecuperado += d.monto;
    prev.totalIngresoEmpresa += d.ingresoEmpresa;
    prev.totalComision += d.montoComision;
    porGestorMap.set(key, prev);
  }

  const porGestor: ReporteGananciasGestorItem[] = [...porGestorMap.values()]
    .map((g) => {
      const totalRecuperado = roundMoney(g.totalRecuperado);
      const totalIngresoEmpresa = roundMoney(g.totalIngresoEmpresa);
      const totalComision = roundMoney(g.totalComision);
      const neta = roundMoney(totalIngresoEmpresa - totalComision);
      return {
        idgestor: g.idgestor,
        nombre: g.nombre,
        cantidadPagos: g.cantidadPagos,
        totalRecuperado,
        totalIngresoEmpresa,
        totalComision,
        gananciaNeta: neta,
        margenPct: margenPct(neta, totalIngresoEmpresa),
      };
    })
    .sort((a, b) => b.gananciaNeta - a.gananciaNeta);

  const defs = comisionTramosADefs(tramosRecuperacion);
  const porTramoMora: ReporteGananciasTramoItem[] = defs.map((def) => {
    // Un pago se asigna a un único tramo, igual que al calcular su ingreso.
    // Las configuraciones históricas pueden solaparse (p. ej. 31-90 y 61-90);
    // filtrarlo contra cada banda duplicaba importes solo en este desglose.
    const enTramo = sim.detalle.filter((d) =>
      resolverTramoMoraDef(defs, d.diasMora) === def,
    );
    const totalRecuperado = roundMoney(
      enTramo.reduce((s, d) => s + d.monto, 0),
    );
    const totalIngresoEmpresa = roundMoney(
      enTramo.reduce((s, d) => s + d.ingresoEmpresa, 0),
    );
    const totalComision = roundMoney(
      enTramo.reduce((s, d) => s + d.montoComision, 0),
    );
    return {
      tramo: def.tramo,
      tramoMoraMin: def.tramoMoraMin,
      tramoMoraMax: def.tramoMoraMax,
      porcentajeRecuperacion: tramosRecuperacion.find(
        (tramo) =>
          tramo.tramoMoraMin === def.tramoMoraMin &&
          tramo.tramoMoraMax === def.tramoMoraMax,
      )?.porcentaje ?? 0,
      cantidadPagos: enTramo.length,
      totalRecuperado,
      totalIngresoEmpresa,
      totalComision,
      gananciaNeta: roundMoney(totalIngresoEmpresa - totalComision),
    };
  });

  const porGestorTramoMap = new Map<
    string,
    {
      idgestor: number | null;
      nombre: string;
      tramo: string;
      tramoMoraMin: number;
      tramoMoraMax: number | null;
      cantidadPagos: number;
      totalRecuperado: number;
      totalIngresoEmpresa: number;
      totalComision: number;
    }
  >();

  for (const d of sim.detalle) {
    const def = resolverTramoMoraDef(defs, d.diasMora);
    if (!def) {
      continue;
    }
    const gestorKey = d.idgestor != null ? String(d.idgestor) : 'null';
    const key = `${gestorKey}|${def.tramoMoraMin}|${def.tramoMoraMax ?? ''}`;
    const prev = porGestorTramoMap.get(key) ?? {
      idgestor: d.idgestor,
      nombre: d.nombreGestor ?? 'Sin gestor',
      tramo: def.tramo,
      tramoMoraMin: def.tramoMoraMin,
      tramoMoraMax: def.tramoMoraMax,
      cantidadPagos: 0,
      totalRecuperado: 0,
      totalIngresoEmpresa: 0,
      totalComision: 0,
    };
    prev.cantidadPagos += 1;
    prev.totalRecuperado += d.monto;
    prev.totalIngresoEmpresa += d.ingresoEmpresa;
    prev.totalComision += d.montoComision;
    porGestorTramoMap.set(key, prev);
  }

  const porGestorTramo: ReporteGananciasGestorTramoItem[] = [
    ...porGestorTramoMap.values(),
  ]
    .map((row) => {
      const totalRecuperado = roundMoney(row.totalRecuperado);
      const totalIngresoEmpresa = roundMoney(row.totalIngresoEmpresa);
      const totalComision = roundMoney(row.totalComision);
      return {
        idgestor: row.idgestor,
        nombre: row.nombre,
        tramo: row.tramo,
        tramoMoraMin: row.tramoMoraMin,
        tramoMoraMax: row.tramoMoraMax,
        cantidadPagos: row.cantidadPagos,
        totalRecuperado,
        totalIngresoEmpresa,
        totalComision,
        gananciaNeta: roundMoney(totalIngresoEmpresa - totalComision),
      };
    })
    .sort((a, b) => {
      const byNombre = a.nombre.localeCompare(b.nombre, 'es');
      if (byNombre !== 0) {
        return byNombre;
      }
      return a.tramoMoraMin - b.tramoMoraMin;
    });

  return {
    idmandante,
    mandanteCodigo: mandante.codigo,
    mandanteNombre: mandante.nombre,
    periodo: sim.periodo,
    cantidadPagos: sim.cantidadPagos,
    totalRecuperado: sim.totalRecuperado,
    totalIngresoEmpresa: sim.totalIngresoEmpresa,
    totalComision: sim.totalComision,
    gananciaNeta,
    margenPct: margenPct(gananciaNeta, sim.totalIngresoEmpresa),
    ...(sim.detalleReconstruido ? { detalleReconstruido: true } : {}),
    porGestor,
    porTramoMora,
    porGestorTramo,
  };
}
