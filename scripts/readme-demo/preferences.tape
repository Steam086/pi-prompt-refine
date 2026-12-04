Source scripts/readme-demo/terminal.tape
Set Height 800

Hide
Type@1ms "bash scripts/readme-demo/session.sh workflow"
Enter
Wait+Screen@30s /Each tab sizes the overlay/
Type@20ms "fix it and test it"
Ctrl+\
Wait+Screen /Refine draft/
Down
Enter
Wait+Screen /This draft/
Down
Space
Wait+Screen /\[x\] Minimal Changes/
Down
Space
Wait+Screen /\[x\] Verify Results/
Show
Screenshot docs/media/preferences.png
Sleep 300ms
