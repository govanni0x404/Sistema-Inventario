using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class GavetaKardexia
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private class Documento
    {
        public string Nombre = "Kardexia - Abrir gaveta";
        public string Archivo = null;
        public string Formato = "RAW";
    }

    [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool GetDefaultPrinter(StringBuilder nombre, ref int longitud);
    [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool OpenPrinter(string nombre, out IntPtr impresora, IntPtr opciones);
    [DllImport("winspool.drv", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern int StartDocPrinter(IntPtr impresora, int nivel, [In] Documento documento);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr impresora);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr impresora, byte[] datos, int longitud, out int escritos);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr impresora);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr impresora);
    [DllImport("winspool.drv")]
    private static extern bool AbortPrinter(IntPtr impresora);
    [DllImport("winspool.drv")]
    private static extern bool ClosePrinter(IntPtr impresora);

    public static bool Enviar()
    {
        int longitud = 0;
        GetDefaultPrinter(null, ref longitud);
        if (longitud == 0) return false;
        var nombre = new StringBuilder(longitud);
        if (!GetDefaultPrinter(nombre, ref longitud)) throw new Win32Exception();
        string destino = nombre.ToString();
        if (String.Equals(destino, "Microsoft Print to PDF", StringComparison.OrdinalIgnoreCase) ||
            destino.StartsWith("Microsoft XPS Document Writer", StringComparison.OrdinalIgnoreCase)) return false;

        IntPtr impresora;
        if (!OpenPrinter(destino, out impresora, IntPtr.Zero)) throw new Win32Exception();
        bool trabajoActivo = false;
        try
        {
            if (StartDocPrinter(impresora, 1, new Documento()) == 0) throw new Win32Exception();
            trabajoActivo = true;
            if (!StartPagePrinter(impresora)) throw new Win32Exception();
            // ESC p: conector 2, pulso de 50 ms y pausa de 250 ms.
            byte[] pulso = { 0x1B, 0x70, 0, 25, 125 };
            int escritos;
            if (!WritePrinter(impresora, pulso, pulso.Length, out escritos)) throw new Win32Exception();
            if (escritos != pulso.Length) throw new InvalidOperationException("La impresora recibió un pulso incompleto.");
            if (!EndPagePrinter(impresora) || !EndDocPrinter(impresora)) throw new Win32Exception();
            trabajoActivo = false;
        }
        finally
        {
            if (trabajoActivo) AbortPrinter(impresora);
            ClosePrinter(impresora);
        }
        return true;
    }
}
