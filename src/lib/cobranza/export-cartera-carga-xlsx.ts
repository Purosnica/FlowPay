import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { requerirAccesoMandante } from '@/lib/cobranza/mandante-scope';

const COLUMNAS = [
  'Número de préstamo',
  'Código único',
  'Número de cuenta',
  'Fecha de corte',
  'Estado al corte',
  'Saldo al corte',
  'Días de mora al corte',
  'Estado actual',
  'Saldo actual',
  'Días de mora actuales',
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
  'Cobrador actual',
  'Plazo en meses',
  'Fecha del préstamo',
  'Fecha de vencimiento',
  'Última fecha de pago',
  'Moneda',
  'Tipo de cambio',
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
];

function fechaExcel(value: Date | null | undefined): string {
  return value ? value.toISOString().slice(0, 10) : '';
}

function decimalExcel(value: { toString(): string } | null | undefined): number | '' {
  return value == null ? '' : Number(value.toString());
}

export async function generarCarteraCargaXlsx(idcarga: number, idusuario: number) {
  const carga = await prisma.tbl_carga_cartera.findUnique({
    where: { idcarga },
    select: {
      idcarga: true,
      idmandante: true,
      nombreArchivo: true,
      fechaCorte: true,
      estado: true,
      totalPrestamos: true,
      saldoTotal: true,
      createdAt: true,
      mandante: { select: { codigo: true, nombre: true } },
      campana: { select: { nombre: true } },
    },
  });
  if (!carga) return null;
  await requerirAccesoMandante(idusuario, carga.idmandante);

  const cortes = await prisma.tbl_prestamo_corte.findMany({
    where: { idcarga },
    orderBy: [{ idprestamo: 'asc' }, { idcorte: 'asc' }],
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
  });
  if (cortes.length === 0) return null;

  const filas = cortes.map((corte) => {
    const prestamo = corte.prestamo;
    const cliente = prestamo.cliente;
    return [
      prestamo.noPrestamo,
      prestamo.codigoUnico,
      prestamo.noCuenta ?? '',
      fechaExcel(corte.fechaCorte),
      corte.estado,
      decimalExcel(corte.saldoTotal),
      corte.diasMora,
      prestamo.estado,
      decimalExcel(prestamo.saldoTotal),
      prestamo.diasMora,
      cliente.tipopersona.descripcion,
      cliente.razon_social ?? '',
      cliente.nombre_comercial ?? '',
      cliente.primer_nombres,
      cliente.segundo_nombres ?? '',
      cliente.primer_apellido ?? '',
      cliente.segundo_apellido ?? '',
      cliente.tipodocumento.descripcion,
      cliente.numerodocumento,
      fechaExcel(cliente.fechanacimiento),
      fechaExcel(cliente.fechavencimientodoc),
      cliente.genero?.descripcion ?? '',
      cliente.estadocivil?.descripcion ?? '',
      cliente.ocupacion?.descripcion ?? '',
      cliente.pais.descripcion,
      cliente.departamento?.descripcion ?? '',
      cliente.ciudad ?? '',
      cliente.direccion ?? '',
      cliente.codigopostal ?? '',
      cliente.telefono ?? '',
      cliente.celular ?? '',
      cliente.email ?? '',
      cliente.sitioweb ?? '',
      cliente.contacto_nombre ?? '',
      cliente.contacto_cargo ?? '',
      cliente.contacto_telefono ?? '',
      cliente.contacto_email ?? '',
      cliente.espep ? 'Sí' : 'No',
      cliente.observaciones ?? '',
      prestamo.campana?.nombre ?? '',
      prestamo.agencia ? `${prestamo.agencia.codigo} - ${prestamo.agencia.nombre}` : '',
      prestamo.ruta?.nombre ?? '',
      prestamo.tipocredito?.descripcion ?? '',
      prestamo.modelopago?.descripcion ?? '',
      prestamo.gestor?.nombre ?? '',
      prestamo.plazoMeses ?? '',
      fechaExcel(prestamo.fechaPrestamo),
      fechaExcel(prestamo.fechaVencimiento),
      fechaExcel(prestamo.ultimaFechaPago),
      prestamo.moneda,
      decimalExcel(prestamo.tipoCambio),
      decimalExcel(prestamo.montoPrestamo),
      decimalExcel(prestamo.interes),
      decimalExcel(prestamo.interesMoratorio),
      decimalExcel(prestamo.comisionCav),
      decimalExcel(prestamo.comisionInsitu),
      decimalExcel(prestamo.mantenimientoValor),
      decimalExcel(prestamo.gestionCobranza),
      decimalExcel(prestamo.seguroSvsd),
      decimalExcel(prestamo.cargosAdmin),
      decimalExcel(prestamo.devolucionSaldoFavor),
      decimalExcel(prestamo.descuentosArchivo),
      prestamo.reportableCentralRiesgo ? 'Sí' : 'No',
    ];
  });

  const cartera = XLSX.utils.aoa_to_sheet([COLUMNAS, ...filas]);
  cartera['!cols'] = COLUMNAS.map((header) => ({ wch: Math.min(34, Math.max(14, header.length + 2)) }));
  cartera['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: filas.length, c: COLUMNAS.length - 1 },
    }),
  };

  const resumen = XLSX.utils.aoa_to_sheet([
    ['Carga', carga.idcarga],
    ['Mandante', carga.mandante.nombre],
    ['Código de mandante', carga.mandante.codigo],
    ['Cartera/campaña', carga.campana.nombre],
    ['Archivo registrado', carga.nombreArchivo],
    ['Estado de la carga', carga.estado],
    ['Fecha de corte', fechaExcel(carga.fechaCorte)],
    ['Fecha de importación', fechaExcel(carga.createdAt)],
    ['Préstamos registrados en esta descarga', cortes.length],
    ['Saldo total registrado en la carga', decimalExcel(carga.saldoTotal)],
    ['Nota', 'Saldo, mora y estado al corte son históricos. Los demás datos corresponden al registro actual de FlowPay; el archivo Excel original no se conserva en el historial de cargas.'],
  ]);
  resumen['!cols'] = [{ wch: 38 }, { wch: 120 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, cartera, 'Cartera');
  XLSX.utils.book_append_sheet(workbook, resumen, 'Datos de carga');
  const contenido = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer;
  return {
    nombreArchivo: `carga-${carga.idcarga}-cartera-${fechaExcel(carga.fechaCorte)}.xlsx`,
    contenido,
  };
}
