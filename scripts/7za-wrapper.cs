// Tiny wrapper for 7za.exe that excludes the macOS `darwin/` directory
// from extraction. The Windows symlinks inside the bundled
// `winCodeSign` archive (libcrypto.dylib, libssl.dylib) require admin
// or Developer Mode to extract, neither of which we want to demand
// from end users running `npm run dist`.
//
// Strategy: call the real 7za (renamed to `7za-real.exe`) with an
// extra `-xr!darwin` arg. On exit code 2 (symlink-only failure with
// files still produced), promote to 0 so electron-builder is happy.
//
// Compile with:
//   csc /target:exe /out:7za.exe scripts\7za-wrapper.cs
using System;
using System.Diagnostics;
using System.IO;
using System.Text;

class Program {
    static int Main(string[] args) {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        string real = Path.Combine(here, "7za-real.exe");
        if (!File.Exists(real)) {
            Console.Error.WriteLine("7za-real.exe not found next to wrapper");
            return 127;
        }
        var psi = new ProcessStartInfo(real);
        var sb = new StringBuilder();
        for (int i = 0; i < args.Length; i++) {
            if (i > 0) sb.Append(' ');
            string a = args[i];
            if (a.Contains(" ") && !a.StartsWith("\"")) sb.Append('"').Append(a).Append('"');
            else sb.Append(a);
        }
        sb.Append(" \"-xr!darwin\"");
        psi.Arguments = sb.ToString();
        psi.UseShellExecute = false;
        psi.RedirectStandardOutput = false;
        psi.RedirectStandardError = false;
        var p = Process.Start(psi);
        p.WaitForExit();
        // 7za returns 2 when symlink extraction fails; the regular files
        // are still produced, which is what electron-builder needs.
        if (p.ExitCode == 2) return 0;
        return p.ExitCode;
    }
}
