ALTER TABLE `tbl_prestamo`
  DROP INDEX `tbl_prestamo_idmandante_codigoUnico_key`;

CREATE INDEX `tbl_prestamo_idmandante_codigoUnico_idx`
  ON `tbl_prestamo`(`idmandante`, `codigoUnico`);
