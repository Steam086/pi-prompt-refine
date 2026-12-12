Source scripts/readme-demo/terminal.tape

Hide
Type@1ms "bash scripts/readme-demo/session.sh"
Enter
Wait+Screen@30s /Each tab sets its own height/
Type@20ms "check the tab switching fix"
Ctrl+\
Wait+Screen /Enter Refine/
Type "s"
Wait+Screen /review-ui/
Type@75ms "review"
Wait+Screen /3 matches/
Down 2
Wait+Screen /› .*review-ui/
Show
Screenshot docs/media/skills.png
Sleep 300ms
