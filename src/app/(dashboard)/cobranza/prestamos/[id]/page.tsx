'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { PermissionGate } from '@/components/auth/permission-gate';
import { useEsCobrador } from '@/hooks/use-rol';
import { PERMISO } from '@/lib/permissions/permiso-codes';
import { Modal } from '@/components/ui/modal';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GestionForm } from '@/components/cobranza/gestion-form';
import { AcuerdoSimulator } from '@/components/cobranza/acuerdo-simulator';
import { PagoForm } from '@/components/cobranza/pago-form';
import { PagoRapidaModal } from '@/components/cobranza/pago-rapida-modal';
import { ContactoRapidoAcciones } from '@/components/cobranza/contacto-rapido-acciones';
import { FiadorPanel } from '@/components/cobranza/fiador-panel';
import { DocumentoPanel } from '@/components/cobranza/documento-panel';
import { DeudorContactoPanel } from '@/components/cobranza/deudor-contacto-panel';
import { PrestamoCortesPanel } from '@/components/cobranza/prestamo-cortes-panel';
import { HorarioAlerta } from '@/components/cobranza/horario-alerta';
import { EnviarCobroPanel } from '@/components/cobranza/enviar-cobro-panel';
import { PrestamoEstadoHistorialPanel } from '@/components/cobranza/prestamo-estado-historial-panel';
import { PrestamoAsignacionHistorialPanel } from '@/components/cobranza/prestamo-asignacion-historial-panel';
import { PrestamoTimelinePanel } from '@/components/cobranza/prestamo-timeline-panel';
import { PrestamoSaldoDesglosePanel } from '@/components/cobranza/prestamo-saldo-desglose-panel';
import { buildPlantillaContextFromPrestamo } from '@/lib/cobranza/plantilla-mensaje-utils';
import { trackGestionCreated } from '@/lib/analytics/product-analytics';
import { crearIdempotencyKey } from '@/lib/api/idempotency-key';
import { encolarGestionOutbox, estaOffline } from '@/lib/offline/gestion-outbox';
import { PaginatedDataTable } from '@/components/cobranza/paginated-data-table';
import { usePagination } from '@/hooks/use-pagination';
import { useScopedPagination } from '@/hooks/use-scoped-pagination';
import { formatFechaNegocio } from '@/lib/utils/timezone';
import { useGraphQLQuery } from '@/hooks/use-graphql-query';
import { useGraphQLMutation } from '@/hooks/use-graphql-mutation';
import {
  GET_PRESTAMO,
  GET_GESTIONES,
  GET_ACUERDOS,
  GET_PAGOS,
  CREATE_GESTION,
  CREATE_ACUERDO,
  CREATE_PAGO,
  AJUSTAR_SALDO_PRESTAMO,
  UPDATE_PAGO,
  ANULAR_PAGO,
  MARCAR_PAGO_APLICADO,
  ACTUALIZAR_ESTADO_ACUERDO,
  VERIFICAR_HORARIO_COBRANZA,
} from '@/lib/graphql/queries/cobranza.queries';
import {
  type Acuerdo,
  type Gestion,
  type Pago,
  type Prestamo,
  formatearMoneda,
  nombreCompletoCliente,
} from '@/types/cobranza';
import { rutaComprobantePago } from '@/lib/logic/comprobante-pago-logic';
import {
  etiquetaEstadoPago,
  puedeAnularPago,
  puedeConciliarPago,
  puedeEditarPago,
  resolverEstadoPago,
  type EstadoPago,
} from '@/lib/logic/pago-estado-logic';
import { PostPagoAcciones } from '@/components/cobranza/post-pago-acciones';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

import type { ColumnDef } from '@tanstack/react-table';

interface PageProps {
  params: Promise<{ id: string }>;
}

const CLASE_BOTON_ACCION_PRESTAMO =
  'field-touch-target h-11 w-[120px] min-w-0 whitespace-nowrap px-2 text-xs';

export default function PrestamoDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const idprestamo = Number(id);
  const esCobrador = useEsCobrador();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('resumen');
  const [gestionModal, setGestionModal] = useState(false);
  const [pagoRapidoOpen, setPagoRapidoOpen] = useState(false);
  const [ajusteSaldoOpen, setAjusteSaldoOpen] = useState(false);
  const [saldoNuevoInput, setSaldoNuevoInput] = useState('');
  const [motivoAjusteSaldo, setMotivoAjusteSaldo] = useState('');
  const [notaPrefill, setNotaPrefill] = useState('');
  const [ultimoPagoId, setUltimoPagoId] = useState<number | null>(null);
  const [pagoFormKey, setPagoFormKey] = useState(0);
  const [pagoEditando, setPagoEditando] = useState<Pago | null>(null);
  const [pagoAnularId, setPagoAnularId] = useState<number | null>(null);
  const [acuerdoRotoId, setAcuerdoRotoId] = useState<number | null>(null);
  const [masSeccion, setMasSeccion] = useState<
    'contactos' | 'cortes' | 'timeline' | 'estados' | 'cobradores' | 'fiadores' | 'documentos'
  >('timeline');
  const gestionesPagination = usePagination({ initialPageSize: 10 });
  const pagosPagination = useScopedPagination(idprestamo, {
    initialPageSize: 10,
  });

  const { data, isLoading, error } = useGraphQLQuery<{
    prestamo: Prestamo | null;
  }>(GET_PRESTAMO, { id: idprestamo });

  const prestamo = data?.prestamo;
  const prestamoCargado = !!prestamo;

  const { data: gestionesData, isLoading: loadingGestiones } = useGraphQLQuery<{
    gestiones: {
      gestiones: Gestion[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    };
  }>(
    GET_GESTIONES,
    { idprestamo, ...gestionesPagination.queryVars },
    {
      enabled: prestamoCargado && (activeTab === 'gestiones' || activeTab === 'resumen'),
    }
  );

  const { data: acuerdosData } = useGraphQLQuery<{ acuerdos: Acuerdo[] }>(
    GET_ACUERDOS,
    { idprestamo },
    { enabled: prestamoCargado }
  );

  const { data: pagosData, isLoading: loadingPagos } = useGraphQLQuery<{
    pagos: {
      pagos: Pago[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    };
  }>(
    GET_PAGOS,
    { idprestamo, ...pagosPagination.queryVars },
    {
      enabled: prestamoCargado && activeTab === 'pagos',
    }
  );

  const { data: horarioData } = useGraphQLQuery<{
    verificarHorarioCobranza: { permitido: boolean; motivo?: string | null };
  }>(
    VERIFICAR_HORARIO_COBRANZA,
    { idmandante: prestamo?.idmandante },
    { enabled: !!prestamo?.idmandante }
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: [GET_PRESTAMO] });
    queryClient.invalidateQueries({ queryKey: [GET_GESTIONES] });
    queryClient.invalidateQueries({ queryKey: [GET_ACUERDOS] });
    queryClient.invalidateQueries({ queryKey: [GET_PAGOS] });
  };

  const gestionMutation = useGraphQLMutation(CREATE_GESTION, {
    successMessage: 'Gestión registrada correctamente',
    onSuccess: () => {
      trackGestionCreated();
      invalidate();
      setGestionModal(false);
    },
  });

  const acuerdoMutation = useGraphQLMutation(CREATE_ACUERDO, {
    successMessage: 'Acuerdo creado correctamente',
    onSuccess: invalidate,
  });

  const acuerdoEstadoMutation = useGraphQLMutation(ACTUALIZAR_ESTADO_ACUERDO, {
    successMessage: 'Estado del acuerdo actualizado correctamente',
    onSuccess: invalidate,
  });

  const pagoMutation = useGraphQLMutation<{
    createPago: { idpago: number; monto: number; fechaPago: string };
  }>(CREATE_PAGO, {
    successMessage: 'Pago registrado correctamente',
    onSuccess: (result) => {
      invalidate();
      setUltimoPagoId(result.createPago.idpago);
      setPagoFormKey((k) => k + 1);
      setActiveTab('pagos');
    },
  });

  const updatePagoMutation = useGraphQLMutation(UPDATE_PAGO, {
    successMessage: 'Pago actualizado correctamente',
    onSuccess: () => {
      invalidate();
      setPagoEditando(null);
    },
  });

  const anularPagoMutation = useGraphQLMutation(ANULAR_PAGO, {
    successMessage: 'Pago anulado correctamente',
    onSuccess: () => {
      invalidate();
      setPagoAnularId(null);
    },
  });

  const aplicadoMutation = useGraphQLMutation(MARCAR_PAGO_APLICADO, {
    successMessage: 'Pago marcado como aplicado correctamente',
    onSuccess: invalidate,
  });

  const ajusteSaldoMutation = useGraphQLMutation(AJUSTAR_SALDO_PRESTAMO, {
    successMessage: 'Saldo del préstamo actualizado correctamente',
    onSuccess: () => {
      invalidate();
      setAjusteSaldoOpen(false);
      setSaldoNuevoInput('');
      setMotivoAjusteSaldo('');
    },
  });

  const pagoColumns: ColumnDef<Pago>[] = [
    {
      accessorKey: 'fechaPago',
      header: 'Fecha',
      cell: ({ row }) => new Date(row.original.fechaPago).toLocaleDateString('es-NI'),
    },
    {
      accessorKey: 'medio',
      header: 'Medio',
      cell: ({ row }) => row.original.medio ?? '-',
    },
    {
      accessorKey: 'descripcion',
      header: 'Descripción',
      cell: ({ row }) => {
        const desc = row.original.descripcion?.trim();
        if (!desc) {
          return <span className="text-gray-5">—</span>;
        }
        return (
          <span className="line-clamp-2 max-w-[220px]" title={desc}>
            {desc}
          </span>
        );
      },
    },
    {
      accessorKey: 'estado',
      header: 'Estado',
      cell: ({ row }) => {
        const estado =
          (row.original.estado as EstadoPago | undefined) ?? resolverEstadoPago(row.original);
        return etiquetaEstadoPago(estado);
      },
    },
    {
      accessorKey: 'monto',
      header: 'Monto',
      cell: ({ row }) => formatearMoneda(row.original.monto, row.original.moneda),
    },
    {
      id: 'acciones',
      header: '',
      cell: ({ row }) => {
        const pago = row.original;
        const editable = puedeEditarPago(pago);
        const anulable = puedeAnularPago(pago);
        const conciliable = puedeConciliarPago(pago);
        return (
          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
            <Link href={rutaComprobantePago(pago.idpago)}>
              <Button size="sm" variant="outline" className="px-2" title="Ver comprobante">
                Ver
              </Button>
            </Link>
            {editable && (
              <PermissionGate permiso={PERMISO.PAGO_WRITE}>
                <Button
                  size="sm"
                  variant="outline"
                  className="px-2"
                  onClick={() => setPagoEditando(pago)}
                >
                  Editar
                </Button>
              </PermissionGate>
            )}
            {anulable && (
              <PermissionGate permiso={PERMISO.PAGO_WRITE}>
                <Button
                  size="sm"
                  variant="outline"
                  className="px-2"
                  onClick={() => setPagoAnularId(pago.idpago)}
                >
                  Anular
                </Button>
              </PermissionGate>
            )}
            {conciliable && (
              <PermissionGate permiso={PERMISO.PAGO_APPLY}>
                <Button
                  size="sm"
                  variant="outline"
                  className="px-2"
                  disabled={aplicadoMutation.isPending}
                  onClick={() =>
                    aplicadoMutation.mutate({
                      idpago: pago.idpago,
                      aplicado: !pago.aplicado,
                    })
                  }
                >
                  {pago.aplicado ? 'Revertir aplicación' : 'Aplicar'}
                </Button>
              </PermissionGate>
            )}
          </div>
        );
      },
    },
  ];

  const gestionColumns: ColumnDef<Gestion>[] = [
    {
      accessorKey: 'fechaGestion',
      header: 'Fecha',
      cell: ({ row }) => formatFechaNegocio(row.original.fechaGestion),
    },
    {
      accessorKey: 'codaccion.codigo',
      header: 'Acción',
      cell: ({ row }) => row.original.codaccion?.codigo ?? '-',
    },
    {
      accessorKey: 'codresult.codigo',
      header: 'Resultado',
      cell: ({ row }) => row.original.codresult?.codigo ?? '-',
    },
    { accessorKey: 'nota', header: 'Nota' },
    {
      accessorKey: 'gestor.nombre',
      header: 'Gestor',
      cell: ({ row }) => row.original.gestor.nombre,
    },
  ];

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error || !prestamo) {
    return (
      <div className="space-y-4">
        <p className="text-red-600">Préstamo no encontrado o sin acceso.</p>
        <Link href={esCobrador ? '/cobranza/bandeja' : '/cobranza/cartera'}>
          <Button variant="outline">Volver a cartera</Button>
        </Link>
      </div>
    );
  }

  const cliente = prestamo.cliente;
  const acuerdoVigente = acuerdosData?.acuerdos.find((a) => a.estado === 'VIGENTE') ?? null;
  const plantillaContext = buildPlantillaContextFromPrestamo(prestamo, acuerdoVigente);
  const celularCliente = cliente?.celular ?? cliente?.telefono ?? null;

  return (
    <div className="space-y-6">
      <div className="sticky top-0 z-20 -mx-4 space-y-3 border-b border-stroke bg-gray-2/95 px-4 py-3 backdrop-blur dark:border-dark-3 dark:bg-[#020d1a]/95 md:-mx-6 md:px-6 2xl:-mx-10 2xl:px-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link
              href={esCobrador ? '/cobranza/bandeja' : '/cobranza/cartera'}
              className="text-sm text-primary hover:underline"
            >
              ← {esCobrador ? 'Bandeja' : 'Cartera'}
            </Link>
            <h1 className="mt-1 text-2xl font-bold text-dark dark:text-white">
              Préstamo {prestamo.noPrestamo}
            </h1>
            {cliente && (
              <p className="text-gray-6">
                {nombreCompletoCliente(cliente)} · {cliente.numerodocumento}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {prestamo.gestionActiva !== false && (
              <ContactoRapidoAcciones
                idprestamo={idprestamo}
                telefono={celularCliente}
                buttonClassName={CLASE_BOTON_ACCION_PRESTAMO}
              />
            )}
            <PermissionGate permiso={PERMISO.CARTERA_WRITE}>
              <Button
                variant="outline"
                className={CLASE_BOTON_ACCION_PRESTAMO}
                data-ux-id="prestamo-ajustar-saldo"
                onClick={() => {
                  setSaldoNuevoInput(String(prestamo.saldoTotal));
                  setAjusteSaldoOpen(true);
                }}
              >
                Ajustar saldo
              </Button>
            </PermissionGate>
            <PermissionGate permiso={PERMISO.PAGO_WRITE}>
              <Button
                className={CLASE_BOTON_ACCION_PRESTAMO}
                data-ux-id="prestamo-registrar-pago"
                onClick={() => setPagoRapidoOpen(true)}
                disabled={prestamo.gestionActiva === false && esCobrador}
              >
                Registrar pago
              </Button>
            </PermissionGate>
            <PermissionGate permiso={PERMISO.GESTION_WRITE}>
              <Button
                variant="outline"
                className={CLASE_BOTON_ACCION_PRESTAMO}
                data-ux-id="prestamo-tipificar"
                onClick={() => setGestionModal(true)}
                disabled={prestamo.gestionActiva === false || horarioData?.verificarHorarioCobranza.permitido === false}
              >
                Tipificar gestión
              </Button>
            </PermissionGate>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-stroke bg-white p-3 shadow-sm dark:border-dark-3 dark:bg-gray-dark">
            <p className="text-xs text-gray-6">Saldo total</p>
            <p className="text-base font-bold text-primary">
              {formatearMoneda(prestamo.saldoTotal, prestamo.moneda)}
            </p>
          </div>
          <div className="rounded-xl border border-stroke bg-white p-3 shadow-sm dark:border-dark-3 dark:bg-gray-dark">
            <p className="text-xs text-gray-6">Días mora</p>
            <p className="text-base font-bold">{prestamo.diasMora}</p>
          </div>
          <div className="rounded-xl border border-stroke bg-white p-3 shadow-sm dark:border-dark-3 dark:bg-gray-dark">
            <p className="text-xs text-gray-6">Estado</p>
            <p className="text-base font-bold">{prestamo.estado}</p>
          </div>
          <div className="rounded-xl border border-stroke bg-white p-3 shadow-sm dark:border-dark-3 dark:bg-gray-dark">
            <p className="text-xs text-gray-6">Int. moratorio</p>
            <p className="text-base font-bold">
              {formatearMoneda(prestamo.interesMoratorio, prestamo.moneda)}
            </p>
          </div>
        </div>
      </div>

      {prestamo.gestionActiva === false && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-100">
          <p className="font-semibold">Préstamo retirado de la gestión por el mandante</p>
          <p>No se permiten nuevas gestiones, acuerdos ni comunicaciones. El historial y los datos financieros permanecen disponibles.</p>
          {prestamo.bajaMandanteEfectiva && <p>Fecha efectiva: {String(prestamo.bajaMandanteEfectiva).slice(0, 10)}</p>}
        </div>
      )}

      {horarioData?.verificarHorarioCobranza && (
        <HorarioAlerta
          permitido={horarioData.verificarHorarioCobranza.permitido}
          motivo={horarioData.verificarHorarioCobranza.motivo}
        />
      )}

      <Tabs defaultValue="resumen" onValueChange={setActiveTab}>
        <TabsList className="w-full flex-wrap">
          <TabsTrigger value="resumen">Resumen</TabsTrigger>
          <TabsTrigger value="gestiones">Gestiones</TabsTrigger>
          <TabsTrigger value="pagos">Pagos</TabsTrigger>
          <TabsTrigger value="acuerdo">Acuerdo</TabsTrigger>
          <TabsTrigger value="enviar">Enviar cobro</TabsTrigger>
          <TabsTrigger value="mas">Más</TabsTrigger>
        </TabsList>

        <TabsContent value="resumen">
          <div className="space-y-6">
            <PrestamoSaldoDesglosePanel idprestamo={idprestamo} moneda={prestamo.moneda} />
            <div className="rounded-xl border border-stroke bg-white p-6 shadow-sm dark:border-dark-3 dark:bg-gray-dark">
              <dl className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
                <div>
                  <dt className="text-gray-6">Mandante</dt>
                  <dd>{prestamo.mandante?.nombre}</dd>
                </div>
                <div>
                  <dt className="text-gray-6">Código único</dt>
                  <dd>{prestamo.codigoUnico}</dd>
                </div>
                <div>
                  <dt className="text-gray-6">Monto préstamo</dt>
                  <dd>{formatearMoneda(prestamo.montoPrestamo, prestamo.moneda)}</dd>
                </div>
                <div>
                  <dt className="text-gray-6">Interés</dt>
                  <dd>{formatearMoneda(prestamo.interes, prestamo.moneda)}</dd>
                </div>
                <div>
                  <dt className="text-gray-6">Gestión de cobranza</dt>
                  <dd>{formatearMoneda(prestamo.gestionCobranza ?? 0, prestamo.moneda)}</dd>
                </div>
                <div>
                  <dt className="text-gray-6">Central de riesgo</dt>
                  <dd>
                    {prestamo.reportableCentralRiesgo
                      ? 'Reportable'
                      : 'No reportable (acuerdo vigente)'}
                  </dd>
                </div>
                {cliente?.celular && (
                  <div>
                    <dt className="text-gray-6">Celular</dt>
                    <dd>{cliente.celular}</dd>
                  </div>
                )}
                {cliente?.direccion && (
                  <div>
                    <dt className="text-gray-6">Dirección</dt>
                    <dd>{cliente.direccion}</dd>
                  </div>
                )}
              </dl>
              <div className="mt-6 border-t pt-4 dark:border-dark-3">
                <h3 className="mb-2 text-sm font-semibold">Actividad reciente</h3>
                <PrestamoTimelinePanel idprestamo={idprestamo} compact />
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="gestiones">
          <div className="rounded-lg bg-white p-6 shadow-1 dark:bg-gray-dark">
            <PaginatedDataTable
              data={gestionesData?.gestiones.gestiones ?? []}
              columns={gestionColumns}
              pagination={gestionesData?.gestiones}
              isLoading={loadingGestiones}
              emptyMessage="Sin gestiones registradas"
              onPageChange={gestionesPagination.handlePageChange}
              onPageSizeChange={gestionesPagination.handlePageSizeChange}
              itemLabel="gestiones"
            />
          </div>
        </TabsContent>

        <TabsContent value="acuerdo">
          <div className="space-y-6">
            {prestamo.gestionActiva !== false && <div className="rounded-lg bg-white p-6 shadow-1 dark:bg-gray-dark">
              <h2 className="mb-4 font-semibold">Simulador de acuerdo</h2>
              <AcuerdoSimulator
                idprestamo={idprestamo}
                moneda={prestamo.moneda}
                descuentoMaximo={Number(prestamo.mandante?.descuentoMaximo ?? 100)}
                interesMoratorio={Number(prestamo.interesMoratorio)}
                gestionCobranza={Number(prestamo.gestionCobranza ?? 0)}
                isLoading={acuerdoMutation.isPending}
                onConfirm={(params) =>
                  acuerdoMutation.mutate({
                    input: { idprestamo, ...params },
                  })
                }
              />
            </div>}
            {(acuerdosData?.acuerdos ?? []).length > 0 && (
              <div className="rounded-lg bg-white p-6 shadow-1 dark:bg-gray-dark">
                <h2 className="mb-4 font-semibold">Acuerdos</h2>
                <ul className="space-y-3 text-sm">
                  {acuerdosData?.acuerdos.map((a) => (
                    <li
                      key={a.idacuerdo}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke py-2 dark:border-dark-3"
                    >
                      <div>
                        <span className="font-medium">{a.estado}</span>
                        <span className="text-gray-500">
                          {' '}
                          · {a.porcentajeDesc}% desc. · {a.numeroCuotas} cuota(s)
                        </span>
                        <p className="text-xs text-gray-500">
                          Acordado: {formatearMoneda(a.montoAcordado, prestamo.moneda)}
                        </p>
                        {(a.dispensarInteresMoratorio || a.dispensarGestionCobranza) && (
                          <p className="text-xs text-green-700 dark:text-green-300">
                            Dispensa:{' '}
                            {[
                              a.dispensarInteresMoratorio ? 'interés moratorio' : null,
                              a.dispensarGestionCobranza ? 'gestión de cobranza' : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {(a.cuotas ?? []).length > 0 && (
                          <ul className="mt-2 space-y-1 text-xs text-gray-600">
                            {a.cuotas?.map((c) => (
                              <li key={c.idcuota}>
                                Cuota {c.numeroCuota}:{' '}
                                {formatearMoneda(c.montoCuota, prestamo.moneda)} · vence{' '}
                                {new Date(c.fechaVencimiento).toLocaleDateString('es-NI')} ·{' '}
                                <span
                                  className={
                                    c.estado === 'VENCIDA'
                                      ? 'text-red-600'
                                      : c.estado === 'PAGADA'
                                        ? 'text-green-600'
                                        : ''
                                  }
                                >
                                  {c.estado}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      {a.estado === 'VIGENTE' && (
                        <PermissionGate permiso={PERMISO.ACUERDO_WRITE}>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={acuerdoEstadoMutation.isPending}
                              onClick={() => setAcuerdoRotoId(a.idacuerdo)}
                            >
                              Marcar roto
                            </Button>
                          </div>
                        </PermissionGate>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="pagos">
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
            <PermissionGate permiso={PERMISO.PAGO_WRITE}>
              <div className="rounded-xl border border-stroke bg-white p-5 shadow-sm dark:border-dark-3 dark:bg-gray-dark sm:p-6">
                <div className="mb-5 border-b border-stroke pb-4 dark:border-dark-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                    Nuevo movimiento
                  </p>
                  <h2 className="mt-1 font-semibold text-dark dark:text-white">Registrar pago</h2>
                </div>
                <p className="mb-3 text-xs text-gray-500">
                  Al conciliar un pago se descuenta del saldo del préstamo. Si el total pagado cubre
                  el acuerdo vigente, se marca como cumplido.
                </p>
                {ultimoPagoId ? (
                  <div
                    className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-300"
                    role="status"
                  >
                    <p className="mb-2 font-medium">Pago registrado.</p>
                    <PostPagoAcciones idpago={ultimoPagoId} telefono={celularCliente} />
                  </div>
                ) : null}
                <PagoForm
                  key={pagoFormKey}
                  monedaDefault={prestamo.moneda as 'NIO' | 'USD'}
                  saldoTotal={prestamo.saldoTotal}
                  montoCuota={acuerdoVigente?.montoCuota}
                  isLoading={pagoMutation.isPending}
                  onSubmit={(data) =>
                    pagoMutation.mutate({
                      input: { idprestamo, ...data },
                    })
                  }
                />
              </div>
            </PermissionGate>
            <div className="min-w-0 rounded-xl border border-stroke bg-white p-5 shadow-sm dark:border-dark-3 dark:bg-gray-dark sm:p-6">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Movimientos registrados
                  </p>
                  <h2 className="mt-1 font-semibold text-dark dark:text-white">
                    Historial de pagos
                  </h2>
                </div>
                {(pagosData?.pagos.total ?? 0) > 0 ? (
                  <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                    {pagosData?.pagos.total} pago{pagosData?.pagos.total === 1 ? '' : 's'}
                  </span>
                ) : null}
              </div>
              <PaginatedDataTable
                data={pagosData?.pagos.pagos ?? []}
                columns={pagoColumns}
                pagination={pagosData?.pagos}
                isLoading={loadingPagos}
                emptyMessage="Sin pagos registrados"
                onPageChange={pagosPagination.handlePageChange}
                onPageSizeChange={pagosPagination.handlePageSizeChange}
                itemLabel="pagos"
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="enviar">
          <div className="rounded-lg bg-white p-6 shadow-1 dark:bg-gray-dark">
            <h2 className="mb-4 font-semibold">Enviar cobro</h2>
            <EnviarCobroPanel
              idmandante={prestamo.idmandante}
              idprestamo={idprestamo}
              idcliente={cliente?.idcliente}
              context={plantillaContext}
              onUseAsNota={(texto) => {
                setNotaPrefill(texto);
                setGestionModal(true);
              }}
            />
          </div>
        </TabsContent>

        <TabsContent value="mas">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['timeline', 'Timeline'],
                  ['contactos', 'Contactos'],
                  ['cortes', 'Cortes'],
                  ['estados', 'Estados'],
                  ['cobradores', 'Cobradores'],
                  ['fiadores', 'Fiadores'],
                  ['documentos', 'Documentos'],
                ] as const
              ).map(([id, label]) => (
                <Button
                  key={id}
                  size="sm"
                  variant={masSeccion === id ? 'primary' : 'outline'}
                  onClick={() => setMasSeccion(id)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div className="rounded-lg bg-white p-6 shadow-1 dark:bg-gray-dark">
              {masSeccion === 'timeline' && (
                <>
                  <h2 className="mb-4 font-semibold">Timeline del préstamo</h2>
                  <PrestamoTimelinePanel idprestamo={idprestamo} />
                </>
              )}
              {masSeccion === 'contactos' && cliente && (
                <DeudorContactoPanel idcliente={cliente.idcliente} />
              )}
              {masSeccion === 'cortes' && (
                <PrestamoCortesPanel idprestamo={idprestamo} moneda={prestamo.moneda} />
              )}
              {masSeccion === 'estados' && (
                <>
                  <h2 className="mb-4 font-semibold">Historial de estados</h2>
                  <PrestamoEstadoHistorialPanel idprestamo={idprestamo} />
                </>
              )}
              {masSeccion === 'cobradores' && (
                <>
                  <h2 className="mb-4 font-semibold">Historial de cobradores</h2>
                  <PrestamoAsignacionHistorialPanel idprestamo={idprestamo} />
                </>
              )}
              {masSeccion === 'fiadores' && <FiadorPanel idprestamo={idprestamo} />}
              {masSeccion === 'documentos' && <DocumentoPanel idprestamo={idprestamo} />}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <Modal
        isOpen={ajusteSaldoOpen}
        onClose={() => setAjusteSaldoOpen(false)}
        title="Ajustar saldo adeudado"
        size="md"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const saldoNuevo = Number(saldoNuevoInput);
            if (!Number.isFinite(saldoNuevo) || saldoNuevo < 0 || motivoAjusteSaldo.trim().length < 5) {
              return;
            }
            ajusteSaldoMutation.mutate({
              idprestamo,
              saldoNuevo,
              motivo: motivoAjusteSaldo.trim(),
            });
          }}
        >
          <div className="rounded-lg bg-gray-2 p-3 text-sm dark:bg-dark-2">
            <span className="text-gray-6">Saldo actual: </span>
            <strong>{formatearMoneda(prestamo.saldoTotal, prestamo.moneda)}</strong>
          </div>
          <label className="block space-y-1 text-sm font-medium">
            <span>Nuevo saldo adeudado ({prestamo.moneda})</span>
            <input
              type="number"
              min="0"
              max="999999999999.99"
              step="0.01"
              required
              value={saldoNuevoInput}
              onChange={(event) => setSaldoNuevoInput(event.target.value)}
              className="w-full rounded-lg border border-stroke bg-white px-3 py-2 text-dark outline-none focus:border-primary dark:border-dark-3 dark:bg-dark-2 dark:text-white"
            />
          </label>
          <label className="block space-y-1 text-sm font-medium">
            <span>Motivo del ajuste</span>
            <textarea
              required
              minLength={5}
              maxLength={500}
              rows={3}
              value={motivoAjusteSaldo}
              onChange={(event) => setMotivoAjusteSaldo(event.target.value)}
              className="w-full rounded-lg border border-stroke bg-white px-3 py-2 text-dark outline-none focus:border-primary dark:border-dark-3 dark:bg-dark-2 dark:text-white"
              placeholder="Indica por qué debe cambiar el saldo"
            />
          </label>
          <p className="text-xs text-gray-6">
            El ajuste quedará registrado en el historial financiero con el usuario y el motivo.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAjusteSaldoOpen(false)}
              disabled={ajusteSaldoMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={
                ajusteSaldoMutation.isPending ||
                Number(saldoNuevoInput) === Number(prestamo.saldoTotal) ||
                motivoAjusteSaldo.trim().length < 5
              }
            >
              {ajusteSaldoMutation.isPending ? 'Guardando…' : 'Guardar ajuste'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={gestionModal}
        onClose={() => setGestionModal(false)}
        title="Registrar gestión"
        size="lg"
      >
        <div className="mb-3">
          <ContactoRapidoAcciones idprestamo={idprestamo} telefono={celularCliente} />
        </div>
        <GestionForm
          idmandante={prestamo.idmandante}
          plantillaContext={plantillaContext}
          noPrestamo={prestamo.noPrestamo}
          nombreCliente={cliente ? nombreCompletoCliente(cliente) : undefined}
          saldoTotal={prestamo.saldoTotal}
          celularCliente={celularCliente}
          initialNota={notaPrefill}
          isLoading={gestionMutation.isPending}
          onCancel={() => {
            setGestionModal(false);
            setNotaPrefill('');
          }}
          onSubmit={(form) => {
            const input = {
              idprestamo,
              ...form,
              fechaPromesa: form.fechaPromesa
                ? new Date(form.fechaPromesa).toISOString()
                : undefined,
              fechaProximaGestion: form.fechaProximaGestion
                ? new Date(form.fechaProximaGestion).toISOString()
                : undefined,
            };
            if (estaOffline()) {
              void encolarGestionOutbox({
                ...input,
                idempotencyKey: crearIdempotencyKey('ges'),
              }).then(() => {
                setGestionModal(false);
              });
              return;
            }
            gestionMutation.mutate({ input });
          }}
        />
      </Modal>

      {pagoRapidoOpen && (
        <PagoRapidaModal
          idprestamo={idprestamo}
          onClose={() => setPagoRapidoOpen(false)}
          onSuccess={() => {
            invalidate();
            setActiveTab('pagos');
          }}
        />
      )}

      <Modal
        isOpen={pagoEditando != null}
        onClose={() => setPagoEditando(null)}
        title="Corregir pago"
        size="lg"
      >
        {pagoEditando ? (
          <>
            <p className="mb-4 text-sm text-gray-500 dark:text-dark-6">
              Solo se pueden editar pagos pendientes de aplicar. Si ya está aplicado,
              revierta la aplicación primero.
            </p>
            <PagoForm
              key={pagoEditando.idpago}
              initialValues={{
                monto: pagoEditando.monto,
                fechaPago: pagoEditando.fechaPago,
                moneda: pagoEditando.moneda === 'USD' ? 'USD' : 'NIO',
                medio: pagoEditando.medio,
                descripcion: pagoEditando.descripcion,
              }}
              submitLabel="Guardar cambios"
              ocultarMontosRapidos
              isLoading={updatePagoMutation.isPending}
              errorMessage={updatePagoMutation.error?.message ?? null}
              onSubmit={(data) => {
                updatePagoMutation.reset();
                updatePagoMutation.mutate({
                  input: {
                    idpago: pagoEditando.idpago,
                    monto: data.monto,
                    fechaPago: data.fechaPago,
                    moneda: data.moneda,
                    ...(data.medio ? { medio: data.medio } : {}),
                    descripcion: data.descripcion,
                  },
                });
              }}
            />
          </>
        ) : null}
      </Modal>

      <ConfirmDialog
        isOpen={pagoAnularId != null}
        onClose={() => setPagoAnularId(null)}
        title="Anular pago"
        description="El pago quedará en estado Anulado. Si estaba aplicado, se revertirá del saldo del préstamo. Esta acción no se puede deshacer."
        confirmLabel="Anular pago"
        variant="danger"
        isLoading={anularPagoMutation.isPending}
        onConfirm={() => {
          if (pagoAnularId == null) {
            return;
          }
          anularPagoMutation.mutate({ idpago: pagoAnularId });
        }}
      />

      <ConfirmDialog
        isOpen={acuerdoRotoId != null}
        onClose={() => setAcuerdoRotoId(null)}
        title="Marcar acuerdo como roto"
        description="El acuerdo dejará de estar vigente y el préstamo podrá volver a reportarse en central de riesgo según política."
        confirmLabel="Marcar roto"
        variant="danger"
        isLoading={acuerdoEstadoMutation.isPending}
        onConfirm={() => {
          if (acuerdoRotoId == null) {
            return;
          }
          acuerdoEstadoMutation.mutate(
            { idacuerdo: acuerdoRotoId, estado: 'ROTO' },
            { onSuccess: () => setAcuerdoRotoId(null) }
          );
        }}
      />
    </div>
  );
}
