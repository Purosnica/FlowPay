/**
 * Anulación de pagos (soft-delete + reverso si estaba conciliado).
 */

import { Prisma } from '@prisma/client';
import { GraphQLValidationError } from '@/lib/errors/graphql-errors';
import { decimalToNumber } from '@/lib/cobranza/decimal-utils';
import { registrarAuditoria } from '@/lib/cobranza/auditoria-service';
import {
  marcarPagoComoNoAplicadoAtomico,
} from '@/lib/cobranza/pago-aplicacion-service';
import { revertirPagoDelPrestamo } from '@/lib/contexts/liquidacion';
import { puedeAnularPago } from '@/lib/logic/pago-estado-logic';
import { puedeRegenerarLiquidacion } from '@/lib/logic/liquidacion-estado-logic';

type Tx = Prisma.TransactionClient;

type PagoConLiquidaciones = {
  deletedAt?: Date | null;
  liquidacionDetalles: Array<{
    idliquidacion: number;
    liquidacion: { estado: string; deletedAt?: Date | null };
  }>;
};

export function assertPuedeAnularPago(pago: PagoConLiquidaciones): void {
  if (!puedeAnularPago(pago)) {
    throw new GraphQLValidationError('El pago ya está anulado.');
  }

  const enLiquidacionInmutable = pago.liquidacionDetalles.find(
    (d) =>
      d.liquidacion.deletedAt == null &&
      !puedeRegenerarLiquidacion(d.liquidacion.estado),
  );
  if (enLiquidacionInmutable) {
    const estado = enLiquidacionInmutable.liquidacion.estado;
    throw new GraphQLValidationError(
      estado === 'EMITIDA' || estado === 'PAGADA'
        ? 'No se puede anular un pago incluido en una liquidación emitida o pagada.'
        : `No se puede anular un pago incluido en una liquidación en estado ${estado}.`,
    );
  }
}

export async function anularPagoEnTransaccion(
  tx: Tx,
  pago: { idpago: number },
  idusuario: number | undefined,
): Promise<void> {
  const pagoActual = await tx.tbl_pago.findUnique({
    where: { idpago: pago.idpago },
    include: {
      liquidacionDetalles: {
        select: {
          iddetalle: true,
          idliquidacion: true,
          liquidacion: {
            select: { estado: true, deletedAt: true },
          },
        },
      },
    },
  });
  if (!pagoActual) {
    throw new GraphQLValidationError('Pago no encontrado.');
  }
  assertPuedeAnularPago(pagoActual);

  const liquidacionesBorradorActualizadas: number[] = [];
  for (const detalle of pagoActual.liquidacionDetalles) {
    const liquidacion = detalle.liquidacion;

    if (liquidacion.deletedAt == null) {
      // Toma el lock de la liquidación y confirma el estado dentro de la
      // transacción para no quitar el detalle después de que se haya emitido.
      const bloqueada = await tx.tbl_liquidacion.updateMany({
        where: {
          idliquidacion: detalle.idliquidacion,
          estado: 'BORRADOR',
          deletedAt: null,
        },
        data: { updatedAt: new Date() },
      });
      if (bloqueada.count !== 1) {
        throw new GraphQLValidationError(
          'La liquidación cambió de estado. Actualice e intente anular el pago de nuevo.',
        );
      }

      const eliminado = await tx.tbl_liquidacion_detalle.deleteMany({
        where: {
          idliquidacion: detalle.idliquidacion,
          idpago: pagoActual.idpago,
        },
      });
      if (eliminado.count !== 1) {
        throw new GraphQLValidationError(
          'El detalle de la liquidación cambió. Actualice e intente anular el pago de nuevo.',
        );
      }

      const totales = await tx.tbl_liquidacion_detalle.aggregate({
        where: { idliquidacion: detalle.idliquidacion },
        _sum: { monto: true, montoComision: true },
      });
      await tx.tbl_liquidacion.update({
        where: { idliquidacion: detalle.idliquidacion },
        data: {
          totalRecuperado:
            totales._sum.monto ?? new Prisma.Decimal(0),
          totalComision:
            totales._sum.montoComision ?? new Prisma.Decimal(0),
        },
      });
      liquidacionesBorradorActualizadas.push(detalle.idliquidacion);
    } else {
      // Los borradores anulados son históricos, pero sus detalles no deben
      // impedir que el pago se use en una liquidación posterior.
      await tx.tbl_liquidacion_detalle.deleteMany({
        where: {
          idliquidacion: detalle.idliquidacion,
          idpago: pagoActual.idpago,
        },
      });
    }
  }

  const monto = decimalToNumber(pagoActual.monto);

  if (pagoActual.aplicado) {
    const desmarcado = await marcarPagoComoNoAplicadoAtomico(tx, pagoActual.idpago);
    if (desmarcado) {
      await revertirPagoDelPrestamo(tx, {
        idprestamo: pagoActual.idprestamo,
        monto,
        idpago: pagoActual.idpago,
        idusuario,
      });
    }
  }

  await tx.tbl_pago.update({
    where: { idpago: pagoActual.idpago },
    data: { deletedAt: new Date() },
  });

  await registrarAuditoria(tx, {
    idusuario,
    entidad: 'tbl_pago',
    entidadId: pagoActual.idpago,
    accion: 'ANULAR',
    detalle: JSON.stringify({
      idprestamo: pagoActual.idprestamo,
      monto,
      estabaAplicado: pagoActual.aplicado,
      liquidacionesBorradorActualizadas,
    }),
  });
}
