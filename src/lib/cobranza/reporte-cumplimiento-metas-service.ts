import { prisma } from '@/lib/prisma';
import { requerirAccesoMandante } from './mandante-scope';
import { decimalToNumber, roundMoney } from './decimal-utils';
import { diasEnRango, factorMesesEnRango, parsePeriodo } from './periodo-utils';
import { obtenerIdsEquipo } from './equipo-scope';
import { resolverIdGestorPago } from './pago-atributacion';
import { ROL } from '@/lib/permissions/role-codes';
import {
  obtenerMetaGestionesSemanaUsuario,
  obtenerMetaRecuperacionMes,
} from './configuracion-cobranza-service';
import type {
  ReporteCumplimientoMetaItem,
  ReporteCumplimientoMetas,
} from '@/types/cobranza';

/**
 * Cumplimiento de metas de recuperación/gestiones por cobrador.
 */
export async function obtenerReporteCumplimientoMetas(
  idmandante: number,
  idusuario: number,
  periodo: string,
): Promise<ReporteCumplimientoMetas> {
  await requerirAccesoMandante(idusuario, idmandante);

  const mandante = await prisma.tbl_mandante.findFirst({
    where: { idmandante, deletedAt: null },
    select: { codigo: true, nombre: true },
  });
  if (!mandante) {
    throw new Error('Mandante no encontrado.');
  }

  const rango = parsePeriodo(periodo);
  const { inicio, fin, periodo: periodoNorm } = rango;
  const factorMeses = factorMesesEnRango(rango);
  const factorSemanas = diasEnRango(rango) / 7;
  const equipoIds = await obtenerIdsEquipo(idusuario);

  const cobradorIds =
    equipoIds.length > 0
      ? await prisma.tbl_usuario.findMany({
          where: {
            idusuario: { in: equipoIds },
            activo: true,
            deletedAt: null,
            rol: { codigo: ROL.COBRADOR },
          },
          select: { idusuario: true, nombre: true },
        })
      : [];

  const metaMensualMandante = await obtenerMetaRecuperacionMes(idmandante);
  const metaRecuperacionMandante = roundMoney(
    metaMensualMandante * factorMeses,
  );

  const pagosPeriodo = await prisma.tbl_pago.findMany({
    where: {
      idmandante,
      deletedAt: null,
      aplicado: true,
      fechaPago: { gte: inicio, lt: fin },
    },
    select: {
      monto: true,
      idgestor: true,
      prestamo: { select: { idgestorAsignado: true } },
    },
  });
  const recuperadoMandante = roundMoney(
    pagosPeriodo.reduce((total, pago) => total + decimalToNumber(pago.monto), 0),
  );
  const recuperadoPorGestor = new Map<number, number>();
  for (const pago of pagosPeriodo) {
    const idgestor = resolverIdGestorPago(pago);
    if (idgestor == null) continue;
    recuperadoPorGestor.set(
      idgestor,
      (recuperadoPorGestor.get(idgestor) ?? 0) + decimalToNumber(pago.monto),
    );
  }

  const cobradores: ReporteCumplimientoMetaItem[] = [];

  for (const cob of cobradorIds) {
    const [metaMensual, metaGestionesSemanal, gestionesSemana] =
      await Promise.all([
        obtenerMetaRecuperacionMes(idmandante),
        obtenerMetaGestionesSemanaUsuario(cob.idusuario),
        prisma.tbl_gestion.count({
          where: {
            idmandante,
            deletedAt: null,
            idgestor: cob.idusuario,
            fechaGestion: { gte: inicio, lt: fin },
          },
        }),
      ]);

    const metaMes = roundMoney(metaMensual * factorMeses);
    const metaGestionesSemana = roundMoney(
      metaGestionesSemanal * factorSemanas,
    );
    const recuperadoMes = roundMoney(
      recuperadoPorGestor.get(cob.idusuario) ?? 0,
    );
    const pctMetaRecuperacion =
      metaMes > 0 ? roundMoney((recuperadoMes / metaMes) * 100) : 0;
    const pctMetaGestiones =
      metaGestionesSemana > 0
        ? roundMoney((gestionesSemana / metaGestionesSemana) * 100)
        : 0;

    cobradores.push({
      idgestor: cob.idusuario,
      nombre: cob.nombre,
      metaRecuperacionMes: metaMes,
      recuperadoMes,
      pctMetaRecuperacion,
      metaGestionesSemana,
      gestionesSemana,
      pctMetaGestiones,
      metaRecuperacionCumplida: recuperadoMes >= metaMes && metaMes > 0,
      metaGestionesCumplida:
        gestionesSemana >= metaGestionesSemana && metaGestionesSemana > 0,
    });
  }

  cobradores.sort((a, b) => b.pctMetaRecuperacion - a.pctMetaRecuperacion);

  return {
    idmandante,
    mandanteCodigo: mandante.codigo,
    mandanteNombre: mandante.nombre,
    periodo: periodoNorm,
    metaRecuperacionMandante,
    recuperadoMandante,
    pctMetaMandante:
      metaRecuperacionMandante > 0
        ? roundMoney((recuperadoMandante / metaRecuperacionMandante) * 100)
        : 0,
    cobradores,
  };
}
