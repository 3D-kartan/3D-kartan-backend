@echo off

REM Make sure we are on the correct drive
D:

REM Path to the folder
cd \3D-kartan-backend

REM Start Node with full path (most robust)
REM Startup, shutdown and error messages go to the console.
"C:\Program Files\nodejs\node.exe" server.js
