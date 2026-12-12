Output docs/media/workflow.gif
Source scripts/readme-demo/terminal.tape

Set Height 948

Hide
Type@1ms "bash scripts/readme-demo/session.sh"
Enter
Wait+Screen@30s /Each tab sets its own height/
Type@20ms "fix it and test it"
Wait+Screen /fix it and test it/
Show
Sleep 1.5s
Ctrl+\
Wait+Screen /Enter Refine/
Sleep 800ms
Down 2
Space
Wait+Screen /\[x\] What Changed/
Sleep 1.3s
Enter
Wait+Screen /Refining/
Wait+Screen /a Accept result/
Wait+Screen /regression test for tab switching/
Wait+Screen /named the test to add/
Sleep 4.5s
Type "a"
Wait+Screen /Result in editor, not sent/
Sleep 2.5s
