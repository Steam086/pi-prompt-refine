Source scripts/readme-demo/terminal.tape
Set Height 800

Hide
Type@1ms "bash scripts/readme-demo/session.sh revise"
Enter
Wait+Screen@30s /current diff/
Type@20ms "review my code"
Ctrl+\
Wait+Screen /Enter Refine/
Enter
Wait+Screen /a Accept/
Wait+Screen /Review the scheduler diff/
Type "f"
Wait+Screen /Additional requirements/
Type@20ms "Focus on performance."
Enter
Type@20ms "Don't modify any files."
Wait+Screen /Don't modify any files/
Wait+Screen /Ctrl\+S Revise/
Show
Screenshot docs/media/revise.png
Sleep 300ms

Hide
Ctrl+S
Wait+Screen /Revising/
Wait+Screen /Review the scheduler diff for performance regressions/
