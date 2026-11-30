## See what Cloth is doing
- While Cloth works, the line under the reply says what it's doing right now: Reading `src/App.tsx`, Editing `Mcp.tsx`, Running `npm test`, Searching the web for "…", Using the skill `frontend-design`, Using playwright, Asking the Code reviewer. Finished steps read in the past tense.
- A step shows as soon as Cloth starts writing it, so a long file write says "Writing `ServerBoard.tsx`" instead of just "Working".
- Plan runs, agent runs and subagents use the same wording, instead of tool names like `read_file`.

## Reasoning for local models
- The Run page offers exactly the reasoning levels a model supports, read from the model itself, with its default named. Bonsai 2.5 gets Default, Off, Low, Medium and Max.
- Choosing High no longer breaks a model that doesn't take it: Cloth sends the nearest level it does. Off now works for models like Bonsai 2.5.
- A chat's effort menu shows the same levels for that model.
