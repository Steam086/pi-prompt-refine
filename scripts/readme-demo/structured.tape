Source scripts/readme-demo/terminal.tape
Set Height 948

Hide
Type@1ms "bash scripts/readme-demo/session.sh structured"
Enter
Wait+Screen@30s /CPU profile for each run/
Type@20ms "figure out why the scheduler got slower"
Ctrl+\
Wait+Screen /This draft/
Enter
Wait+Screen /a Accept/
Type v
Wait+Screen /bottleneck shown by the profiles/
Show
Screenshot docs/media/structured.png
Sleep 300ms
