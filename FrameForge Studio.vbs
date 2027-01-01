' FrameForge Studio - desktop launcher (no console window)
Option Explicit
Dim fso, sh, root, py, http, running, srv
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
srv = """" & root & "\server.py"""

' First start: run the visible setup so the downloads can be seen
If Not fso.FileExists(root & "\runtime\python\python.exe") Or Not fso.FileExists(root & "\runtime\ffmpeg\ffmpeg.exe") Then
  sh.Run """" & root & "\start_windows.bat""", 1, False
  WScript.Quit
End If

py = root & "\runtime\python\pythonw.exe"
If Not fso.FileExists(py) Then py = root & "\runtime\python\python.exe"

' Already running? Just open another window
running = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 800, 800, 800, 800
http.Open "GET", "http://127.0.0.1:8765/api/ping", False
http.Send
If Err.Number = 0 Then running = (http.Status = 200)
On Error GoTo 0

sh.CurrentDirectory = root
If running Then
  sh.Run """" & py & """ " & srv & " --open-only", 0, False
Else
  sh.Run """" & py & """ " & srv & " --app --auto-exit", 0, False
End If
