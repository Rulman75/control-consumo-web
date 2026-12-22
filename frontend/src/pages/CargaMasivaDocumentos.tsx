import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { Link } from 'react-router-dom';
import { ToastNotification } from '../components/ToastNotification';

interface FilaValidada {
  filaExcel: number;
  estadoValidacion: 'valido' | 'duplicado' | 'error';
  observacion: string;
  NCliente: string;
  NDocto: string;
  Tipo: string;
  Monto: number;
  SubTotal: number;
  Intereses: number;
  Otro: number;
  Consumo: number;
  ULectura: string;
  ALectura: string;
  NCpbte: string;
  FechaEmision: string;
  FechaLectura: string;
  FechaProxLec: string;
  FechaRecep: string;
  FechaVen: string;
  FechaPago: string;
  codunidad: string;
  unidadDescripcion: string;
  codCenco: string;
  domicilio: string;
  sector: string;
  codser: string;
}

const formatDMY = (ymd: string) => {
  if (!ymd) return '—';
  const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ymd;
};

export const CargaMasivaDocumentos: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [servicios, setServicios] = useState<any[]>([]);
  const [codser, setCodser] = useState<string>('TODOS');
  const [nombreArchivo, setNombreArchivo] = useState<string>('');
  const [rawRows, setRawRows] = useState<any[]>([]);
  const [invertirColumnas, setInvertirColumnas] = useState<'auto' | boolean>('auto');

  const [validando, setValidando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [inversionAplicada, setInversionAplicada] = useState(false);
  const [sugerirInversion, setSugerirInversion] = useState(false);

  const [filas, setFilas] = useState<FilaValidada[]>([]);
  const [seleccionadas, setSeleccionadas] = useState<Set<number>>(new Set());
  const [filtroVista, setFiltroVista] = useState<'todos' | 'valido' | 'problemas'>('todos');

  const [resultadoIngreso, setResultadoIngreso] = useState<{
    insertados: number;
    montoTotalInsertado: number;
    nominaGenerada: number | null;
    autorizada: boolean;
    omitidosDuplicados: number;
    codser: string;
    tipo: string;
    sector: string;
  } | null>(null);
  const [autorizando, setAutorizando] = useState(false);

  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'err'; texto: string } | null>(null);

  useEffect(() => {
    axios.get('/api/mantencion/catalogos').then((res) => {
      setServicios(res.data.servicios || []);
    });
  }, []);

  const ejecutarValidacion = async (
    rowsToValidate: any[],
    servicioSel: string,
    invertirMode: 'auto' | boolean,
    keepResult = false
  ) => {
    if (!rowsToValidate || rowsToValidate.length === 0) return;
    setValidando(true);
    if (!keepResult) {
      setMensaje(null);
      setResultadoIngreso(null);
    }

    try {
      const res = await axios.post('/api/mantencion/documentos/carga-masiva/validar', {
        codser: servicioSel,
        filas: rowsToValidate,
        invertirColumnas: invertirMode
      });

      const validadas: FilaValidada[] = res.data.filasValidadas || [];
      setFilas(validadas);
      setInversionAplicada(Boolean(res.data.inversionAplicada));
      setSugerirInversion(Boolean(res.data.sugerirInversion));

      const validSet = new Set<number>();
      for (const f of validadas) {
        if (f.estadoValidacion === 'valido') {
          validSet.add(f.filaExcel);
        }
      }
      setSeleccionadas(validSet);

      const r = res.data.resumen;
      if (!keepResult) {
        if (r.validos > 0) {
          setMensaje({
            tipo: 'ok',
            texto: `Archivo analizado: ${r.validos} documentos válidos listos para ingresar${
              r.duplicados > 0 ? `, ${r.duplicados} duplicados` : ''
            }${r.errores > 0 ? `, ${r.errores} con observaciones` : ''}.`
          });
        } else {
          setMensaje({
            tipo: 'err',
            texto: `No se encontraron filas válidas para ingresar (${r.duplicados} duplicados, ${r.errores} con error). Revise el detalle en pantalla.`
          });
        }
      }
    } catch (err: any) {
      setMensaje({
        tipo: 'err',
        texto: err.response?.data?.error || 'Error al validar el archivo Excel.'
      });
    } finally {
      setValidando(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setNombreArchivo(file.name);
    setResultadoIngreso(null);
    setMensaje(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = evt.target?.result;
        const wb = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheet = wb.SheetNames[0];
        const ws = wb.Sheets[firstSheet];
        const parsed = XLSX.utils.sheet_to_json(ws, { defval: '' });

        // Filtrar filas completamente vacías
        const nonEmpty = parsed.filter((row: any) =>
          Object.values(row).some((v) => String(v ?? '').trim() !== '')
        );

        if (nonEmpty.length === 0) {
          setMensaje({ tipo: 'err', texto: 'La hoja de Excel seleccionada no contiene datos.' });
          setRawRows([]);
          setFilas([]);
          return;
        }

        // Serializar fechas Date a YYYY-MM-DD antes de enviar al backend
        const normalizedForApi = nonEmpty.map((row: any) => {
          const out: Record<string, any> = {};
          for (const [k, v] of Object.entries(row)) {
            if (v instanceof Date && !isNaN(v.getTime())) {
              const yyyy = v.getFullYear();
              const mm = String(v.getMonth() + 1).padStart(2, '0');
              const dd = String(v.getDate()).padStart(2, '0');
              out[k] = `${yyyy}-${mm}-${dd}`;
            } else {
              out[k] = v;
            }
          }
          return out;
        });

        setRawRows(normalizedForApi);
        setInvertirColumnas('auto');
        ejecutarValidacion(normalizedForApi, codser, 'auto');
      } catch (err) {
        console.error('Error al leer archivo Excel:', err);
        setMensaje({
          tipo: 'err',
          texto: 'No se pudo leer el archivo. Asegúrese de subir un archivo Excel válido (.xlsx o .xls).'
        });
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleCambiarServicio = (nuevoServicio: string) => {
    setCodser(nuevoServicio);
    if (rawRows.length > 0) {
      ejecutarValidacion(rawRows, nuevoServicio, invertirColumnas);
    }
  };

  const handleToggleInversion = () => {
    const nextInvertir = !inversionAplicada;
    setInvertirColumnas(nextInvertir);
    if (rawRows.length > 0) {
      ejecutarValidacion(rawRows, codser, nextInvertir);
    }
  };

  const toggleFila = (filaExcel: number) => {
    setSeleccionadas((prev) => {
      const next = new Set(prev);
      if (next.has(filaExcel)) next.delete(filaExcel);
      else next.add(filaExcel);
      return next;
    });
  };

  const toggleTodosValidos = () => {
    const validas = filas.filter((f) => f.estadoValidacion === 'valido');
    if (seleccionadas.size === validas.length) {
      setSeleccionadas(new Set());
    } else {
      setSeleccionadas(new Set(validas.map((f) => f.filaExcel)));
    }
  };

  const handleConfirmarIngreso = async (generarNomina: boolean) => {
    const docsAInsertar = filas.filter(
      (f) => f.estadoValidacion === 'valido' && seleccionadas.has(f.filaExcel)
    );
    if (docsAInsertar.length === 0) {
      setMensaje({ tipo: 'err', texto: 'No hay documentos válidos seleccionados para ingresar.' });
      return;
    }

    const montoTotalSel = docsAInsertar.reduce((acc, d) => acc + (d.Monto || 0), 0);
    const primerDoc = docsAInsertar[0];

    const confirmText = generarNomina
      ? `¿Confirmar el ingreso de ${docsAInsertar.length} documentos (${primerDoc.codser || codser}) por $${montoTotalSel.toLocaleString('es-CL')} y GENERAR LA NÓMINA INMEDIATAMENTE?\n\nLos documentos se guardarán con Estado "Enviada" y se les asignará el siguiente Nº de Nómina correlativo.`
      : `¿Confirmar el ingreso masivo de ${docsAInsertar.length} documentos (${primerDoc.codser || codser}) por un monto total de $${montoTotalSel.toLocaleString('es-CL')}?\n\nLos documentos quedarán con Estado "Vigente" y Nómina = 0, listos para emitir nómina después.`;

    if (!window.confirm(confirmText)) {
      return;
    }

    setGuardando(true);
    setMensaje(null);
    try {
      const res = await axios.post('/api/mantencion/documentos/carga-masiva/confirmar', {
        documentos: docsAInsertar,
        generarNomina
      });

      setResultadoIngreso({
        insertados: res.data.insertados || 0,
        montoTotalInsertado: res.data.montoTotalInsertado || montoTotalSel,
        nominaGenerada: res.data.nominaGenerada || null,
        autorizada: false,
        omitidosDuplicados: res.data.omitidosDuplicados || 0,
        codser: primerDoc.codser || (codser !== 'TODOS' ? codser : ''),
        tipo: primerDoc.Tipo || 'OT',
        sector: primerDoc.sector || 'Educacion'
      });

      // Re-validar en modo silencioso para actualizar estados y evitar reenvío accidental
      await ejecutarValidacion(rawRows, codser, inversionAplicada, true);
      setMensaje({
        tipo: 'ok',
        texto: res.data.message || `${res.data.insertados} documentos ingresados exitosamente.`
      });
    } catch (err: any) {
      setMensaje({
        tipo: 'err',
        texto: err.response?.data?.error || 'Error al confirmar la carga masiva de documentos.'
      });
    } finally {
      setGuardando(false);
    }
  };

  const handleAutorizarNominaGenerada = async () => {
    if (!resultadoIngreso?.nominaGenerada) return;
    setAutorizando(true);
    try {
      const res = await axios.post('/api/procesos/nominas/autorizar', {
        nomina: resultadoIngreso.nominaGenerada
      });
      setResultadoIngreso((prev) => (prev ? { ...prev, autorizada: true } : prev));
      setMensaje({
        tipo: 'ok',
        texto: res.data.message || `Nómina Nº ${resultadoIngreso.nominaGenerada} autorizada para Softland.`
      });
    } catch (err: any) {
      setMensaje({
        tipo: 'err',
        texto: err.response?.data?.error || 'Error al autorizar la nómina.'
      });
    } finally {
      setAutorizando(false);
    }
  };

  const descargarPlantilla = () => {
    const hoy = new Date();
    const hoyStr = `${String(hoy.getDate()).padStart(2, '0')}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${hoy.getFullYear()}`;
    const sample = [
      {
        Sector: 'Educacion',
        Tipo: 'OT',
        Unidad: '',
        'Cód. Unidad / Cenco': '',
        Domicilio: '',
        'Nº Cliente': '9194090',
        'Nº Docto': '501917530',
        SubTotal: 0,
        Intereses: 0,
        Otros: 0,
        'Monto ($)': 38900,
        'Fecha Lectura': hoyStr,
        'Fecha Próx. Lec.': hoyStr,
        'Fecha Emisión': hoyStr,
        'Fecha Recepción': hoyStr,
        'Fecha Venc.': hoyStr,
        'Nº Cpbte': '0',
        'Fecha Pago': hoyStr,
        'Nº Nómina': ''
      }
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Informe_nomina');
    XLSX.writeFile(wb, 'Plantilla_Carga_Masiva_Consumos.xlsx');
  };

  const limpiarTodo = () => {
    setNombreArchivo('');
    setRawRows([]);
    setFilas([]);
    setSeleccionadas(new Set());
    setInversionAplicada(false);
    setSugerirInversion(false);
    setResultadoIngreso(null);
    setMensaje(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const filasValidas = filas.filter((f) => f.estadoValidacion === 'valido');
  const filasDuplicadas = filas.filter((f) => f.estadoValidacion === 'duplicado');
  const filasErrores = filas.filter((f) => f.estadoValidacion === 'error');
  const filasSeleccionadas = filasValidas.filter((f) => seleccionadas.has(f.filaExcel));
  const montoSeleccionado = filasSeleccionadas.reduce((acc, f) => acc + (f.Monto || 0), 0);

  const filasMostradas = filas.filter((f) => {
    if (filtroVista === 'valido') return f.estadoValidacion === 'valido';
    if (filtroVista === 'problemas') return f.estadoValidacion !== 'valido';
    return true;
  });

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Encabezado */}
      <div className="bg-white p-5 rounded-xl shadow-sm border border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Carga Masiva de Documentos desde Excel</h1>
          <p className="text-xs text-slate-500">
            Suba una planilla Excel asociada a un servicio básico, revise la validación contra clientes (NIC) y confirme el ingreso para dejarlos listos para emitir nómina.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={descargarPlantilla}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
          >
            Descargar Plantilla Excel
          </button>
          {filas.length > 0 && (
            <button
              type="button"
              onClick={limpiarTodo}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold transition-colors cursor-pointer"
            >
              Limpiar / Nuevo Archivo
            </button>
          )}
        </div>
      </div>

      <ToastNotification mensaje={mensaje} onClose={() => setMensaje(null)} />

      {/* Resultado Exitoso + Nº de Nómina Generada o Acceso Directo */}
      {resultadoIngreso && resultadoIngreso.insertados > 0 && (
        <div className="p-5 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
          <div>
            {resultadoIngreso.nominaGenerada ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-extrabold text-emerald-900">
                    ✅ Nómina Nº {resultadoIngreso.nominaGenerada} generada exitosamente
                  </span>
                  {resultadoIngreso.autorizada && (
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-600 text-white">
                      Autorizada Softland
                    </span>
                  )}
                </div>
                <p className="text-xs text-emerald-800 mt-1">
                  Se ingresaron <strong>{resultadoIngreso.insertados} documentos</strong> ({resultadoIngreso.codser} · {resultadoIngreso.sector} · {resultadoIngreso.tipo}) por un total de{' '}
                  <strong>${resultadoIngreso.montoTotalInsertado.toLocaleString('es-CL')}</strong> asignados a la <strong>Nómina Nº {resultadoIngreso.nominaGenerada}</strong>.
                </p>
              </>
            ) : (
              <>
                <div className="text-sm font-extrabold text-emerald-900">
                  ✅ {resultadoIngreso.insertados} documentos ingresados correctamente (${resultadoIngreso.montoTotalInsertado.toLocaleString('es-CL')})
                </div>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Los documentos quedaron con estado <strong>Vigente</strong> y <strong>Nómina = 0</strong>, listos para generar su nómina oficial.
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {resultadoIngreso.nominaGenerada ? (
              <>
                {!resultadoIngreso.autorizada && (
                  <button
                    type="button"
                    disabled={autorizando}
                    onClick={handleAutorizarNominaGenerada}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    {autorizando ? 'Autorizando...' : `Autorizar Nómina Nº ${resultadoIngreso.nominaGenerada}`}
                  </button>
                )}
                <Link
                  to={`/informes?tab=nomina&nomina=${resultadoIngreso.nominaGenerada}`}
                  className="px-4 py-2 bg-[#016098] hover:bg-[#014770] text-white rounded-lg text-xs font-bold shadow-sm transition-colors"
                >
                  Imprimir Informe Nómina
                </Link>
                <Link
                  to={`/procesos/softland?nomina=${resultadoIngreso.nominaGenerada}`}
                  className="px-4 py-2 bg-[#39BABD] hover:bg-[#2da3a6] text-white rounded-lg text-xs font-bold shadow-sm transition-colors"
                >
                  Captura Softland
                </Link>
              </>
            ) : (
              <Link
                to={`/procesos/nominas?codser=${encodeURIComponent(resultadoIngreso.codser)}&tipo=${encodeURIComponent(resultadoIngreso.tipo)}&sector=${encodeURIComponent(resultadoIngreso.sector)}`}
                className="px-5 py-2.5 bg-[#016098] hover:bg-[#014770] text-white rounded-lg text-xs font-bold shadow-sm transition-colors text-center"
              >
                Ir a Generar Nómina →
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Paso 1: Selección de Servicio y Carga del Archivo Excel */}
      <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-100 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Servicio Básico a Validar
            </label>
            <select
              value={codser}
              onChange={(e) => handleCambiarServicio(e.target.value)}
              className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-xs font-semibold bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#016098]"
            >
              <option value="TODOS">Detectar automáticamente según NIC</option>
              {servicios.map((s) => (
                <option key={s.CodSer} value={s.NombreSer}>
                  {s.NombreSer} (Cód. {s.CodSer})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-5">
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Archivo Excel (.xlsx / .xls / .csv)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-[#016098] file:text-white hover:file:bg-[#014770] file:cursor-pointer border border-slate-300 rounded-lg bg-slate-50 p-1"
            />
          </div>

          <div className="md:col-span-3 flex items-center justify-end">
            {rawRows.length > 0 && (
              <button
                type="button"
                onClick={handleToggleInversion}
                className={`w-full py-2.5 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  inversionAplicada
                    ? 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {inversionAplicada ? '⇄ Columnas Invertidas (Activo)' : '⇄ Invertir Nº Cliente / Nº Docto'}
              </button>
            )}
          </div>
        </div>

        {nombreArchivo && (
          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 pt-1">
            <span>
              Archivo cargado: <strong className="text-slate-800">{nombreArchivo}</strong> ({rawRows.length} filas leídas)
            </span>
            {inversionAplicada && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-[11px]">
                Aviso: Se detectó que "Nº Cliente" y "Nº Docto" venían invertidos y se corrigieron automáticamente para la vista previa.
              </span>
            )}
            {!inversionAplicada && sugerirInversion && (
              <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-800 font-bold text-[11px]">
                Sugerencia: Los NIC coinciden en la columna "Nº Docto". Presione "Invertir Nº Cliente / Nº Docto".
              </span>
            )}
          </div>
        )}
      </div>

      {/* Paso 2: Resumen KPI + Tabla de Revisión */}
      {filas.length > 0 && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 border-l-4 border-l-[#016098]">
              <div className="text-[11px] font-bold uppercase text-slate-400">Total Filas Excel</div>
              <div className="text-2xl font-extrabold text-slate-800 mt-1">{filas.length}</div>
            </div>

            <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 border-l-4 border-l-emerald-500">
              <div className="text-[11px] font-bold uppercase text-slate-400">Seleccionados para Ingresar</div>
              <div className="text-2xl font-extrabold text-emerald-600 mt-1">
                {filasSeleccionadas.length} <span className="text-xs font-semibold text-slate-400">/ {filasValidas.length} válidos</span>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 border-l-4 border-l-[#EB567F]">
              <div className="text-[11px] font-bold uppercase text-slate-400">Duplicados / Con Error</div>
              <div className="text-2xl font-extrabold text-[#EB567F] mt-1">
                {filasDuplicadas.length + filasErrores.length}
                <span className="text-xs font-semibold text-slate-400 ml-1.5">
                  ({filasDuplicadas.length} dup · {filasErrores.length} err)
                </span>
              </div>
            </div>

            <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 border-l-4 border-l-[#39BABD]">
              <div className="text-[11px] font-bold uppercase text-slate-400">Monto Total a Ingresar</div>
              <div className="text-xl font-extrabold text-[#016098] mt-1">
                ${montoSeleccionado.toLocaleString('es-CL')}
              </div>
            </div>
          </div>

          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-100 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setFiltroVista('todos')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    filtroVista === 'todos' ? 'bg-[#016098] text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Todos ({filas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroVista('valido')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    filtroVista === 'valido' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Válidos ({filasValidas.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFiltroVista('problemas')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    filtroVista === 'problemas' ? 'bg-[#EB567F] text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  Duplicados / Errores ({filasDuplicadas.length + filasErrores.length})
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleConfirmarIngreso(false)}
                  disabled={guardando || validando || filasSeleccionadas.length === 0}
                  className="px-4 py-2.5 bg-[#016098] hover:bg-[#014770] disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow-sm transition-colors cursor-pointer"
                >
                  {guardando ? 'Procesando...' : `Solo Ingresar (${filasSeleccionadas.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmarIngreso(true)}
                  disabled={guardando || validando || filasSeleccionadas.length === 0}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow-md transition-colors cursor-pointer"
                >
                  {guardando
                    ? 'Generando nómina...'
                    : `Ingresar y Generar Nómina Ahora (${filasSeleccionadas.length} · $${montoSeleccionado.toLocaleString('es-CL')})`}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[520px] border border-slate-100 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={filasValidas.length > 0 && seleccionadas.size === filasValidas.length}
                        onChange={toggleTodosValidos}
                        title="Seleccionar / Deseleccionar todos los válidos"
                      />
                    </th>
                    <th className="py-2.5 px-2">Fila</th>
                    <th className="py-2.5 px-2">Estado</th>
                    <th className="py-2.5 px-2">NIC (Cliente)</th>
                    <th className="py-2.5 px-2">Nº Docto</th>
                    <th className="py-2.5 px-2">Tipo</th>
                    <th className="py-2.5 px-2">Servicio</th>
                    <th className="py-2.5 px-2">Unidad / Establecimiento</th>
                    <th className="py-2.5 px-2">Sector</th>
                    <th className="py-2.5 px-2 text-right">Monto ($)</th>
                    <th className="py-2.5 px-2">F. Emisión</th>
                    <th className="py-2.5 px-2">F. Venc.</th>
                    <th className="py-2.5 px-2">Observación</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {validando ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-slate-400">
                        Validando filas contra la base de datos...
                      </td>
                    </tr>
                  ) : (
                    filasMostradas.map((f) => {
                      const isValido = f.estadoValidacion === 'valido';
                      return (
                        <tr
                          key={f.filaExcel}
                          className={
                            f.estadoValidacion === 'error'
                              ? 'bg-red-50/50'
                              : f.estadoValidacion === 'duplicado'
                              ? 'bg-amber-50/50'
                              : 'hover:bg-blue-50/40'
                          }
                        >
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              disabled={!isValido}
                              checked={isValido && seleccionadas.has(f.filaExcel)}
                              onChange={() => toggleFila(f.filaExcel)}
                            />
                          </td>
                          <td className="py-2 px-2 text-slate-400 font-mono">{f.filaExcel}</td>
                          <td className="py-2 px-2">
                            {f.estadoValidacion === 'valido' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                                Válido
                              </span>
                            ) : f.estadoValidacion === 'duplicado' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                Duplicado
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">
                                Error
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 font-bold text-[#016098]">{f.NCliente || '—'}</td>
                          <td className="py-2 px-2 font-bold text-slate-800">{f.NDocto || '—'}</td>
                          <td className="py-2 px-2 font-semibold">{f.Tipo}</td>
                          <td className="py-2 px-2 text-slate-600">{f.codser || '—'}</td>
                          <td className="py-2 px-2 text-slate-700 max-w-[240px] truncate" title={`${f.codunidad}${f.unidadDescripcion && f.unidadDescripcion !== f.codunidad ? ` — ${f.unidadDescripcion}` : ''}`}>
                            <div className="font-medium truncate">{f.codunidad || f.unidadDescripcion || '—'}</div>
                            {f.unidadDescripcion && f.unidadDescripcion !== f.codunidad && (
                              <div className="text-[10px] text-slate-400 truncate">{f.unidadDescripcion}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-slate-600">{f.sector || '—'}</td>
                          <td className="py-2 px-2 text-right font-bold text-slate-900">
                            ${Number(f.Monto || 0).toLocaleString('es-CL')}
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">{formatDMY(f.FechaEmision)}</td>
                          <td className="py-2 px-2 whitespace-nowrap">{formatDMY(f.FechaVen)}</td>
                          <td className="py-2 px-2 text-[11px] text-slate-600">{f.observacion}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {!validando && filas.length === 0 && (
        <div className="bg-white p-12 rounded-xl shadow-sm border border-dashed border-slate-300 text-center space-y-2">
          <div className="text-sm font-bold text-slate-700">
            Seleccione un archivo Excel arriba para comenzar la validación
          </div>
          <p className="text-xs text-slate-400 max-w-xl mx-auto">
            El sistema leerá los registros, verificará cada NIC contra la tabla de Clientes, autocompletará la Unidad/Establecimiento, evitará documentos duplicados y le permitirá revisar todo antes de guardar.
          </p>
        </div>
      )}
    </div>
  );
};
