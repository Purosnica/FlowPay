ALTER TABLE `tbl_prestamo`
  DROP INDEX `tbl_prestamo_idmandante_codigoUnico_key`;

CREATE INDEX `tbl_prestamo_idmandante_codigoUnico_idx`
  ON `tbl_prestamo`(`idmandante`, `codigoUnico`);

ALTER TABLE `tbl_carga_cartera`
  MODIFY COLUMN `resumenDiff` MEDIUMTEXT NULL,
  MODIFY COLUMN `detalleCarga` MEDIUMTEXT NULL;
