import { prisma } from './src/lib/prisma';

async function main() {
  const jobs = await prisma.tbl_importacion_job.findMany({
    where: {
      nombreArchivo: 'FlowPay_Leon-Chinandega_Cartera_2026-11-09_SIN_DUPLICADOS.xlsx',
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: {
      idjob: true,
      estado: true,
      tipo: true,
      progresoPct: true,
      filasProcesadas: true,
      filasTotales: true,
      error: true,
      createdAt: true,
      iniciadoEn: true,
      finalizadoEn: true,
      updatedAt: true,
    },
  });
  const cargas = await prisma.tbl_carga_cartera.findMany({
    where: {
      nombreArchivo: 'FlowPay_Leon-Chinandega_Cartera_2026-11-09_SIN_DUPLICADOS.xlsx',
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: {
      idcarga: true,
      estado: true,
      totalPrestamos: true,
      prestamosNuevos: true,
      prestamosActualizados: true,
      prestamosErrores: true,
      motivoReversion: true,
      createdAt: true,
      fechaReversion: true,
    },
  });
  const cortes = await prisma.tbl_prestamo_corte.groupBy({
    by: ['idcarga'],
    where: { idcarga: { in: cargas.map((c) => c.idcarga) } },
    _count: { _all: true },
  });
  console.log(JSON.stringify({ jobs, cargas, cortes }));
}

main().finally(() => prisma.$disconnect());
