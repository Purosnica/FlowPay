-- Hace disponibles los permisos de conciliación en instalaciones existentes,
-- donde el catálogo de permisos se guarda en la base de datos.
INSERT INTO `tbl_permiso` (
  `codigo`,
  `nombre`,
  `descripcion`,
  `categoria`,
  `estado`,
  `deletedAt`,
  `createdAt`,
  `updatedAt`
)
VALUES
  (
    'CONCILIACION_VIEW',
    'Ver Conciliación Bancaria',
    'Consultar extractos, líneas y estado de conciliación bancaria',
    'COBRANZA',
    TRUE,
    NULL,
    CURRENT_TIMESTAMP(3),
    CURRENT_TIMESTAMP(3)
  ),
  (
    'CONCILIACION_EXECUTE',
    'Ejecutar Conciliación Bancaria',
    'Ejecutar matching y conciliar líneas bancarias con pagos',
    'COBRANZA',
    TRUE,
    NULL,
    CURRENT_TIMESTAMP(3),
    CURRENT_TIMESTAMP(3)
  ),
  (
    'CONCILIACION_OVERRIDE',
    'Administrar Excepciones de Conciliación',
    'Desconciliar, excluir líneas y resolver excepciones manuales',
    'COBRANZA',
    TRUE,
    NULL,
    CURRENT_TIMESTAMP(3),
    CURRENT_TIMESTAMP(3)
  )
ON DUPLICATE KEY UPDATE
  `nombre` = VALUES(`nombre`),
  `descripcion` = VALUES(`descripcion`),
  `categoria` = VALUES(`categoria`),
  `estado` = TRUE,
  `deletedAt` = NULL,
  `updatedAt` = CURRENT_TIMESTAMP(3);
