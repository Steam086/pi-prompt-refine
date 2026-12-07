Source scripts/readme-demo/terminal.tape
Set Height 940

Hide
Type@1ms "bash scripts/readme-demo/session.sh compare"
Enter
Wait+Screen@30s /CPU profile for each run/
Type@20ms "figure out why the scheduler got slower"
Ctrl+\
Wait+Screen /Enter Refine/
Enter
Wait+Screen /a Accept/
Type "m"
Wait+Screen /Run original with another model/
Type@20ms "reviewer"
Wait+Screen /Demo Reviewer/
Enter
Wait+Screen /Find what caused the scheduler slowdown/
Type "w"
Wait+Screen /Prompts/
Enter
Wait+Screen /Prompt details/
Type "c"
Wait+Screen /Compare results/
Wait+Screen /Keep the code and API intact/
Wait+Screen /Cite the profile evidence/
Show
Screenshot docs/media/compare.png
Sleep 300ms
