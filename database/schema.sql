-- SQL Server 2016+ (ejecutar en SSMS o con sqlcmd)
IF DB_ID(N'control_asociacion') IS NULL CREATE DATABASE control_asociacion;
GO
USE control_asociacion;
GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;  -- requerido por los índices filtrados
GO

CREATE TABLE usuarios (
  id_usuario INT IDENTITY(1,1) PRIMARY KEY,
  numero_socio NVARCHAR(20) NULL,
  nombre_completo NVARCHAR(120) NOT NULL,
  correo NVARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  rol VARCHAR(10) NOT NULL DEFAULT 'MIEMBRO' CHECK (rol IN ('ADMIN','MIEMBRO')),
  cuota_mensual_base DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (cuota_mensual_base >= 0),
  activo BIT NOT NULL DEFAULT 1,
  fecha_registro DATETIME2(0) NOT NULL DEFAULT SYSDATETIME()
);
-- UNIQUE normal solo admite un NULL en SQL Server
CREATE UNIQUE INDEX uq_numero_socio ON usuarios(numero_socio) WHERE numero_socio IS NOT NULL;

CREATE TABLE cargos (
  id_cargo INT IDENTITY(1,1) PRIMARY KEY,
  id_usuario INT NOT NULL REFERENCES usuarios(id_usuario),
  tipo_cargo VARCHAR(15) NOT NULL CHECK (tipo_cargo IN ('CUOTA_MENSUAL','EXTRAORDINARIO')),
  concepto NVARCHAR(150) NOT NULL,
  periodo_mes TINYINT NULL,
  periodo_anio SMALLINT NULL,
  monto_total DECIMAL(10,2) NOT NULL CHECK (monto_total > 0),
  monto_pagado DECIMAL(10,2) NOT NULL DEFAULT 0,
  saldo_pendiente DECIMAL(10,2) NOT NULL,
  estatus VARCHAR(10) NOT NULL DEFAULT 'PENDIENTE' CHECK (estatus IN ('PENDIENTE','PARCIAL','LIQUIDADO')),
  fecha_emision DATE NOT NULL,
  fecha_vencimiento DATE NULL,
  CHECK (monto_pagado >= 0 AND monto_pagado <= monto_total),
  CHECK (saldo_pendiente = monto_total - monto_pagado),
  CHECK ((estatus='PENDIENTE' AND monto_pagado=0) OR (estatus='LIQUIDADO' AND saldo_pendiente=0)
      OR (estatus='PARCIAL' AND monto_pagado>0 AND saldo_pendiente>0)),
  CHECK ((tipo_cargo='CUOTA_MENSUAL' AND periodo_mes IS NOT NULL AND periodo_mes BETWEEN 1 AND 12 AND periodo_anio IS NOT NULL)
      OR (tipo_cargo='EXTRAORDINARIO' AND periodo_mes IS NULL AND periodo_anio IS NULL))
);
-- Filtrado para permitir varios cargos extraordinarios por miembro
CREATE UNIQUE INDEX uq_cuota ON cargos(id_usuario, periodo_anio, periodo_mes) WHERE periodo_mes IS NOT NULL;

CREATE TABLE pagos (
  id_pago INT IDENTITY(1,1) PRIMARY KEY,
  id_usuario INT NOT NULL REFERENCES usuarios(id_usuario),
  registrado_por INT NOT NULL REFERENCES usuarios(id_usuario),
  fecha_pago DATETIME2(0) NOT NULL,
  monto_total_recibido DECIMAL(10,2) NOT NULL CHECK (monto_total_recibido > 0),
  metodo_pago VARCHAR(15) NOT NULL CHECK (metodo_pago IN ('EFECTIVO','TRANSFERENCIA','TARJETA')),
  referencia NVARCHAR(80) NULL
);
CREATE INDEX ix_pagos_fecha ON pagos(fecha_pago);

CREATE TABLE detalle_pagos (
  id_detalle INT IDENTITY(1,1) PRIMARY KEY,
  id_pago INT NOT NULL REFERENCES pagos(id_pago),
  id_cargo INT NOT NULL REFERENCES cargos(id_cargo),
  monto_abonado DECIMAL(10,2) NOT NULL CHECK (monto_abonado > 0),
  UNIQUE (id_pago, id_cargo)
);

CREATE TABLE egresos (
  id_egreso INT IDENTITY(1,1) PRIMARY KEY,
  registrado_por INT NOT NULL REFERENCES usuarios(id_usuario),
  concepto NVARCHAR(150) NOT NULL,
  categoria NVARCHAR(60) NOT NULL,
  monto DECIMAL(10,2) NOT NULL CHECK (monto > 0),
  fecha_egreso DATETIME2(0) NOT NULL,
  comprobante_ref NVARCHAR(100) NULL
);
CREATE INDEX ix_egresos_fecha ON egresos(fecha_egreso);

CREATE TABLE cortes_caja (
  id_corte INT IDENTITY(1,1) PRIMARY KEY,
  generado_por INT NOT NULL REFERENCES usuarios(id_usuario),
  fecha_inicio DATE NOT NULL,
  fecha_fin DATE NOT NULL,
  saldo_inicial DECIMAL(12,2) NOT NULL,
  ingresos DECIMAL(12,2) NOT NULL,
  egresos DECIMAL(12,2) NOT NULL,
  saldo_final DECIMAL(12,2) NOT NULL,
  generado_en DATETIME2(0) NOT NULL DEFAULT SYSDATETIME(),
  CHECK (fecha_fin >= fecha_inicio),
  CHECK (saldo_final = saldo_inicial + ingresos - egresos)
);
GO

-- Abonos inmutables
CREATE TRIGGER trg_pagos_inmutables ON pagos INSTEAD OF UPDATE, DELETE AS
  THROW 50001, N'Los pagos son inmutables', 1;
GO
CREATE TRIGGER trg_detalle_inmutable ON detalle_pagos INSTEAD OF UPDATE, DELETE AS
  THROW 50002, N'El detalle de pagos es inmutable', 1;
GO

-- Datos semilla. Contraseña de todos: Demo1234!
SET IDENTITY_INSERT usuarios ON;
INSERT INTO usuarios (id_usuario,numero_socio,nombre_completo,correo,password_hash,rol,cuota_mensual_base) VALUES
(1,NULL,N'Administrador',N'admin@demo.mx','$2b$10$bqsXlUqvU.FYZmlZcZ58ge7DxBsDB86fDfH3Fnxf4ffnxYLOL8Bim','ADMIN',0),
(2,N'S-001',N'Ana López',N'ana@demo.mx','$2b$10$bqsXlUqvU.FYZmlZcZ58ge7DxBsDB86fDfH3Fnxf4ffnxYLOL8Bim','MIEMBRO',200),
(3,N'S-002',N'Luis Pérez',N'luis@demo.mx','$2b$10$bqsXlUqvU.FYZmlZcZ58ge7DxBsDB86fDfH3Fnxf4ffnxYLOL8Bim','MIEMBRO',200),
(4,N'S-003',N'Marta Ruiz',N'marta@demo.mx','$2b$10$bqsXlUqvU.FYZmlZcZ58ge7DxBsDB86fDfH3Fnxf4ffnxYLOL8Bim','MIEMBRO',250);
SET IDENTITY_INSERT usuarios OFF;

SET IDENTITY_INSERT cargos ON;
INSERT INTO cargos (id_cargo,id_usuario,tipo_cargo,concepto,periodo_mes,periodo_anio,monto_total,monto_pagado,saldo_pendiente,estatus,fecha_emision) VALUES
(1,2,'CUOTA_MENSUAL',N'Cuota Ordinaria 10/2026',10,2026,200,200,0,'LIQUIDADO','2026-10-01'),
(2,2,'CUOTA_MENSUAL',N'Cuota Ordinaria 11/2026',11,2026,200,100,100,'PARCIAL','2026-11-01'),
(3,3,'CUOTA_MENSUAL',N'Cuota Ordinaria 10/2026',10,2026,200,0,200,'PENDIENTE','2026-10-01'),
(4,3,'EXTRAORDINARIO',N'Cooperación Evento Anual',NULL,NULL,500,300,200,'PARCIAL','2026-11-05'),
(5,4,'CUOTA_MENSUAL',N'Cuota Ordinaria 11/2026',11,2026,250,250,0,'LIQUIDADO','2026-11-01');
SET IDENTITY_INSERT cargos OFF;

SET IDENTITY_INSERT pagos ON;
INSERT INTO pagos (id_pago,id_usuario,registrado_por,fecha_pago,monto_total_recibido,metodo_pago,referencia) VALUES
(1,2,1,'2026-10-05T10:00:00',200,'EFECTIVO',NULL),
(2,2,1,'2026-11-06T12:30:00',100,'TRANSFERENCIA',N'TRF-1001'),
(3,3,1,'2026-11-10T09:15:00',150,'EFECTIVO',NULL),
(4,3,1,'2026-12-02T17:40:00',150,'TARJETA',N'TDC-2002'),
(5,4,1,'2026-11-04T11:00:00',250,'TRANSFERENCIA',N'TRF-1002');
SET IDENTITY_INSERT pagos OFF;

INSERT INTO detalle_pagos (id_pago,id_cargo,monto_abonado) VALUES (1,1,200),(2,2,100),(3,4,150),(4,4,150),(5,5,250);

INSERT INTO egresos (registrado_por,concepto,categoria,monto,fecha_egreso,comprobante_ref) VALUES
(1,N'Hojas y tóner',N'Papelería',80,'2026-10-20T13:00:00',N'FAC-001'),
(1,N'Reparación de chapa',N'Mantenimiento',120,'2026-11-25T16:00:00',N'NOTA-014');
GO
