const express = require('express');
const router = express.Router();
const { sql, getPool } = require('../db');

// Función auxiliar para parsear fechas YYYY-MM-DD al mediodía (12:00:00) y evitar que UTC-3/UTC-4 reste 1 día
function parseLocalNoonDate(d) {
    if (!d) {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    }
    const str = String(d).trim();
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
    }
    const parsed = new Date(d);
    if (isNaN(parsed.getTime())) {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
    }
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0);
}

// 1. Obtener Catálogos Generales (Servicios, Establecimientos, Años, etc.)
router.get('/catalogos', async (req, res) => {
    try {
        const pool = await getPool();
        const [serviciosRes, estabRes, aniosRes] = await Promise.all([
            pool.request().query(`
                SELECT RTRIM(CodSer) AS CodSer,
                       RTRIM(NombreSer) AS NombreSer,
                       RTRIM(ISNULL(Rut, '')) AS Rut,
                       RTRIM(ISNULL(Contacto, '')) AS Contacto,
                       RTRIM(ISNULL(Cuenta, '')) AS Cuenta,
                       RTRIM(ISNULL(Cuenta2, '')) AS Cuenta2,
                       RTRIM(ISNULL(DescCuenta2, '')) AS DescCuenta2,
                       ISNULL(Correlativo, 0) AS Correlativo
                FROM Servicios
                ORDER BY NombreSer, CodSer
            `),
            pool.request().query(`
                SELECT Rol,
                       CodUnidad,
                       RTRIM(ISNULL(CodCenco, '')) AS CodCenco,
                       RTRIM(ISNULL(Descripcion, '')) AS Descripcion,
                       RTRIM(ISNULL(Domicilio, '')) AS Domicilio,
                       RTRIM(ISNULL(Poblacion, '')) AS Poblacion,
                       RTRIM(ISNULL(Telefono, '')) AS Telefono,
                       RTRIM(ISNULL(CodSector, '')) AS CodSector,
                       RTRIM(ISNULL(Ccosto, '')) AS Ccosto,
                       RTRIM(ISNULL(financiamiento, '')) AS financiamiento
                FROM LIC_ESTABLECIMIENTO
                ORDER BY CodUnidad
            `),
            pool.request().query(`
                SELECT DISTINCT YEAR(FechaEmision) AS Anio
                FROM Documentos
                WHERE FechaEmision IS NOT NULL AND YEAR(FechaEmision) >= 2000 AND YEAR(FechaEmision) <= 2100
                ORDER BY Anio DESC
            `)
        ]);

        res.json({
            servicios: serviciosRes.recordset,
            establecimientos: estabRes.recordset,
            anios: aniosRes.recordset.map(r => r.Anio),
            sectores: ['Educacion', 'Salud', 'VTF'],
            tiposDocumento: ['FI', 'NC', 'ND', 'OT'],
            estadosDocumento: ['Vigente', 'Nulo', 'Pendiente', 'Enviada', 'Autorizada']
        });
    } catch (error) {
        console.error('Error al cargar catálogos de mantención:', error);
        res.status(500).json({ error: 'Error al cargar catálogos del sistema' });
    }
});

// 2. Listar y Filtrar Clientes (NIC)
router.get('/clientes', async (req, res) => {
    const { search, codser, sector } = req.query;
    try {
        const pool = await getPool();
        const request = pool.request();
        let conditions = ['1=1'];

        if (codser && codser.trim() !== '') {
            request.input('codser', sql.VarChar, codser.trim());
            conditions.push('(UPPER(RTRIM(c.Codser)) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.CodSer, \'\'))) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.NombreSer, \'\'))) = UPPER(@codser))');
        }
        if (sector && sector.trim() !== '') {
            request.input('sector', sql.VarChar, sector.trim());
            conditions.push('UPPER(RTRIM(c.Sector)) = UPPER(@sector)');
        }
        if (search && search.trim() !== '') {
            request.input('search', sql.VarChar, `%${search.trim().toUpperCase()}%`);
            conditions.push(`(
                CAST(c.ncliente AS VARCHAR(50)) LIKE @search
                OR UPPER(RTRIM(c.nombre)) LIKE @search
                OR UPPER(RTRIM(c.codunidad)) LIKE @search
                OR UPPER(RTRIM(ISNULL(c.NMedidor, ''))) LIKE @search
                OR UPPER(RTRIM(ISNULL(e.Descripcion, ''))) LIKE @search
            )`);
        }

        const query = `
            SELECT TOP 500
                c.ncliente,
                RTRIM(ISNULL(c.nombre, '')) AS nombre,
                RTRIM(ISNULL(c.codunidad, '')) AS codunidad,
                RTRIM(ISNULL(e.Descripcion, '')) AS unidadDescripcion,
                RTRIM(ISNULL(e.Ccosto, '')) AS ccosto,
                RTRIM(ISNULL(c.NMedidor, '')) AS nmedidor,
                ISNULL(c.Promedio, 0) AS promedio,
                RTRIM(ISNULL(c.Codser, '')) AS codser,
                RTRIM(ISNULL(s.NombreSer, c.Codser)) AS nombreServicio,
                RTRIM(ISNULL(c.Sector, '')) AS sector,
                ISNULL(c.NclienteAntiguo, 0) AS nclienteAntiguo
            FROM Clientes c
            LEFT JOIN LIC_ESTABLECIMIENTO e ON TRY_CAST(RTRIM(c.codunidad) AS INT) = e.CodUnidad
            OUTER APPLY (
                SELECT TOP 1 CodSer, NombreSer
                FROM Servicios srv
                WHERE UPPER(RTRIM(srv.NombreSer)) = UPPER(RTRIM(c.Codser)) OR UPPER(RTRIM(srv.CodSer)) = UPPER(RTRIM(c.Codser))
                ORDER BY srv.CodSer
            ) s
            WHERE ${conditions.join(' AND ')}
            ORDER BY c.ncliente ASC
        `;

        const result = await request.query(query);
        res.json(result.recordset);
    } catch (error) {
        console.error('Error al listar clientes:', error);
        res.status(500).json({ error: 'Error al consultar clientes' });
    }
});

// 3. Buscar un Cliente por Nº de Cliente (NIC)
router.get('/clientes/:ncliente', async (req, res) => {
    const { ncliente } = req.params;
    const { codser } = req.query;
    try {
        const pool = await getPool();
        const request = pool.request();
        request.input('ncliente', sql.Numeric(18, 0), Number(ncliente));

        let extraWhere = '';
        if (codser && codser.trim() !== '') {
            request.input('codser', sql.VarChar, codser.trim());
            extraWhere = 'AND (UPPER(RTRIM(c.Codser)) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.CodSer, \'\'))) = UPPER(@codser))';
        }

        const result = await request.query(`
            SELECT
                c.ncliente,
                RTRIM(ISNULL(c.nombre, '')) AS nombre,
                RTRIM(ISNULL(c.codunidad, '')) AS codunidad,
                RTRIM(ISNULL(e.Descripcion, '')) AS unidadDescripcion,
                RTRIM(ISNULL(c.NMedidor, '')) AS nmedidor,
                ISNULL(c.Promedio, 0) AS promedio,
                RTRIM(ISNULL(c.Codser, '')) AS codser,
                RTRIM(ISNULL(c.Sector, '')) AS sector,
                ISNULL(c.NclienteAntiguo, 0) AS nclienteAntiguo
            FROM Clientes c
            LEFT JOIN LIC_ESTABLECIMIENTO e ON TRY_CAST(RTRIM(c.codunidad) AS INT) = e.CodUnidad
            OUTER APPLY (
                SELECT TOP 1 CodSer, NombreSer
                FROM Servicios srv
                WHERE UPPER(RTRIM(srv.NombreSer)) = UPPER(RTRIM(c.Codser)) OR UPPER(RTRIM(srv.CodSer)) = UPPER(RTRIM(c.Codser))
                ORDER BY srv.CodSer
            ) s
            WHERE c.ncliente = @ncliente ${extraWhere}
        `);

        if (result.recordset.length === 0) {
            return res.status(404).json({ error: 'Cliente no encontrado' });
        }
        res.json(result.recordset[0]);
    } catch (error) {
        console.error('Error al buscar cliente:', error);
        res.status(500).json({ error: 'Error al buscar cliente' });
    }
});

// 4. Crear o Actualizar Cliente (Frm_clientes.vb -> Btn_Grabar_Click)
router.post('/clientes', async (req, res) => {
    const { ncliente, nombre, codunidad, nmedidor, codser, sector } = req.body;
    if (!ncliente || isNaN(Number(ncliente))) {
        return res.status(400).json({ error: 'El Nº de Cliente (NIC) es obligatorio y debe ser numérico.' });
    }

    try {
        const pool = await getPool();
        const checkReq = pool.request();
        checkReq.input('ncliente', sql.Numeric(18, 0), Number(ncliente));
        const checkRes = await checkReq.query('SELECT ncliente FROM Clientes WHERE ncliente = @ncliente');

        const saveReq = pool.request();
        saveReq.input('ncliente', sql.Numeric(18, 0), Number(ncliente));
        saveReq.input('nombre', sql.VarChar, (nombre || '').trim());
        saveReq.input('codunidad', sql.VarChar, String(codunidad || '').trim());
        saveReq.input('nmedidor', sql.VarChar, String(nmedidor || '').trim());
        saveReq.input('codser', sql.VarChar, String(codser || '').trim());
        saveReq.input('sector', sql.VarChar, String(sector || '').trim());

        if (checkRes.recordset.length > 0) {
            await saveReq.query(`
                UPDATE Clientes
                SET nombre = @nombre,
                    codunidad = @codunidad,
                    NMedidor = @nmedidor,
                    Codser = @codser,
                    Sector = @sector
                WHERE ncliente = @ncliente
            `);
            res.json({ success: true, mode: 'updated', message: 'Datos del cliente actualizados correctamente.' });
        } else {
            await saveReq.query(`
                INSERT INTO Clientes (ncliente, nombre, codunidad, NMedidor, Promedio, Codser, Sector, NclienteAntiguo)
                VALUES (@ncliente, @nombre, @codunidad, @nmedidor, 0, @codser, @sector, 0)
            `);
            res.json({ success: true, mode: 'created', message: 'Cliente ingresado correctamente.' });
        }
    } catch (error) {
        console.error('Error al guardar cliente:', error);
        res.status(500).json({ error: 'Error al guardar datos del cliente en la base de datos.' });
    }
});

// 5. Trasladar NIC (Frm_clientes.vb -> Button1_Click) - 100% compatible con Modo Dual (SQL Server + PostgreSQL)
router.post('/clientes/trasladar', async (req, res) => {
    const { nclienteActual, nclienteNuevo, trasladarDocumentos = true } = req.body;
    if (!nclienteActual || !nclienteNuevo || isNaN(Number(nclienteActual)) || isNaN(Number(nclienteNuevo))) {
        return res.status(400).json({ error: 'Debe indicar el Nº de Cliente actual y el nuevo Nº de Cliente numérico.' });
    }

    try {
        const pool = await getPool();

        const checkActual = pool.request();
        checkActual.input('actual', sql.Numeric(18, 0), Number(nclienteActual));
        const resActual = await checkActual.query('SELECT ncliente FROM Clientes WHERE ncliente = @actual');
        if (resActual.recordset.length === 0) {
            return res.status(404).json({ error: `El Nº de Cliente actual (${nclienteActual}) no existe.` });
        }

        const checkNuevo = pool.request();
        checkNuevo.input('nuevo', sql.Numeric(18, 0), Number(nclienteNuevo));
        const resNuevo = await checkNuevo.query('SELECT ncliente FROM Clientes WHERE ncliente = @nuevo');
        if (resNuevo.recordset.length > 0) {
            return res.status(400).json({ error: `El nuevo Nº de Cliente (${nclienteNuevo}) ya se encuentra registrado.` });
        }

        const updateCli = pool.request();
        updateCli.input('actual', sql.Numeric(18, 0), Number(nclienteActual));
        updateCli.input('nuevo', sql.Numeric(18, 0), Number(nclienteNuevo));
        await updateCli.query(`
            UPDATE Clientes
            SET ncliente = @nuevo,
                NclienteAntiguo = @actual
            WHERE ncliente = @actual
        `);

        let docsActualizados = 0;
        if (trasladarDocumentos) {
            const updateDocs = pool.request();
            updateDocs.input('actualStr', sql.VarChar, String(nclienteActual).trim());
            updateDocs.input('nuevoStr', sql.VarChar, String(nclienteNuevo).trim());
            const docRes = await updateDocs.query(`
                UPDATE Documentos
                SET NCliente = @nuevoStr
                WHERE RTRIM(NCliente) = @actualStr
            `);
            docsActualizados = docRes.rowsAffected[0] || 0;
        }

        res.json({
            success: true,
            docsActualizados,
            message: `NIC trasladado exitosamente de ${nclienteActual} a ${nclienteNuevo}.`
        });
    } catch (error) {
        console.error('Error al trasladar NIC:', error);
        res.status(500).json({ error: 'Error al realizar el traslado de NIC.' });
    }
});

// 6. Listar Servicios Básicos (Frm_Servicios.vb)
router.get('/servicios', async (req, res) => {
    try {
        const pool = await getPool();
        const result = await pool.request().query(`
            SELECT
                RTRIM(s.CodSer) AS CodSer,
                RTRIM(ISNULL(s.NombreSer, '')) AS NombreSer,
                RTRIM(ISNULL(s.Rut, '')) AS Rut,
                RTRIM(ISNULL(s.Contacto, '')) AS Contacto,
                RTRIM(ISNULL(s.Cuenta, '')) AS Cuenta,
                RTRIM(ISNULL(s.Cuenta2, '')) AS Cuenta2,
                RTRIM(ISNULL(s.DescCuenta2, '')) AS DescCuenta2,
                ISNULL(s.Correlativo, 0) AS Correlativo,
                (SELECT COUNT(*) FROM Clientes c WHERE UPPER(RTRIM(c.Codser)) = UPPER(RTRIM(s.NombreSer)) OR UPPER(RTRIM(c.Codser)) = UPPER(RTRIM(s.CodSer))) AS TotalClientes
            FROM Servicios s
            ORDER BY s.NombreSer ASC, s.CodSer ASC
        `);
        res.json(result.recordset);
    } catch (error) {
        console.error('Error al listar servicios:', error);
        res.status(500).json({ error: 'Error al obtener la lista de servicios' });
    }
});

// 7. Crear o Actualizar Servicio (Frm_Servicios.vb -> Btn_grabar_Click)
router.post('/servicios', async (req, res) => {
    const { CodSer, NombreSer, Contacto, Rut, Cuenta, Cuenta2, DescCuenta2 } = req.body;
    if (!CodSer || !CodSer.trim()) {
        return res.status(400).json({ error: 'El Código de Servicio es obligatorio.' });
    }

    try {
        const pool = await getPool();
        const checkReq = pool.request();
        checkReq.input('codser', sql.VarChar, CodSer.trim());
        const checkRes = await checkReq.query('SELECT CodSer FROM Servicios WHERE UPPER(RTRIM(CodSer)) = UPPER(@codser)');

        const saveReq = pool.request();
        saveReq.input('codser', sql.VarChar, CodSer.trim());
        saveReq.input('nombreser', sql.VarChar, (NombreSer || '').trim());
        saveReq.input('contacto', sql.VarChar, (Contacto || '').trim());
        saveReq.input('rut', sql.VarChar, (Rut || '').trim());
        saveReq.input('cuenta', sql.VarChar, (Cuenta || '').trim());
        saveReq.input('cuenta2', sql.VarChar, (Cuenta2 || '').trim());
        saveReq.input('desccuenta2', sql.VarChar, (DescCuenta2 || '').trim());

        if (checkRes.recordset.length > 0) {
            await saveReq.query(`
                UPDATE Servicios
                SET NombreSer = @nombreser,
                    Contacto = @contacto,
                    Rut = @rut,
                    Cuenta = @cuenta,
                    Cuenta2 = @cuenta2,
                    DescCuenta2 = @desccuenta2
                WHERE UPPER(RTRIM(CodSer)) = UPPER(@codser)
            `);
            res.json({ success: true, mode: 'updated', message: 'Servicio actualizado correctamente.' });
        } else {
            await saveReq.query(`
                INSERT INTO Servicios (CodSer, NombreSer, Rut, Contacto, Cuenta, Cuenta2, DescCuenta2, Correlativo)
                VALUES (@codser, @nombreser, @rut, @contacto, @cuenta, @cuenta2, @desccuenta2, 0)
            `);
            res.json({ success: true, mode: 'created', message: 'Servicio creado correctamente.' });
        }
    } catch (error) {
        console.error('Error al guardar servicio:', error);
        res.status(500).json({ error: 'Error al guardar el servicio.' });
    }
});

// 8. Consultar Cliente e Historial de Documentos por Servicio + NIC (+ Año opcional) (Documentos.vb -> TabPage1)
router.get('/documentos/cliente', async (req, res) => {
    const { codser, ncliente, anio } = req.query;
    if (!ncliente) {
        return res.status(400).json({ error: 'Debe ingresar el Nº de Cliente (NIC).' });
    }

    try {
        const pool = await getPool();
        if (pool.syncNow) {
            await pool.syncNow().catch(() => {});
        }

        const cliReq = pool.request();
        cliReq.input('ncliente', sql.Numeric(18, 0), Number(ncliente));

        let srvFilter = '';
        if (codser && codser.trim() !== '') {
            cliReq.input('codser', sql.VarChar, codser.trim());
            srvFilter = 'AND (UPPER(RTRIM(c.Codser)) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.CodSer, \'\'))) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.NombreSer, \'\'))) = UPPER(@codser))';
        }

        const cliRes = await cliReq.query(`
            SELECT
                c.ncliente,
                RTRIM(ISNULL(c.codunidad, '')) AS codunidad,
                RTRIM(ISNULL(e.Descripcion, '')) AS unidadDescripcion,
                RTRIM(ISNULL(c.nombre, '')) AS nombre,
                RTRIM(ISNULL(c.NMedidor, '')) AS nmedidor,
                RTRIM(ISNULL(c.Codser, '')) AS codser,
                RTRIM(ISNULL(s.NombreSer, c.Codser)) AS nombreServicio,
                RTRIM(ISNULL(c.Sector, '')) AS sector,
                ISNULL(c.NclienteAntiguo, 0) AS nclienteAntiguo
            FROM Clientes c
            LEFT JOIN LIC_ESTABLECIMIENTO e ON TRY_CAST(RTRIM(c.codunidad) AS INT) = e.CodUnidad
            OUTER APPLY (
                SELECT TOP 1 CodSer, NombreSer
                FROM Servicios srv
                WHERE UPPER(RTRIM(srv.NombreSer)) = UPPER(RTRIM(c.Codser)) OR UPPER(RTRIM(srv.CodSer)) = UPPER(RTRIM(c.Codser))
                ORDER BY srv.CodSer
            ) s
            WHERE c.ncliente = @ncliente ${srvFilter}
        `);

        if (cliRes.recordset.length === 0) {
            return res.status(404).json({ error: 'Cliente no existe para el servicio seleccionado.' });
        }

        const cliente = cliRes.recordset[0];

        const docReq = pool.request();
        docReq.input('nclienteStr', sql.VarChar, String(cliente.ncliente).trim());
        docReq.input('codserDoc', sql.VarChar, cliente.codser);

        let anioCondition = '';
        if (anio && anio !== 'TODOS' && !isNaN(Number(anio))) {
            docReq.input('anio', sql.Int, Number(anio));
            anioCondition = 'AND YEAR(d.FechaEmision) = @anio';
        }

        const docsRes = await docReq.query(`
            SELECT
                RTRIM(d.NDocto) AS NDocto,
                RTRIM(d.NCliente) AS NCliente,
                ISNULL(d.Monto, 0) AS Monto,
                RTRIM(ISNULL(d.Estado, '')) AS Estado,
                UPPER(RTRIM(ISNULL(d.Tipo, ''))) AS Tipo,
                d.FechaRecep,
                RTRIM(ISNULL(d.ULectura, '0')) AS ULectura,
                RTRIM(ISNULL(d.ALectura, '0')) AS ALectura,
                d.FechaLectura,
                ISNULL(d.Consumo, 0) AS Consumo,
                d.FechaEmision,
                d.FechaPago,
                RTRIM(ISNULL(d.NCpbte, '0')) AS NCpbte,
                ISNULL(d.SubTotal, 0) AS SubTotal,
                ISNULL(d.Demanda, 0) AS Demanda,
                ISNULL(d.Iva, 0) AS Iva,
                ISNULL(d.Intereses, 0) AS Intereses,
                ISNULL(d.Otro, 0) AS Otro,
                d.FechaVen,
                d.FechaProxLec,
                ISNULL(d.Nomina, 0) AS Nomina,
                ISNULL(d.Autorizada, 0) AS Autorizada
            FROM Documentos d
            INNER JOIN Clientes c ON RTRIM(d.NCliente) = CAST(c.ncliente AS VARCHAR(50))
            WHERE RTRIM(d.NCliente) = @nclienteStr
              AND UPPER(RTRIM(c.Codser)) = UPPER(@codserDoc)
              ${anioCondition}
            ORDER BY d.FechaEmision DESC, d.NDocto DESC
        `);

        res.json({
            cliente,
            documentos: docsRes.recordset
        });
    } catch (error) {
        console.error('Error al consultar documentos del cliente:', error);
        res.status(500).json({ error: 'Error al consultar historial de documentos del cliente.' });
    }
});

// 9. Buscar Documento Específico para Edición (Documentos.vb -> Button10_Click)
router.get('/documentos/buscar', async (req, res) => {
    const { ndocto, codser, ncliente } = req.query;
    if (!ndocto) {
        return res.status(400).json({ error: 'Debe ingresar el Nº de Documento (Boleta o Factura).' });
    }

    try {
        const pool = await getPool();
        const request = pool.request();
        request.input('ndocto', sql.VarChar, String(ndocto).trim());

        let extraFilters = '';
        if (codser && codser.trim() !== '') {
            request.input('codser', sql.VarChar, codser.trim());
            extraFilters += ' AND (UPPER(RTRIM(c.Codser)) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.CodSer, \'\'))) = UPPER(@codser) OR UPPER(RTRIM(ISNULL(s.NombreSer, \'\'))) = UPPER(@codser))';
        }
        if (ncliente && String(ncliente).trim() !== '') {
            request.input('ncliente', sql.VarChar, String(ncliente).trim());
            extraFilters += ' AND RTRIM(d.NCliente) = @ncliente';
        }

        const result = await request.query(`
            SELECT
                RTRIM(d.NDocto) AS NDocto,
                RTRIM(d.NCliente) AS NCliente,
                ISNULL(d.Monto, 0) AS Monto,
                RTRIM(ISNULL(d.Estado, '')) AS Estado,
                UPPER(RTRIM(ISNULL(d.Tipo, ''))) AS Tipo,
                d.FechaRecep,
                RTRIM(ISNULL(d.ULectura, '0')) AS ULectura,
                RTRIM(ISNULL(d.ALectura, '0')) AS ALectura,
                d.FechaLectura,
                ISNULL(d.Consumo, 0) AS Consumo,
                d.FechaEmision,
                d.FechaPago,
                RTRIM(ISNULL(d.NCpbte, '0')) AS NCpbte,
                ISNULL(d.SubTotal, 0) AS SubTotal,
                ISNULL(d.Demanda, 0) AS Demanda,
                ISNULL(d.Iva, 0) AS Iva,
                ISNULL(d.Intereses, 0) AS Intereses,
                ISNULL(d.Otro, 0) AS Otro,
                d.FechaVen,
                d.FechaProxLec,
                ISNULL(d.Nomina, 0) AS Nomina,
                ISNULL(d.Autorizada, 0) AS Autorizada,
                c.ncliente AS clienteId,
                RTRIM(ISNULL(c.codunidad, '')) AS codunidad,
                RTRIM(ISNULL(e.Descripcion, '')) AS unidadDescripcion,
                RTRIM(ISNULL(c.nombre, '')) AS nombre,
                RTRIM(ISNULL(c.NMedidor, '')) AS nmedidor,
                RTRIM(ISNULL(c.Codser, '')) AS codser,
                RTRIM(ISNULL(s.NombreSer, c.Codser)) AS nombreServicio,
                RTRIM(ISNULL(c.Sector, '')) AS sector
            FROM Clientes c
            INNER JOIN Documentos d ON CAST(c.ncliente AS VARCHAR(50)) = RTRIM(d.NCliente)
            LEFT JOIN LIC_ESTABLECIMIENTO e ON TRY_CAST(RTRIM(c.codunidad) AS INT) = e.CodUnidad
            OUTER APPLY (
                SELECT TOP 1 CodSer, NombreSer
                FROM Servicios srv
                WHERE UPPER(RTRIM(srv.NombreSer)) = UPPER(RTRIM(c.Codser)) OR UPPER(RTRIM(srv.CodSer)) = UPPER(RTRIM(c.Codser))
                ORDER BY srv.CodSer
            ) s
            WHERE RTRIM(d.NDocto) = @ndocto ${extraFilters}
        `);

        if (result.recordset.length === 0) {
            return res.status(404).json({ error: 'No existe el documento consultado.' });
        }

        const doc = result.recordset[0];
        res.json({
            documento: doc,
            alertaNomina: doc.Nomina && doc.Nomina !== 0
                ? `Precaución: Esta Boleta o Factura está ingresada en la nómina Nº ${doc.Nomina}`
                : null
        });
    } catch (error) {
        console.error('Error al buscar documento:', error);
        res.status(500).json({ error: 'Error al buscar el documento.' });
    }
});

// 10. Guardar (Insertar o Actualizar) Documento (Documentos.vb -> Button5_Click)
router.post('/documentos', async (req, res) => {
    const {
        NDocto,
        NCliente,
        Monto = 0,
        Estado = 'Vigente',
        Tipo = 'FI',
        ULectura = '0',
        ALectura = '0',
        FechaLectura,
        Consumo = 0,
        FechaEmision,
        FechaPago,
        NCpbte = '0',
        Demanda = 0,
        Iva = 0,
        Intereses = 0,
        Otro = 0,
        FechaVen,
        FechaProxLec,
        Nomina = 0,
        NDoctoOriginal,
        NClienteOriginal
    } = req.body;

    if (!NDocto || !String(NDocto).trim() || !NCliente || !String(NCliente).trim()) {
        return res.status(400).json({ error: 'El Nº de Cliente y el Nº de Documento son obligatorios.' });
    }

    try {
        const pool = await getPool();
        const targetDocto = String(NDoctoOriginal || NDocto).trim();
        const targetCliente = String(NClienteOriginal || NCliente).trim();

        const checkReq = pool.request();
        checkReq.input('ndoctoCheck', sql.VarChar, targetDocto);
        checkReq.input('nclienteCheck', sql.VarChar, targetCliente);
        const checkRes = await checkReq.query(`
            SELECT NDocto, NCliente
            FROM Documentos
            WHERE RTRIM(NDocto) = @ndoctoCheck AND RTRIM(NCliente) = @nclienteCheck
        `);

        const saveReq = pool.request();
        saveReq.input('ndocto', sql.VarChar, String(NDocto).trim());
        saveReq.input('ncliente', sql.VarChar, String(NCliente).trim());
        saveReq.input('monto', sql.Int, Number(Monto) || 0);
        saveReq.input('estado', sql.VarChar, String(Estado || 'Vigente').trim());
        saveReq.input('tipo', sql.VarChar, String(Tipo || 'FI').trim().toUpperCase());
        saveReq.input('ulectura', sql.VarChar, String(ULectura || '0').trim());
        saveReq.input('alectura', sql.VarChar, String(ALectura || '0').trim());
        saveReq.input('fechalectura', sql.DateTime, parseLocalNoonDate(FechaLectura));
        saveReq.input('consumo', sql.Int, Number(Consumo) || 0);
        saveReq.input('fechaemision', sql.DateTime, parseLocalNoonDate(FechaEmision));
        saveReq.input('fechapago', sql.DateTime, parseLocalNoonDate(FechaPago));
        saveReq.input('ncpbte', sql.VarChar, String(NCpbte || '0').trim());
        saveReq.input('demanda', sql.Int, Number(Demanda) || 0);
        saveReq.input('iva', sql.Int, Number(Iva) || 0);
        saveReq.input('intereses', sql.Int, Number(Intereses) || 0);
        saveReq.input('otro', sql.Int, Number(Otro) || 0);
        saveReq.input('fechaven', sql.DateTime, parseLocalNoonDate(FechaVen));
        saveReq.input('fechaproxlec', sql.DateTime, parseLocalNoonDate(FechaProxLec));
        saveReq.input('nomina', sql.Int, Number(Nomina) || 0);

        if (checkRes.recordset.length > 0) {
            saveReq.input('ndoctoOrig', sql.VarChar, targetDocto);
            saveReq.input('nclienteOrig', sql.VarChar, targetCliente);

            await saveReq.query(`
                UPDATE Documentos
                SET NDocto = @ndocto,
                    NCliente = @ncliente,
                    Monto = @monto,
                    Estado = @estado,
                    Tipo = @tipo,
                    ULectura = @ulectura,
                    ALectura = @alectura,
                    FechaLectura = @fechalectura,
                    Consumo = @consumo,
                    FechaEmision = @fechaemision,
                    FechaPago = @fechapago,
                    NCpbte = @ncpbte,
                    SubTotal = 0,
                    Demanda = @demanda,
                    Iva = @iva,
                    Intereses = @intereses,
                    Otro = @otro,
                    FechaVen = @fechaven,
                    FechaProxLec = @fechaproxlec,
                    Nomina = @nomina
                WHERE RTRIM(NDocto) = @ndoctoOrig AND RTRIM(NCliente) = @nclienteOrig
            `);
            res.json({ success: true, mode: 'updated', message: 'Datos de facturación actualizados correctamente.' });
        } else {
            await saveReq.query(`
                INSERT INTO Documentos (
                    NDocto, NCliente, Monto, Estado, Tipo, FechaRecep,
                    ULectura, ALectura, FechaLectura, Consumo, FechaEmision,
                    FechaPago, NCpbte, SubTotal, Demanda, Iva, Intereses, Otro,
                    FechaVen, FechaProxLec, Cuenta, Rut, CCosto, Nomina, Autorizada
                ) VALUES (
                    @ndocto, @ncliente, @monto, @estado, @tipo, GETDATE(),
                    @ulectura, @alectura, @fechalectura, @consumo, @fechaemision,
                    @fechapago, @ncpbte, 0, @demanda, @iva, @intereses, @otro,
                    @fechaven, @fechaproxlec, '0', '0', '0', 0, 0
                )
            `);
            res.json({ success: true, mode: 'created', message: 'Documento ingresado exitosamente.' });
        }
    } catch (error) {
        console.error('Error al guardar documento:', error);
        res.status(500).json({ error: 'Error al guardar el documento de facturación.' });
    }
});

// 11. Eliminar Documento (Documentos.vb -> Button11_Click)
router.delete('/documentos', async (req, res) => {
    const { ndocto, ncliente, nomina } = req.query;
    if (!ndocto || !ncliente) {
        return res.status(400).json({ error: 'Debe especificar el Nº de Documento y Nº de Cliente a eliminar.' });
    }

    try {
        const pool = await getPool();
        const request = pool.request();
        request.input('ndocto', sql.VarChar, String(ndocto).trim());
        request.input('ncliente', sql.VarChar, String(ncliente).trim());

        let nominaFilter = '';
        if (nomina !== undefined && nomina !== null && nomina !== '') {
            request.input('nomina', sql.Int, Number(nomina));
            nominaFilter = 'AND ISNULL(Nomina, 0) = @nomina';
        }

        const result = await request.query(`
            DELETE FROM Documentos
            WHERE RTRIM(NDocto) = @ndocto AND RTRIM(NCliente) = @ncliente ${nominaFilter}
        `);

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ error: 'No se encontró el documento especificado para eliminar.' });
        }

        res.json({ success: true, message: 'Documento eliminado correctamente.' });
    } catch (error) {
        console.error('Error al eliminar documento:', error);
        res.status(500).json({ error: 'Error al eliminar el documento.' });
    }
});

// ============================================================================
// 12. CARGA MASIVA DE DOCUMENTOS DESDE EXCEL (Validación + Confirmación)
// ============================================================================

function normalizeExcelDateToYMD(val) {
    const today = () => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    };
    if (val === null || val === undefined || val === '') return today();

    // Número serial de fecha de Excel
    if (typeof val === 'number' && !isNaN(val) && val > 20000 && val < 80000) {
        const dt = new Date(Math.round((val - 25569) * 86400 * 1000));
        if (!isNaN(dt.getTime())) {
            return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
        }
    }

    const str = String(val).trim();
    if (!str) return today();

    // Formato YYYY-MM-DD o ISO
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
        return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }

    // Formato DD-MM-YYYY o DD/MM/YYYY
    const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmyMatch) {
        return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    }

    const parsed = new Date(str);
    if (!isNaN(parsed.getTime()) && parsed.getFullYear() > 1905) {
        return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
    }

    return today();
}

function parseMoneyInt(val) {
    if (val === null || val === undefined || val === '') return 0;
    if (typeof val === 'number') return Math.round(val);
    const cleaned = String(val).replace(/[$\s.]/g, '').replace(/,/g, '.');
    const n = Number(cleaned);
    return isNaN(n) ? 0 : Math.round(n);
}

function pickField(row, candidates) {
    const keys = Object.keys(row || {});
    for (const cand of candidates) {
        const normCand = cand.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
        for (const k of keys) {
            const normK = k.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
            if (normK === normCand) {
                return row[k];
            }
        }
    }
    return '';
}

// 12.a Validar filas del Excel contra Clientes y Documentos existentes
router.post('/documentos/carga-masiva/validar', async (req, res) => {
    const { codser = '', filas = [], invertirColumnas = 'auto' } = req.body;

    if (!Array.isArray(filas) || filas.length === 0) {
        return res.status(400).json({ error: 'El archivo Excel no contiene filas de datos para procesar.' });
    }

    try {
        const pool = await getPool();
        if (pool.syncNow) {
            await pool.syncNow().catch(() => {});
        }

        // Cargar todos los clientes con su unidad y servicio
        const cliRes = await pool.request().query(`
            SELECT
                c.ncliente,
                RTRIM(ISNULL(c.nombre, '')) AS nombre,
                RTRIM(ISNULL(c.codunidad, '')) AS codunidad,
                RTRIM(ISNULL(e.Descripcion, c.nombre)) AS unidadDescripcion,
                RTRIM(ISNULL(e.CodCenco, c.codunidad)) AS codCenco,
                RTRIM(ISNULL(e.Domicilio, '')) AS domicilio,
                RTRIM(ISNULL(c.Codser, '')) AS codser,
                RTRIM(ISNULL(s.CodSer, '')) AS codserCodigo,
                RTRIM(ISNULL(s.NombreSer, c.Codser)) AS nombreServicio,
                RTRIM(ISNULL(c.Sector, '')) AS sector
            FROM Clientes c
            LEFT JOIN LIC_ESTABLECIMIENTO e ON TRY_CAST(RTRIM(c.codunidad) AS INT) = e.CodUnidad
            OUTER APPLY (
                SELECT TOP 1 CodSer, NombreSer
                FROM Servicios srv
                WHERE UPPER(RTRIM(srv.NombreSer)) = UPPER(RTRIM(c.Codser)) OR UPPER(RTRIM(srv.CodSer)) = UPPER(RTRIM(c.Codser))
                ORDER BY srv.CodSer
            ) s
        `);

        const cliMap = new Map();
        for (const c of cliRes.recordset) {
            cliMap.set(String(c.ncliente).trim(), c);
        }

        // Extraer pares brutos (colCliente, colDocto) para detectar si vienen invertidos
        const rawPairs = filas.map((r, idx) => {
            const rawCliente = String(pickField(r, ['Nº Cliente', 'N° Cliente', 'NCliente', 'NIC', 'Cliente']) ?? '').trim();
            const rawDocto = String(pickField(r, ['Nº Docto', 'N° Docto', 'NDocto', 'Nº Documento', 'Documento', 'Boleta', 'Factura']) ?? '').trim();
            return { idx, raw: r, rawCliente, rawDocto };
        });

        let matchNormal = 0;
        let matchSwapped = 0;
        for (const p of rawPairs) {
            if (p.rawCliente && cliMap.has(p.rawCliente)) matchNormal++;
            if (p.rawDocto && cliMap.has(p.rawDocto)) matchSwapped++;
        }

        const sugerirInversion = matchSwapped > matchNormal;
        let inversionAplicada = false;
        if (invertirColumnas === true || invertirColumnas === 'true') {
            inversionAplicada = true;
        } else if (invertirColumnas === 'auto') {
            inversionAplicada = matchNormal === 0 && matchSwapped > 0;
        }

        // Obtener lista única de NICs candidatos para verificar duplicados históricos en BD
        const candidateNics = new Set();
        for (const p of rawPairs) {
            const nic = inversionAplicada ? p.rawDocto : p.rawCliente;
            if (nic && /^\d+$/.test(nic)) {
                candidateNics.add(nic);
            }
        }

        const existingDocsMap = new Map();
        if (candidateNics.size > 0) {
            const nicsArr = Array.from(candidateNics);
            // Consultar en bloques seguros de 200 NICs
            for (let i = 0; i < nicsArr.length; i += 200) {
                const slice = nicsArr.slice(i, i + 200).map(n => `'${n}'`).join(',');
                const docRes = await pool.request().query(`
                    SELECT
                        RTRIM(NDocto) AS NDocto,
                        RTRIM(NCliente) AS NCliente,
                        ISNULL(Nomina, 0) AS Nomina,
                        RTRIM(ISNULL(Estado, '')) AS Estado
                    FROM Documentos
                    WHERE RTRIM(NCliente) IN (${slice})
                `);
                for (const d of docRes.recordset) {
                    existingDocsMap.set(`${d.NCliente}|${d.NDocto}`, d);
                }
            }
        }

        const codserClean = String(codser || '').trim().toUpperCase();
        const seenInExcel = new Set();
        const filasValidadas = [];

        let validos = 0;
        let duplicados = 0;
        let errores = 0;
        let montoTotalValido = 0;

        for (const p of rawPairs) {
            const r = p.raw;
            const ncliente = inversionAplicada ? p.rawDocto : p.rawCliente;
            const ndocto = inversionAplicada ? p.rawCliente : p.rawDocto;

            const tipoRaw = String(pickField(r, ['Tipo', 'Tipo Docto', 'Tipo Documento']) || 'OT').trim().toUpperCase();
            const tipo = ['FI', 'OT', 'NC', 'ND'].includes(tipoRaw) ? tipoRaw : 'OT';

            const monto = parseMoneyInt(pickField(r, ['Monto ($)', 'Monto', 'Total', 'Valor']));
            const subtotal = parseMoneyInt(pickField(r, ['SubTotal', 'Sub Total', 'Neto']));
            const intereses = parseMoneyInt(pickField(r, ['Intereses', 'Interes']));
            const otro = parseMoneyInt(pickField(r, ['Otros', 'Otro', 'Otros Cargos']));
            const consumo = parseMoneyInt(pickField(r, ['Consumo']));
            const ulectura = String(pickField(r, ['Ult. Lectura', 'Última Lectura', 'ULectura']) || '0').trim() || '0';
            const alectura = String(pickField(r, ['Ant. Lectura', 'Anterior Lectura', 'ALectura']) || '0').trim() || '0';
            const ncpbte = String(pickField(r, ['Nº Cpbte', 'N° Cpbte', 'NCpbte', 'Comprobante']) || '0').trim() || '0';

            const fechaEmision = normalizeExcelDateToYMD(pickField(r, ['Fecha Emisión', 'Fecha Emision', 'FechaEmision', 'F. Emisión']));
            const fechaLectura = normalizeExcelDateToYMD(pickField(r, ['Fecha Lectura', 'FechaLectura', 'F. Lectura']) || fechaEmision);
            const fechaProxLec = normalizeExcelDateToYMD(pickField(r, ['Fecha Próx. Lec.', 'Fecha Prox. Lec.', 'Fecha Prox Lec', 'FechaProxLec']) || fechaEmision);
            const fechaRecep = normalizeExcelDateToYMD(pickField(r, ['Fecha Recepción', 'Fecha Recepcion', 'FechaRecep']));
            const fechaVen = normalizeExcelDateToYMD(pickField(r, ['Fecha Venc.', 'Fecha Vencimiento', 'FechaVen']) || fechaEmision);
            const fechaPago = normalizeExcelDateToYMD(pickField(r, ['Fecha Pago', 'FechaPago']) || fechaRecep);

            const cli = cliMap.get(ncliente);
            const observaciones = [];
            let estadoValidacion = 'valido'; // 'valido' | 'duplicado' | 'error'

            if (!ncliente) {
                estadoValidacion = 'error';
                observaciones.push('Falta Nº Cliente (NIC)');
            } else if (!cli) {
                estadoValidacion = 'error';
                observaciones.push(`NIC ${ncliente} no existe en tabla Clientes`);
            } else if (
                codserClean &&
                codserClean !== 'TODOS' &&
                cli.codser.toUpperCase() !== codserClean &&
                cli.nombreServicio.toUpperCase() !== codserClean &&
                cli.codserCodigo.toUpperCase() !== codserClean
            ) {
                estadoValidacion = 'error';
                observaciones.push(`El NIC pertenece a "${cli.nombreServicio || cli.codser}", no a "${codser}"`);
            }

            if (!ndocto) {
                estadoValidacion = 'error';
                observaciones.push('Falta Nº de Documento');
            }

            if (monto <= 0) {
                estadoValidacion = 'error';
                observaciones.push('Monto debe ser mayor a $0');
            }

            const key = `${ncliente}|${ndocto}`;
            if (estadoValidacion === 'valido') {
                if (seenInExcel.has(key)) {
                    estadoValidacion = 'duplicado';
                    observaciones.push('Repetido dentro del mismo archivo Excel');
                } else if (existingDocsMap.has(key)) {
                    const ex = existingDocsMap.get(key);
                    estadoValidacion = 'duplicado';
                    observaciones.push(
                        ex.Nomina && Number(ex.Nomina) > 0
                            ? `Ya existe en BD (Nómina Nº ${ex.Nomina}, Estado: ${ex.Estado})`
                            : `Ya existe en BD (Pendiente sin nómina, Estado: ${ex.Estado})`
                    );
                }
            }
            if (ncliente && ndocto) seenInExcel.add(key);

            if (estadoValidacion === 'valido') {
                validos++;
                montoTotalValido += monto;
            } else if (estadoValidacion === 'duplicado') {
                duplicados++;
            } else {
                errores++;
            }

            filasValidadas.push({
                filaExcel: p.idx + 2,
                estadoValidacion,
                observacion: observaciones.join(' · ') || 'Listo para ingresar',
                NCliente: ncliente,
                NDocto: ndocto,
                Tipo: tipo,
                Monto: monto,
                SubTotal: subtotal,
                Intereses: intereses,
                Otro: otro,
                Consumo: consumo,
                ULectura: ulectura,
                ALectura: alectura,
                NCpbte: ncpbte,
                FechaEmision: fechaEmision,
                FechaLectura: fechaLectura,
                FechaProxLec: fechaProxLec,
                FechaRecep: fechaRecep,
                FechaVen: fechaVen,
                FechaPago: fechaPago,
                // Datos autocompletados desde BD
                codunidad: cli?.codunidad || '',
                unidadDescripcion: cli?.unidadDescripcion || cli?.nombre || '',
                codCenco: cli?.codCenco || '',
                domicilio: cli?.domicilio || '',
                sector: cli?.sector || String(pickField(r, ['Sector']) || '').trim(),
                codser: cli?.nombreServicio || cli?.codser || codser
            });
        }

        res.json({
            resumen: {
                total: filasValidadas.length,
                validos,
                duplicados,
                errores,
                montoTotalValido
            },
            inversionAplicada,
            sugerirInversion,
            matchNormal,
            matchSwapped,
            filasValidadas
        });
    } catch (error) {
        console.error('Error al validar carga masiva:', error);
        res.status(500).json({ error: 'Error al validar el archivo Excel contra la base de datos.' });
    }
});

// 12.b Confirmar e Ingresar Documentos Masivamente (Opcionalmente generando Nómina de inmediato)
router.post('/documentos/carga-masiva/confirmar', async (req, res) => {
    const { documentos = [], generarNomina = false } = req.body;
    if (!Array.isArray(documentos) || documentos.length === 0) {
        return res.status(400).json({ error: 'No se recibieron documentos válidos para ingresar.' });
    }

    try {
        const pool = await getPool();
        if (pool.syncNow) {
            await pool.syncNow().catch(() => {});
        }

        let nominaAsignada = 0;
        let estadoFinal = 'Vigente';

        if (generarNomina) {
            // Validar homogeneidad de Servicio, Tipo y Sector antes de emitir una sola nómina
            const serviciosSet = new Set(
                documentos.map(d => String(d.codser || '').trim().toUpperCase()).filter(Boolean)
            );
            const tiposSet = new Set(
                documentos.map(d => String(d.Tipo || 'OT').trim().toUpperCase()).filter(Boolean)
            );
            const sectoresSet = new Set(
                documentos.map(d => String(d.sector || '').trim().toUpperCase()).filter(Boolean)
            );

            if (serviciosSet.size > 1 || tiposSet.size > 1 || sectoresSet.size > 1) {
                return res.status(400).json({
                    error: `Para generar la nómina en un solo paso, todos los documentos seleccionados deben pertenecer al mismo Servicio, Tipo y Sector (detectado: ${serviciosSet.size} servicios, ${tiposSet.size} tipos, ${sectoresSet.size} sectores). Use "Solo Ingresar Documentos" si desea mezclar áreas.`
                });
            }

            const corrRes = await pool.request().query('SELECT ISNULL(MAX(Nomina), 0) + 1 AS SiguienteNomina FROM Documentos');
            nominaAsignada = Number(corrRes.recordset[0].SiguienteNomina);
            estadoFinal = 'Enviada';
        }

        let insertados = 0;
        let montoTotalInsertado = 0;
        let omitidosDuplicados = 0;
        const erroresDetalle = [];

        for (const doc of documentos) {
            const ndocto = String(doc.NDocto || '').trim();
            const ncliente = String(doc.NCliente || '').trim();
            if (!ndocto || !ncliente) {
                erroresDetalle.push(`Fila ${doc.filaExcel || '?'}: Falta NDocto o NCliente`);
                continue;
            }

            try {
                // Verificación final de duplicado para idempotencia
                const chk = pool.request();
                chk.input('ndocto', sql.VarChar, ndocto);
                chk.input('ncliente', sql.VarChar, ncliente);
                const chkRes = await chk.query(`
                    SELECT NDocto FROM Documentos
                    WHERE RTRIM(NDocto) = @ndocto AND RTRIM(NCliente) = @ncliente
                `);

                if (chkRes.recordset.length > 0) {
                    omitidosDuplicados++;
                    continue;
                }

                const montoVal = Number(doc.Monto) || 0;
                const ins = pool.request();
                ins.input('ndocto', sql.VarChar, ndocto);
                ins.input('ncliente', sql.VarChar, ncliente);
                ins.input('monto', sql.Int, montoVal);
                ins.input('estado', sql.VarChar, estadoFinal);
                ins.input('tipo', sql.VarChar, String(doc.Tipo || 'OT').trim().toUpperCase());
                ins.input('fecharecep', sql.DateTime, parseLocalNoonDate(doc.FechaRecep));
                ins.input('ulectura', sql.VarChar, String(doc.ULectura || '0').trim());
                ins.input('alectura', sql.VarChar, String(doc.ALectura || '0').trim());
                ins.input('fechalectura', sql.DateTime, parseLocalNoonDate(doc.FechaLectura || doc.FechaEmision));
                ins.input('consumo', sql.Int, Number(doc.Consumo) || 0);
                ins.input('fechaemision', sql.DateTime, parseLocalNoonDate(doc.FechaEmision));
                ins.input('fechapago', sql.DateTime, parseLocalNoonDate(doc.FechaPago || doc.FechaRecep));
                ins.input('ncpbte', sql.VarChar, String(doc.NCpbte || '0').trim());
                ins.input('subtotal', sql.Int, Number(doc.SubTotal) || 0);
                ins.input('demanda', sql.Int, Number(doc.Demanda) || 0);
                ins.input('iva', sql.Int, Number(doc.Iva) || 0);
                ins.input('intereses', sql.Int, Number(doc.Intereses) || 0);
                ins.input('otro', sql.Int, Number(doc.Otro) || 0);
                ins.input('fechaven', sql.DateTime, parseLocalNoonDate(doc.FechaVen || doc.FechaEmision));
                ins.input('fechaproxlec', sql.DateTime, parseLocalNoonDate(doc.FechaProxLec || doc.FechaEmision));
                ins.input('nomina', sql.Int, nominaAsignada);

                await ins.query(`
                    INSERT INTO Documentos (
                        NDocto, NCliente, Monto, Estado, Tipo, FechaRecep,
                        ULectura, ALectura, FechaLectura, Consumo, FechaEmision,
                        FechaPago, NCpbte, SubTotal, Demanda, Iva, Intereses, Otro,
                        FechaVen, FechaProxLec, Cuenta, Rut, CCosto, Nomina, Autorizada
                    ) VALUES (
                        @ndocto, @ncliente, @monto, @estado, @tipo, @fecharecep,
                        @ulectura, @alectura, @fechalectura, @consumo, @fechaemision,
                        @fechapago, @ncpbte, @subtotal, @demanda, @iva, @intereses, @otro,
                        @fechaven, @fechaproxlec, '0', '0', '0', @nomina, 0
                    )
                `);
                insertados++;
                montoTotalInsertado += montoVal;
            } catch (rowErr) {
                console.error(`Error insertando fila ${doc.filaExcel} (NIC ${ncliente}, Docto ${ndocto}):`, rowErr.message);
                erroresDetalle.push(`Fila ${doc.filaExcel || '?'} (NIC ${ncliente} / Docto ${ndocto}): ${rowErr.message}`);
            }
        }

        const nominaFinal = generarNomina && insertados > 0 ? nominaAsignada : null;
        const msg = nominaFinal
            ? `Nómina Nº ${nominaFinal} generada exitosamente con ${insertados} documentos ($${montoTotalInsertado.toLocaleString('es-CL')})${
                  omitidosDuplicados > 0 ? ` · ${omitidosDuplicados} duplicados omitidos` : ''
              }.`
            : `Carga masiva completada: ${insertados} documentos ingresados exitosamente${
                  omitidosDuplicados > 0 ? ` (${omitidosDuplicados} duplicados omitidos)` : ''
              }. Quedan listos para emitir nómina.`;

        res.json({
            success: true,
            insertados,
            montoTotalInsertado,
            nominaGenerada: nominaFinal,
            omitidosDuplicados,
            errores: erroresDetalle.length,
            erroresDetalle,
            message: msg
        });
    } catch (error) {
        console.error('Error en confirmación de carga masiva:', error);
        res.status(500).json({ error: 'Error al ingresar los documentos masivamente.' });
    }
});

module.exports = router;
