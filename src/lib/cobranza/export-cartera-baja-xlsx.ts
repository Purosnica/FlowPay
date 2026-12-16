import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { requerirAccesoMandante } from '@/lib/cobranza/mandante-scope';

const COLUMNAS = [
  'Fila original',
  'Resultado de baja',
  'Detalle del resultado',
  'Número de préstamo',
  'Código único',
  'Número de cuenta',
  'Tipo de persona',
  'Razón social',
  'Nombre comercial',
  'Primer nombre',
  'Segundo nombre',
  'Primer apellido',
  'Segundo apellido',
  'Tipo de documento',
  'Número de documento',
  'Fecha de nacimiento',
  'Vencimiento del documento',
  'Género',
  'Estado civil',
  'Ocupación',
  'País',
  'Departamento',
  'Ciudad',
  'Dirección',
  'Código postal',
  'Teléfono',
  'Celular',
  'Correo',
  'Sitio web',
  'Contacto de empresa',
  'Cargo de contacto',
  'Teléfono de contacto',
  'Correo de contacto',
  'Es PEP',
  'Observaciones del cliente',
  'Cartera/campaña',
  'Agencia',
  'Ruta',
  'Tipo de crédito',
  'Modelo de pago',
  'Cobrador registrado al validar',
  'Cobrador actual',
  'Plazo en meses',
  'Fecha del préstamo',
  'Fecha de vencimiento',
  'Última fecha de pago',
  'Estado registrado al validar',
  'Estado actual',
  'Moneda',
  'Tipo de cambio',
  'Saldo registrado al validar',
  'Saldo actual',
  'Días de mora actuales',
  'Monto del préstamo',
  'Interés',
  'Interés moratorio',
  'Comisión CAV',
  'Comisión INSITU',
  'Mantenimiento de valor',
  'Gestión de cobranza',
  'Seguro SVSD',
  'Cargos administrativos',
  'Devolución de saldo a favor',
  'Descuentos del archivo',
  'Reportable a central de riesgo',
  'Fecha efectiva de baja',
  'Estado de gestión actual',
  'Fecha de reactivación',
];

function fechaExcel(value: Date | null | undefined): string {
  return value ? value.toISOString().slice(0, 10) : '';
}

function decimalExcel(value: { toString(): string } | null | undefined): number | '' {
  return value == null ? '' : Number(value.toString());
}

export async function generarCarteraBajaXlsx(idlote: number, idusuario: number) {
  const lote = await prisma.tbl_baja_mandante_lote.findUnique({
    where: { idlote },
    include: {
      mandante: { select: { codigo: true, nombre: true } },
      detalles: {
        orderBy: { fila: 'asc' },
        include: {
          prestamo: {
            include: {
              cliente: {
                include: {
                  tipodocumento: { select: { descripcion: true } },
                  tipopersona: { select: { descripcion: true } },
                  genero: { select: { descripcion: true } },
                  estadocivil: { select: { descripcion: true } },
                  ocupacion: { select: { descripcion: true } },
                  pais: { select: { descripcion: true } },
                  departamento: { select: { descripcion: true } },
                },
              },
              campana: { select: { nombre: true } },
              agencia: { select: { codigo: true, nombre: true } },
              ruta: { select: { nombre: true } },
              tipocredito: { select: { descripcion: true } },
              modelopago: { select: { descripcion: true } },
              gestor: { select: { nombre: true } },
            },
          },
        },
      },
    },
  });

  if (!lote) throw new Error('Lote no encontrado.');
  await requerirAccesoMandante(idusuario, lote.idmandante);

  const idsGestoresAnteriores = [...new Set(
    lote.detalles
      .map((detalle) => detalle.idgestorAnterior)
      .filter((id): id is number => id !== null),
  )];
  const gestoresAnteriores = idsGestoresAnteriores.length
    ? await prisma.tbl_usuario.findMany({
        where: { idusuario: { in: idsGestoresAnteriores } },
        select: { idusuario: true, nombre: true },
      })
    : [];
  const nombreGestorAnterior = new Map<number, string>(
    gestoresAnteriores.map((gestor): [number, string] => [gestor.idusuario, gestor.nombre]),
  );

  const filas = lote.detalles.map((detalle) => {
    const prestamo = detalle.prestamo;
    const cliente = prestamo?.cliente;
    return [
      detalle.fila,
      detalle.reactivadoAt ? 'REACTIVADO' : detalle.resultado,
      detalle.mensaje ?? '',
      detalle.numeroPtmo,
      prestamo?.codigoUnico ?? '',
      prestamo?.noCuenta ?? '',
      cliente?.tipopersona.descripcion ?? '',
      cliente?.razon_social ?? '',
      cliente?.nombre_comercial ?? '',
      cliente?.primer_nombres ?? '',
      cliente?.segundo_nombres ?? '',
      cliente?.primer_apellido ?? '',
      cliente?.segundo_apellido ?? '',
      cliente?.tipodocumento.descripcion ?? '',
      cliente?.numerodocumento ?? '',
      fechaExcel(cliente?.fechanacimiento),
      fechaExcel(cliente?.fechavencimientodoc),
      cliente?.genero?.descripcion ?? '',
      cliente?.estadocivil?.descripcion ?? '',
      cliente?.ocupacion?.descripcion ?? '',
      cliente?.pais.descripcion ?? '',
      cliente?.departamento?.descripcion ?? '',
      cliente?.ciudad ?? '',
      cliente?.direccion ?? '',
      cliente?.codigopostal ?? '',
      cliente?.telefono ?? '',
      cliente?.celular ?? '',
      cliente?.email ?? '',
      cliente?.sitioweb ?? '',
      cliente?.contacto_nombre ?? '',
      cliente?.contacto_cargo ?? '',
      cliente?.contacto_telefono ?? '',
      cliente?.contacto_email ?? '',
      cliente?.espep ? 'Sí' : 'No',
      cliente?.observaciones ?? '',
      prestamo?.campana?.nombre ?? '',
      prestamo?.agencia ? `${prestamo.agencia.codigo} - ${prestamo.agencia.nombre}` : '',
      prestamo?.ruta?.nombre ?? '',
      prestamo?.tipocredito?.descripcion ?? '',
      prestamo?.modelopago?.descripcion ?? '',
      detalle.idgestorAnterior == null ? '' : nombreGestorAnterior.get(detalle.idgestorAnterior) ?? '',
      prestamo?.gestor?.nombre ?? '',
      prestamo?.plazoMeses ?? '',
      fechaExcel(prestamo?.fechaPrestamo),
      fechaExcel(prestamo?.fechaVencimiento),
      fechaExcel(prestamo?.ultimaFechaPago),
      detalle.estadoAnterior ?? '',
      prestamo?.estado ?? '',
      prestamo?.moneda ?? '',
      decimalExcel(prestamo?.tipoCambio),
      decimalExcel(detalle.saldoSnapshot),
      decimalExcel(prestamo?.saldoTotal),
      prestamo?.diasMora ?? '',
      decimalExcel(prestamo?.montoPrestamo),
      decimalExcel(prestamo?.interes),
      decimalExcel(prestamo?.interesMoratorio),
      decimalExcel(prestamo?.comisionCav),
      decimalExcel(prestamo?.comisionInsitu),
      decimalExcel(prestamo?.mantenimientoValor),
      decimalExcel(prestamo?.gestionCobranza),
      decimalExcel(prestamo?.seguroSvsd),
      decimalExcel(prestamo?.cargosAdmin),
      decimalExcel(prestamo?.devolucionSaldoFavor),
      decimalExcel(prestamo?.descuentosArchivo),
      prestamo ? (prestamo.reportableCentralRiesgo ? 'Sí' : 'No') : '',
      fechaExcel(lote.fechaEfectiva),
      prestamo ? (prestamo.gestionActiva ? 'Activa' : 'Retirada') : '',
      fechaExcel(detalle.reactivadoAt),
    ];
  });

  const cartera = XLSX.utils.aoa_to_sheet([COLUMNAS, ...filas]);
  cartera['!cols'] = COLUMNAS.map((header) => ({ wch: Math.min(34, Math.max(14, header.length + 2)) }));
  if (filas.length > 0) {
    cartera['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: filas.length, c: COLUMNAS.length - 1 } }) };
  }

  const resumen = XLSX.utils.aoa_to_sheet([
    ['Código de lote', lote.codigo],
    ['Mandante', lote.mandante.nombre],
    ['Código de mandante', lote.mandante.codigo],
    ['Estado del lote', lote.estado],
    ['Motivo de baja', lote.motivo],
    ['Fecha efectiva', fechaExcel(lote.fechaEfectiva)],
    ['Referencia del mandante', lote.referenciaMandante ?? ''],
    ['Observaciones', lote.observaciones ?? ''],
    ['Archivo fuente', lote.nombreArchivo],
    ['Préstamos recibidos', lote.totalRecibidos],
    ['Préstamos elegibles', lote.totalElegibles],
    ['Préstamos retirados', lote.totalExitosos],
    ['Préstamos rechazados', lote.totalRechazados],
    ['Saldo total al retiro', decimalExcel(lote.saldoRetirado)],
    ['Nota', 'Saldo, estado y cobrador anterior son datos guardados al validar el lote. Los demás datos corresponden al registro actual de FlowPay.'],
  ]);
  resumen['!cols'] = [{ wch: 30 }, { wch: 100 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, cartera, 'Cartera');
  XLSX.utils.book_append_sheet(workbook, resumen, 'Datos del lote');
  const contenido = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;

  return {
    nombreArchivo: `${lote.codigo}-cartera-completa.xlsx`,
    contenido,
  };
}
