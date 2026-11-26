import { prisma } from '@/lib/prisma';
import { obtenerMandantesPermitidos } from './mandante-scope';
import { roundMoney } from './decimal-utils';
import { parsePeriodo } from './periodo-utils';
import { obtenerSimulacionReporteFinanciero } from './liquidacion-service';
import type {
  ReporteMargenMandanteItem,
  ReporteMargenMandantes,
} from '@/types/cobranza';

function margenPct(gananciaNeta: number, ingreso: number): number {
  if (ingreso <= 0) {
    return 0;
  }
  return roundMoney((gananciaNeta / ingreso) * 100);
}

/**
 * Comparativo de margen (ingreso − comisión) entre mandantes del usuario.
 */
export async function obtenerReporteMargenMandantes(
  idusuario: number,
  periodo: string,
): Promise<ReporteMargenMandantes> {
  const { periodo: periodoNorm } = parsePeriodo(periodo);
  const ids = await obtenerMandantesPermitidos(idusuario);

  const mandantes =
    ids.length > 0
      ? await prisma.tbl_mandante.findMany({
          where: { idmandante: { in: ids }, deletedAt: null },
          select: { idmandante: true, codigo: true, nombre: true },
          orderBy: { nombre: 'asc' },
        })
      : [];

  const porMandante: ReporteMargenMandanteItem[] = [];
  let detalleHistoricoIncompleto = false;
  let detalleReconstruido = false;

  for (const m of mandantes) {
    const sim = await obtenerSimulacionReporteFinanciero(
      m.idmandante,
      periodoNorm,
      idusuario,
    );
    if (sim.detalleHistoricoIncompleto) {
      detalleHistoricoIncompleto = true;
      porMandante.push({
        idmandante: m.idmandante,
        mandanteCodigo: m.codigo,
        mandanteNombre: m.nombre,
        cantidadPagos: null,
        totalRecuperado: sim.totalRecuperado,
        totalIngresoEmpresa: null,
        totalComision: sim.totalComision,
        gananciaNeta: null,
        margenPct: null,
      });
      continue;
    }
    if (sim.detalleReconstruido) detalleReconstruido = true;
    const gananciaNeta = roundMoney(
      sim.totalIngresoEmpresa - sim.totalComision,
    );
    porMandante.push({
      idmandante: m.idmandante,
      mandanteCodigo: m.codigo,
      mandanteNombre: m.nombre,
      cantidadPagos: sim.cantidadPagos,
      totalRecuperado: sim.totalRecuperado,
      totalIngresoEmpresa: sim.totalIngresoEmpresa,
      totalComision: sim.totalComision,
      gananciaNeta,
      margenPct: margenPct(gananciaNeta, sim.totalIngresoEmpresa),
    });
  }

  porMandante.sort((a, b) => {
    if (a.gananciaNeta == null) return b.gananciaNeta == null ? 0 : 1;
    if (b.gananciaNeta == null) return -1;
    return b.gananciaNeta - a.gananciaNeta;
  });

  const totalRecuperado = roundMoney(
    porMandante.reduce((s, m) => s + m.totalRecuperado, 0),
  );
  const totalIngresoEmpresa = detalleHistoricoIncompleto
    ? null
    : roundMoney(porMandante.reduce((s, m) => s + (m.totalIngresoEmpresa ?? 0), 0));
  const totalComision = roundMoney(
    porMandante.reduce((s, m) => s + m.totalComision, 0),
  );
  const gananciaNeta =
    totalIngresoEmpresa == null
      ? null
      : roundMoney(totalIngresoEmpresa - totalComision);

  return {
    periodo: periodoNorm,
    totalRecuperado,
    totalIngresoEmpresa,
    totalComision,
    gananciaNeta,
    margenPct:
      gananciaNeta == null || totalIngresoEmpresa == null
        ? null
        : margenPct(gananciaNeta, totalIngresoEmpresa),
    ...(detalleReconstruido ? { detalleReconstruido: true } : {}),
    ...(detalleHistoricoIncompleto ? { detalleHistoricoIncompleto: true } : {}),
    porMandante,
  };
}
