// Builds the recorder and lays out exe/, cmd/ and wtfake/ in this folder. Windows only (csc.exe is in every .NET Framework).
import { execFileSync } from 'node:child_process'; import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
execFileSync(`${process.env.SystemRoot}\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe`, ['-nologo', '-out:rec.exe', 'rec.cs'], { stdio: 'inherit', windowsHide: true });
for (const d of ['exe', 'cmd', 'wtfake']) mkdirSync(d, { recursive: true });
copyFileSync('rec.exe', 'exe/claude.exe'); copyFileSync('rec.exe', 'cmd/rec.exe'); copyFileSync('rec.exe', 'wtfake/wt.exe');
writeFileSync('cmd/claude.cmd', '@"%~dp0rec.exe" %*\r\n');
