Output docs/media/workflow.gif
Source scripts/readme-demo/terminal.tape

Hide
Type@1ms "bash scripts/readme-demo/session.sh workflow"
Enter
Wait+Screen@30s /Each tab sizes the overlay/
Type@85ms "fix it and test it"
Show
Sleep 2.5s
Ctrl+\
Wait+Screen /Refine draft/
Sleep 3s
Enter
Wait+Screen /Refining/
Wait+Screen /a Accept/
Wait+Screen /regression test for tab switching/
Sleep 5.5s
Type "a"
Wait+Screen /Prompt refined/
Sleep 1.5s
Type@70ms " Run the test locally."
Wait+Screen /Run the test locally/
Sleep 3.5s
