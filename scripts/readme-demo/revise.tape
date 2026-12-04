Source scripts/readme-demo/terminal.tape
Set Height 864

Hide
Type@1ms "bash scripts/readme-demo/session.sh revise"
Enter
Wait+Screen@30s /current diff/
Type@20ms "review my code"
Ctrl+\
Wait+Screen /This draft/
Enter
Wait+Screen /a Accept/
Wait+Screen /Review the scheduler diff/
Type f
Wait+Screen /Additional requirements/
Type@20ms "Focus on performance. Don't modify any files."
Wait+Screen /modify any files/
Show
Screenshot docs/media/revise.png
Sleep 300ms
