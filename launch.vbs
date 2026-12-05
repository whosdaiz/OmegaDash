Dim sh, fso, dir, py
dir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))
Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
If fso.FileExists(dir & "venv\Scripts\pythonw.exe") Then
    py = """" & dir & "venv\Scripts\pythonw.exe"""
Else
    py = "pythonw"
End If
sh.Run py & " """ & dir & "app.py""", 0, False
