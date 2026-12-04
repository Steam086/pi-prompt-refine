Output docs/media/workflow.gif
Source scripts/readme-demo/terminal.tape

Hide
Type@1ms "bash scripts/readme-demo/session.sh workflow"
Enter
Wait+Screen@30s /Each tab sizes the overlay/
Show
Sleep 1.5s
Type@85ms "fix it and test it"
Sleep 2s
Ctrl+\
Wait+Screen /This draft/
Enter
Wait+Screen /Refining/
Wait+Screen /a Accept/
Wait+Screen /regression test for tab switching/
Sleep 5.5s
Type a
Wait+Screen /Prompt refined/
Sleep 1.5s
Type@70ms " Run the test locally."
Sleep 3.5s
