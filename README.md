# Control Financiero y Cuotas de Asociación (SQL Server)

Requisitos: Node.js 18+ y SQL Server 2016+ (Express sirve).

## Preparar SQL Server
1. Abrir `database/schema.sql` en SSMS y ejecutarlo (una sola vez).
2. Habilitar la autenticación mixta (SQL Server y Windows) y crear o activar un usuario SQL (p. ej. `sa`).
3. En SQL Server Configuration Manager, habilitar TCP/IP y reiniciar el servicio.
4. Con instancia con nombre (SQLEXPRESS), iniciar además el servicio SQL Server Browser.

## Ejecutar (PowerShell)
    npm install
    $env:DB_PASSWORD="tu_contraseña"
    $env:DB_INSTANCE="SQLEXPRESS"   # solo con instancia con nombre
    npm start

Abrir http://localhost:3000

Otras variables: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME`, `PORT`, `JWT_SECRET`.

Usuarios de prueba (contraseña `Demo1234!`): admin@demo.mx, ana@demo.mx, luis@demo.mx, marta@demo.mx
