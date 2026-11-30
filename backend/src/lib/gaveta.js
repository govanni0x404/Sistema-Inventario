const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");
const HttpError = require("./HttpError");

const ejecutar = promisify(execFile);

async function enviarPulsoGaveta() {
  if (process.platform !== "win32") throw new HttpError(501, "La apertura de gaveta requiere la API local en Windows");
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  try {
    await ejecutar(powershell, ["-NoProfile", "-NonInteractive", "-Command",
      "try { Add-Type -Path $env:KARDEXIA_GAVETA_FUENTE -ErrorAction Stop; if (-not [GavetaKardexia]::Enviar()) { exit 2 } } catch { exit 1 }",
    ], { windowsHide: true, timeout: 8000, env: { ...process.env, KARDEXIA_GAVETA_FUENTE: path.join(__dirname, "gaveta.cs") } });
  } catch (error) {
    if (error.code === 2) throw new HttpError(409, "Selecciona una impresora térmica como predeterminada en Windows");
    throw new HttpError(503, "No se pudo confirmar el envío. Revisa la cola de la impresora térmica predeterminada de Windows");
  }
}

module.exports = { enviarPulsoGaveta };
