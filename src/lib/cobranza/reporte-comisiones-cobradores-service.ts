import { prisma } from '@/lib/prisma';
import { requerirAccesoMandante } from './mandante-scope';
import { decimalToNumber, roundMoney } from './decimal-utils';
import { parsePeriodo } from './periodo-utils';
import { simularLiquidacion } from './liquidacion-service';
import type {
  ReporteComisionCobradorItem,
  ReporteComisionesCobradores,
} from '@/types/cobranza';

/**
 * Reporte de comisiones a cobradores agrupadas por liquidación y gestor.
 */
export async function obtenerReporteComisionesCobradores(
  idmandante: number,
  idusuario: number,
  periodo?: string | null,
): Promise<ReporteComisionesCobradores> {
  await requerirAccesoMandante(idusuario, idmandante);

  const mandante = await prisma.tbl_mandante.findFirst({
    where: { idmandante, deletedAt: null },
    select: { codigo: true, nombre: true },
  });
  if (!mandante) {
    throw new Error('Mandante no encontrado.');
  }

  let periodoLabel: string | null = null;
  let rango: { inicio: Date; fin: Date } | null = null;
  let esPeriodoMensual = false;
  if (periodo) {
    const parsed = parsePeriodo(periodo);
    periodoLabel = parsed.periodo;
    rango = { inicio: parsed.inicio, fin: parsed.fin };
    esPeriodoMensual = /^\d{4}-\d{2}$/.test(periodo.trim());
  }

  const liquidaciones = await prisma.tbl_liquidacion.findMany({
    where: {
      idmandante,
      deletedAt: null,
      ...(esPeriodoMensual && periodoLabel
        ? { periodo: periodoLabel }
        : rango
          ? {
              detalle: {
                some: {
                  pago: { fechaPago: { gte: rango.inicio, lt: rango.fin } },
                },
              },
            }
          : {}),
    },
    include: {
      detalle: {
        ...(!esPeriodoMensual && rango
          ? {
              where: {
                pago: { fechaPago: { gte: rango.inicio, lt: rango.fin } },
              },
            }
          : {}),
        select: {
          idgestor: true,
          nombreGestor: true,
          monto: true,
          ingresoEmpresa: true,
          montoComision: true,
        },
      },
    },
    orderBy: [{ periodo: 'desc' }, { idliquidacion: 'desc' }],
  });

  const porCobrador: ReporteComisionCobradorItem[] = [];
  let totalComision = 0;
  let totalComisionBorrador = 0;
  let totalComisionEmitida = 0;
  let totalComisionPagada = 0;
  let detalleReconstruido = false;

  for (const liq of liquidaciones) {
    const totalRecuperadoHistorico = roundMoney(
      decimalToNumber(liq.totalRecuperado),
    );
    const totalComisionHistorico = roundMoney(
      decimalToNumber(liq.totalComision),
    );
    let detalles = liq.detalle.map((d) => ({
      idgestor: d.idgestor,
      nombreGestor: d.nombreGestor,
      monto: decimalToNumber(d.monto),
      ingresoEmpresa: decimalToNumber(d.ingresoEmpresa),
      montoComision: decimalToNumber(d.montoComision),
    }));

    const totalesDetalle = () => ({
      recuperado: roundMoney(detalles.reduce((s, d) => s + d.monto, 0)),
      comision: roundMoney(detalles.reduce((s, d) => s + d.montoComision, 0)),
    });
    const detalleNoCuadra =
      totalesDetalle().recuperado !== totalRecuperadoHistorico ||
      totalesDetalle().comision !== totalComisionHistorico;
    const validarContraHistorico = !rango || esPeriodoMensual;
    let detalleReemplazado = false;

    if (
      detalleNoCuadra &&
      validarContraHistorico
    ) {
      const simulacion = await simularLiquidacion(
        idmandante,
        liq.periodo,
        idusuario,
      );
      const simulacionCuadra =
        roundMoney(simulacion.totalRecuperado) === totalRecuperadoHistorico &&
        roundMoney(simulacion.totalComision) === totalComisionHistorico;
      if (simulacion.detalle.length > 0 && simulacionCuadra) {
        detalles = simulacion.detalle.map((d) => ({
          idgestor: d.idgestor,
          nombreGestor: d.nombreGestor,
          monto: d.monto,
          ingresoEmpresa: d.ingresoEmpresa,
          montoComision: d.montoComision,
        }));
        detalleReemplazado = true;
        detalleReconstruido = true;
      }
    }

    if (
      detalles.length === 0 ||
      (validarContraHistorico && detalleNoCuadra && !detalleReemplazado)
    ) {
      const totalRecuperado = totalRecuperadoHistorico;
      const comision = totalComisionHistorico;

      // Mantener visibles los totales históricos aunque falte el desglose por
      // cobrador. La etiqueta evita atribuir importes a una persona sin datos.
      if (totalRecuperado !== 0 || comision !== 0) {
        totalComision += comision;
        if (liq.estado === 'BORRADOR') {
          totalComisionBorrador += comision;
        } else if (liq.estado === 'EMITIDA') {
          totalComisionEmitida += comision;
        } else if (liq.estado === 'PAGADA') {
          totalComisionPagada += comision;
        }

        porCobrador.push({
          idliquidacion: liq.idliquidacion,
          periodo: liq.periodo,
          estado: liq.estado,
          idgestor: null,
          nombreGestor: 'Detalle histórico no disponible',
          cantidadPagos: null,
          totalRecuperado,
          totalIngresoEmpresa: null,
          totalComision: roundMoney(comision),
        });
      }
      continue;
    }

    const porGestor = new Map<
      string,
      {
        idgestor: number | null;
        nombreGestor: string;
        cantidadPagos: number;
        totalRecuperado: number;
        totalIngresoEmpresa: number;
        totalComision: number;
      }
    >();

    for (const d of detalles) {
      const key = d.idgestor != null ? String(d.idgestor) : 'null';
      const prev = porGestor.get(key) ?? {
        idgestor: d.idgestor,
        nombreGestor: d.nombreGestor ?? 'Sin gestor',
        cantidadPagos: 0,
        totalRecuperado: 0,
        totalIngresoEmpresa: 0,
        totalComision: 0,
      };
      prev.cantidadPagos += 1;
      prev.totalRecuperado += d.monto;
      prev.totalIngresoEmpresa += d.ingresoEmpresa;
      prev.totalComision += d.montoComision;
      porGestor.set(key, prev);
    }

    for (const g of porGestor.values()) {
      const comision = roundMoney(g.totalComision);
      totalComision += comision;
      if (liq.estado === 'BORRADOR') {
        totalComisionBorrador += comision;
      } else if (liq.estado === 'EMITIDA') {
        totalComisionEmitida += comision;
      } else if (liq.estado === 'PAGADA') {
        totalComisionPagada += comision;
      }

      porCobrador.push({
        idliquidacion: liq.idliquidacion,
        periodo: liq.periodo,
        estado: liq.estado,
        idgestor: g.idgestor,
        nombreGestor: g.nombreGestor,
        cantidadPagos: g.cantidadPagos,
        totalRecuperado: roundMoney(g.totalRecuperado),
        totalIngresoEmpresa: roundMoney(g.totalIngresoEmpresa),
        totalComision: comision,
      });
    }
  }

  porCobrador.sort((a, b) => {
    if (a.periodo !== b.periodo) {
      return b.periodo.localeCompare(a.periodo);
    }
    return b.totalComision - a.totalComision;
  });

  return {
    idmandante,
    mandanteCodigo: mandante.codigo,
    mandanteNombre: mandante.nombre,
    periodo: periodoLabel,
    totalComision: roundMoney(totalComision),
    totalComisionBorrador: roundMoney(totalComisionBorrador),
    totalComisionEmitida: roundMoney(totalComisionEmitida),
    totalComisionPagada: roundMoney(totalComisionPagada),
    cantidadLiquidaciones: liquidaciones.length,
    ...(detalleReconstruido ? { detalleReconstruido: true } : {}),
    porCobrador,
  };
}
