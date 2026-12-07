Source scripts/readme-demo/terminal.tape
Set Height 800

Hide
Type@1ms "bash scripts/readme-demo/session.sh workflow"
Enter
Wait+Screen@30s /Each tab sizes the overlay/
Type@20ms "fix it and test it"
Ctrl+\
Wait+Screen /› \[ \] Domain Terminology/
Space
Wait+Screen /\[x\] Domain Terminology/
Down
Space
Wait+Screen /\[x\] Review Points/
Show
Screenshot docs/media/preferences.png
Sleep 300ms
