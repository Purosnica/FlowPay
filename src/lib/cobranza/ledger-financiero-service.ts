import type { Prisma, PrismaClient } from '@prisma/client';
import { GraphQLValidationError } from '@/lib/errors/graphql-errors';
import { decimalToNumber, roundMoney } from './decimal-utils';
import { finDiaEnZona } from '@/lib/utils/timezone';
import { registrarAuditoria } from './auditoria-service';
import { sincronizarEstadoPorSaldo } from './estado-prestamo-service';

type Tx = Prisma.TransactionClient | PrismaClient;

export const TIPOS_MOVIMIENTO_FINANCIERO = [
  'SALDO_INICIAL_MIGRADO', 'PAGO', 'REVERSO_PAGO', 'DESCUENTO',
  'CONDONACION', 'CASTIGO', 'AJUSTE_DEBITO', 'AJUSTE_CREDITO',
  'CORRECCION_MIGRACION', 'REFINANCIAMIENTO',
] as const;

export async function registrarMovimientoFinanciero(
  tx: Tx,
  input: {
    idmandante: number; idprestamo: number; idcliente: number; tipoMovimiento: string;
    monto: number; moneda: string; impactoSaldo: number; saldoAnterior: number;
    fechaOperacion: Date; idpago?: number | null; idacuerdo?: number | null;
    creadoPor?: number | null; motivo?: string | null; metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const saldoPosterior = roundMoney(input.saldoAnterior + input.impactoSaldo);
  if (saldoPosterior < -0.001) {
    throw new GraphQLValidationError('El movimiento produciría un saldo negativo.');
  }
  await tx.tbl_movimiento_financiero.create({
    data: {
      ...input,
      monto: roundMoney(input.monto), montoBase: roundMoney(input.monto), monedaBase: input.moneda,
      impactoSaldo: roundMoney(input.impactoSaldo), saldoAnterior: roundMoney(input.saldoAnterior), saldoPosterior,
      metadata: input.metadata ? JSON.stringify(input.metadata) : null,
    },
  });
}

export async function ajustarSaldoPrestamo(
  tx: Prisma.TransactionClient,
  input: {
    idprestamo: number;
    saldoNuevo: number;
    motivo: string;
    idusuario: number;
  },
): Promise<{ saldoAnterior: number; saldoNuevo: number }> {
  const prestamo = await tx.tbl_prestamo.findUnique({
    where: { idprestamo: input.idprestamo },
    select: {
      idprestamo: true,
      idmandante: true,
      idcliente: true,
      moneda: true,
      saldoTotal: true,
      version: true,
      deletedAt: true,
    },
  });
  if (!prestamo || prestamo.deletedAt) {
    throw new GraphQLValidationError('Préstamo no encontrado.');
  }

  const saldoAnterior = roundMoney(decimalToNumber(prestamo.saldoTotal));
  const saldoLedger = await calcularSaldoLedger(tx, input.idprestamo);
  const saldoNuevo = roundMoney(input.saldoNuevo);
  const impactoSaldo = roundMoney(saldoNuevo - saldoAnterior);
  if (impactoSaldo === 0) {
    throw new GraphQLValidationError('El saldo nuevo debe ser distinto al saldo actual.');
  }

  // Serializa el ajuste con pagos y otros cambios que usan el mismo control optimista.
  const actualizado = await tx.tbl_prestamo.updateMany({
    where: {
      idprestamo: input.idprestamo,
      version: prestamo.version,
      deletedAt: null,
    },
    data: { version: { increment: 1 } },
  });
  if (actualizado.count !== 1) {
    throw new GraphQLValidationError(
      'El préstamo cambió durante el ajuste. Recargue e intente de nuevo.',
    );
  }

  // Conciliar el saldo cargado contra el ledger antes de aplicar el ajuste.
  // Mantiene la conciliacion y el cambio solicitado en el historial.
  const diferenciaLedger = roundMoney(saldoAnterior - saldoLedger);
  if (diferenciaLedger !== 0) {
    await registrarMovimientoFinanciero(tx, {
      idmandante: prestamo.idmandante,
      idprestamo: prestamo.idprestamo,
      idcliente: prestamo.idcliente,
      tipoMovimiento: 'CORRECCION_MIGRACION',
      monto: Math.abs(diferenciaLedger),
      moneda: prestamo.moneda,
      impactoSaldo: diferenciaLedger,
      saldoAnterior: saldoLedger,
      fechaOperacion: new Date(),
      creadoPor: input.idusuario,
      motivo: `Conciliacion previa al ajuste: ${input.motivo}`,
      metadata: {
        origen: 'ajuste_manual',
        subtipo: 'conciliacion_saldo_cargado',
        saldoPersistido: saldoAnterior,
        saldoLedgerAnterior: saldoLedger,
      },
    });
  }

  await registrarMovimientoFinanciero(tx, {
    idmandante: prestamo.idmandante,
    idprestamo: prestamo.idprestamo,
    idcliente: prestamo.idcliente,
    tipoMovimiento: impactoSaldo > 0 ? 'AJUSTE_DEBITO' : 'AJUSTE_CREDITO',
    monto: Math.abs(impactoSaldo),
    moneda: prestamo.moneda,
    impactoSaldo,
    saldoAnterior,
    fechaOperacion: new Date(),
    creadoPor: input.idusuario,
    motivo: input.motivo,
    metadata: { origen: 'ajuste_manual', saldoNuevo },
  });

  await tx.tbl_prestamo.update({
    where: { idprestamo: input.idprestamo },
    data: { saldoTotal: saldoNuevo },
  });

  await sincronizarEstadoPorSaldo(
    tx,
    input.idprestamo,
    input.idusuario,
    'Estado actualizado por ajuste manual de saldo',
  );
  await registrarAuditoria(tx, {
    idusuario: input.idusuario,
    entidad: 'prestamo',
    entidadId: input.idprestamo,
    accion: 'ajuste_saldo',
    detalle: JSON.stringify({
      saldoAnterior,
      saldoNuevo,
      impactoSaldo,
      motivo: input.motivo,
    }),
  });

  return { saldoAnterior, saldoNuevo };
}

export async function obtenerSaldoAlCorte(
  tx: Tx, idprestamo: number, fecha: Date,
): Promise<number> {
  const movimientos = await tx.tbl_movimiento_financiero.aggregate({
    where: { idprestamo, fechaOperacion: { lt: finDiaEnZona(fecha) } },
    _sum: { impactoSaldo: true },
  });
  return roundMoney(decimalToNumber(movimientos._sum.impactoSaldo));
}

export async function calcularSaldoLedger(
  tx: Tx,
  idprestamo: number,
): Promise<number> {
  const movimientos = await tx.tbl_movimiento_financiero.aggregate({
    where: { idprestamo },
    _sum: { impactoSaldo: true },
  });
  return roundMoney(decimalToNumber(movimientos._sum.impactoSaldo));
}

export async function validarSaldoPrestamo(
  tx: Tx,
  idprestamo: number,
): Promise<{ saldoPersistido: number; saldoLedger: number; diferencia: number; ok: boolean }> {
  const prestamo = await tx.tbl_prestamo.findUnique({
    where: { idprestamo }, select: { saldoTotal: true },
  });
  if (!prestamo) throw new GraphQLValidationError('Préstamo no encontrado.');
  const saldoPersistido = roundMoney(decimalToNumber(prestamo.saldoTotal));
  const saldoLedger = await calcularSaldoLedger(tx, idprestamo);
  const diferencia = roundMoney(saldoPersistido - saldoLedger);
  return { saldoPersistido, saldoLedger, diferencia, ok: diferencia === 0 };
}
